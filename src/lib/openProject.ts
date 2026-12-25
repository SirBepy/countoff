import { audio } from './audio'
import { readContent, readMeta, readMyRole, type Role } from './collab'
import { clearActiveProjectId, loadAudio, loadProjectById, migrateProject, saveProjectRecord, setActiveProjectId } from './db'
import { getCurrentUser } from './firebase'
import { fetchSong } from './songFile'
import { cancelPendingSave, flash, getState, replaceProject, set, type UiState } from './store'
import { attachTakes } from './takes'
import type { Project } from './types'

/** Hands the transport the song for a project, from this device if it has ever had the file
 *  and from the project's own upload otherwise. That second path is what makes a project
 *  somebody shared with you playable at all: they picked the file, you never did. */
export async function attachAudio(project: Project): Promise<boolean> {
  let blob = await loadAudio(project.id)
  let remote: string | null = null
  if (!blob && getCurrentUser()) {
    const meta = await readMeta(project.id).catch(() => null)
    remote = meta?.audioUrl ?? null
    if (remote) blob = (await fetchSong(project.id, remote)) ?? undefined
  }
  // Streaming the upload straight into the media element needs no CORS grant, only the
  // download token in the URL, so a bucket without one still plays. What is lost is the
  // offline copy and the decoded buffer the waveform and the tempo detector read.
  const source = blob ? URL.createObjectURL(blob) : remote
  if (!source) return false
  const previous = getState().audioUrl
  audio.load(source, project.name)
  set({ audioUrl: source }, false)
  if (previous?.startsWith('blob:')) URL.revokeObjectURL(previous)
  return true
}

/** Where a project opens. No moves placed and setup never left means the dancer has not
 *  started choreographing yet, so it lands on setup; the same rule for an import, a reload
 *  and an open from the library, so the three can never disagree. */
export const landingView = (p: Project): UiState['view'] => (p.blocks.length === 0 && !p.setupDone ? 'setup' : 'sheet')

/** Drops the open project without opening another, for when it was just deleted. Its
 *  pending save is cancelled and it stops being the active one, or the next edit, the
 *  unload flush or a reload would write it straight back into the library. */
export function closeProject() {
  cancelPendingSave()
  clearActiveProjectId()
  const previous = getState().audioUrl
  audio.unload()
  replaceProject(null, { audioUrl: null, selection: null, role: null, readOnly: false, shareView: false }, false)
  if (previous?.startsWith('blob:')) URL.revokeObjectURL(previous)
}

/**
 * Opens a project by id, wherever it lives: this device, or a collaborator's copy this
 * device has never seen. Order from the spec: kill the debounced save, swap the document,
 * only then load its audio, or the old project's pending write lands on top of the one
 * just opened.
 */
export async function openProjectById(id: string): Promise<boolean> {
  let target = await loadProjectById(id)
  let role: Role | null = null
  if (getCurrentUser()) role = await readMyRole(id).catch(() => null)

  if (!target) {
    const remote = await readContent(id).catch(() => null)
    if (!remote) return false
    target = migrateProject(remote)
    await saveProjectRecord(target)
  }

  cancelPendingSave()
  setActiveProjectId(id)
  replaceProject(
    target,
    {
      selection: null,
      view: landingView(target),
      setupStep: 'cuts',
      role,
      readOnly: role === 'viewer',
      shareView: false,
    },
    false,
  )
  if (!(await attachAudio(target))) {
    // Otherwise the previous project's song stays loaded and plays under this one.
    const previous = getState().audioUrl
    audio.unload()
    set({ audioUrl: null }, false)
    if (previous?.startsWith('blob:')) URL.revokeObjectURL(previous)
    flash('No song on this device for that one yet. Pick the file from Backups.')
  }
  void attachTakes(target)
  return true
}
