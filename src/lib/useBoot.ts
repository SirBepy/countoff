import { useEffect, useState } from 'react'
import { audio } from './audio'
import { requestPersistence } from './backup'
import { joinTokenFromUrl, readMyRole } from './collab'
import { getActiveProjectId, loadProject, migrateKeySpace, migrateProject } from './db'
import { attachAudio } from './openProject'
import { loadShare, shareTokenFromUrl } from './share'
import { attachSharedTakes, attachTakes } from './takes'
import { getCurrentUser } from './firebase'
import { pullNow } from './syncEngine'
import { replaceProject, set, type UiState } from './store'
import type { Project } from './types'

type View = UiState['view']

// Read once: a share link never changes while the tab is open, and the whole app
// boots differently when it is present. Exported because the render branches that
// decide whether to show ShareLoading or the "link did not open" screen live in
// App.tsx, not here.
export const VIEW_TOKEN = shareTokenFromUrl(location.hash, location.pathname)
// A collaborator link, which grants a role rather than handing over a snapshot, so it
// boots through a sign-in rather than straight into the app.
const JOIN_TOKEN = joinTokenFromUrl(location.hash)

/**
 * Owns the boot sequence: which project (if any) lands on screen first, and the
 * join/share-link detours that can preempt it. `deriveLanding` stays a caller-supplied
 * callback rather than a literal in here: the setup-vs-sheet rule is derived, never
 * stored, and that expression has to stay visible in App.tsx.
 */
export function useBoot(deriveLanding: (saved: Project) => View) {
  const [booted, setBooted] = useState(false)
  const [shareProgress, setShareProgress] = useState<{ done: number; total: number } | null>(null)
  const [viewToken, setViewToken] = useState(VIEW_TOKEN)
  const [segmentId, setSegmentId] = useState<string | null>(null)
  const [joinToken, setJoinToken] = useState(JOIN_TOKEN)
  const [joining, setJoining] = useState(!!JOIN_TOKEN)
  const [showHome, setShowHome] = useState(false)

  async function adoptActiveProject(): Promise<boolean> {
    const activeId = getActiveProjectId()
    const saved = activeId ? await loadProject() : undefined
    if (!saved) return false
    // The song may only exist in the project's own upload, if this device never picked it.
    // Attached BEFORE the project reaches the store, so returning false leaves nothing
    // half-adopted: a project in the store with no audio renders the whole editor over a
    // silent transport, reachable from the home screen by starting a new one and cancelling.
    // Opening one by hand is the deliberate exception, and openProject.ts says why there.
    if (!(await attachAudio(saved))) return false
    // What this account may do with it, which for a project shared by somebody else is the
    // difference between the whole app and a read of it.
    const role = getCurrentUser() ? await readMyRole(saved.id).catch(() => null) : null
    set({ project: saved, view: deriveLanding(saved), role, readOnly: role === 'viewer', shareView: false }, false)
    setSegmentId(saved.segments[0]?.id ?? null)
    void attachTakes(saved)
    if (getCurrentUser()) void pullNow()
    return true
  }

  /** A /v/<token> boot always reads the share doc itself, but the audio and any
   *  footage this device already cached for it are reused instead of re-downloaded
   *  when the doc says nothing changed. */
  async function adoptShare(token: string) {
    try {
      const { project: shared, audio: blob, token: resolved, previous } = await loadShare(token, (done, total) =>
        setShareProgress({ done, total }),
      )
      setViewToken(resolved)
      if (blob) audio.load(URL.createObjectURL(blob), shared.name)
      const migrated = migrateProject(shared)
      const withFootage = await attachSharedTakes(migrated, previous)
      replaceProject(withFootage, { readOnly: true, shareView: true, view: 'rehearse' }, false)
      setSegmentId(shared.segments[0]?.id ?? null)
    } catch (e) {
      console.error('share load failed', e)
      set({ status: 'The share may have been taken down, or the link is wrong.' }, false)
    }
  }

  useEffect(() => {
    void (async () => {
      if (VIEW_TOKEN) {
        await adoptShare(VIEW_TOKEN)
        setBooted(true)
        return
      }
      await migrateKeySpace()
      // A collaborator link opens its own project once the sign-in lands, so booting the
      // last one first would only put the wrong choreography on screen for a second.
      if (!JOIN_TOKEN && !(await adoptActiveProject())) setShowHome(true)
      setBooted(true)
      // Asking early means the grant is in place before there is work to lose.
      void requestPersistence()
    })()
  }, [])

  // A collaborator link opened in a tab that already has Countoff in it is a same-document
  // navigation: the hash changes, nothing reloads, and the token read at module scope stays
  // whatever it was. Without this the link silently does nothing, which is exactly what it
  // looks like when it has been revoked.
  useEffect(() => {
    const onHash = () => {
      const next = joinTokenFromUrl(location.hash)
      if (!next) return
      setJoinToken(next)
      setJoining(true)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  return {
    booted,
    shareProgress,
    viewToken,
    segmentId,
    setSegmentId,
    joinToken,
    joining,
    setJoining,
    showHome,
    setShowHome,
  }
}
