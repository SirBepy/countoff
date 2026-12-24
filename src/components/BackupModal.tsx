import { useEffect, useRef, useState } from 'react'
import {
  download,
  exportBackup,
  importBackup,
  readSnapshots,
  requestPersistence,
  restoreSnapshot,
  storageEstimate,
  type Snapshot,
} from '../lib/backup'
import { audio } from '../lib/audio'
import { plural } from '../lib/grid'
import { deleteProject, saveAudio, saveProject } from '../lib/db'
import { signOutUser } from '../lib/firebase'
import { openProjectById } from '../lib/openProject'
import { cancelPendingSave, flash, getState, hasPendingSave, replaceProject, updateProject } from '../lib/store'
import { pushAllProjects, pushNow, resolveConflictKeepMine, resolveConflictTakeRemote, useSyncStatus } from '../lib/syncEngine'
import type { Project } from '../lib/types'
import { useSignIn } from '../lib/useSignIn'

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

export default function BackupModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [usage, setUsage] = useState({ used: 0, quota: 0 })
  const { signingIn, signIn } = useSignIn(() => flash('Google sign-in failed'))
  const [syncingAll, setSyncingAll] = useState(false)
  const [restoredName, setRestoredName] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const audioInput = useRef<HTMLInputElement>(null)
  const syncStatus = useSyncStatus()

  useEffect(() => {
    setSnapshots(readSnapshots(project.id))
    void navigator.storage?.persisted?.().then(setPersisted)
    void storageEstimate().then(setUsage)
  }, [project.id])

  async function askPersistence() {
    const ok = await requestPersistence()
    setPersisted(ok)
    flash(ok ? 'Storage is now protected from cleanup' : 'The browser declined. Export a backup file instead.')
  }

  async function doExport() {
    try {
      download(await exportBackup(), `${project.name || 'countoff'}-backup.json`)
      flash('Backup downloaded')
    } catch {
      flash('Export failed')
    }
  }

  /**
   * Re-attaches a song without touching the choreography. A backup deliberately
   * leaves the audio out, so restoring on another device needs this to finish.
   */
  async function replaceAudio(file: File) {
    try {
      const ctx = new AudioContext()
      const buffer = await ctx.decodeAudioData(await file.arrayBuffer())
      void ctx.close()
      await saveAudio(project.id, file)
      audio.load(URL.createObjectURL(file), project.name)
      updateProject({ audioName: file.name, duration: buffer.duration })
      flash(`Loaded ${file.name}. Counts and lyrics are unchanged.`)
    } catch {
      flash('Could not read that audio file')
    }
  }

  async function doImport(file: File) {
    // Writes the project being left first: restoring keeps the app running, so no unload
    // flush follows, and the edit made in the last 400ms would otherwise be dropped.
    // Before importBackup, because every save also marks its project as the active one.
    const leaving = getState().project
    if (leaving && hasPendingSave()) {
      cancelPendingSave()
      await saveProject(leaving)
    }
    let restored: Project
    try {
      restored = await importBackup(file)
    } catch {
      flash('That file is not a Countoff backup')
      return
    }
    // Open the restored project right here instead of reloading: a reload boots through
    // adoptActiveProject, which refuses a project with no song and lands on Home, so the
    // restore looked like it had silently added a second tile with the same name.
    cancelPendingSave()
    if (!(await openProjectById(restored.id))) {
      flash('Could not open the restored backup')
      return
    }
    setRestoredName(restored.name)
  }

  async function connectGoogle() {
    if (await signIn()) flash('Signed in. Syncing...')
  }

  async function syncAll() {
    setSyncingAll(true)
    const result = await pushAllProjects()
    setSyncingAll(false)
    flash(
      result.failed.length
        ? `Synced ${result.pushed}, ${result.failed.length} failed: ${result.failed.map((f) => f.name).join(', ')}`
        : `Synced ${result.pushed} project${result.pushed === 1 ? '' : 's'}`,
    )
  }

  function disconnect() {
    if (!confirm('Sign out on this device?')) return
    void signOutUser()
    flash('Signed out')
  }

  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal">
        <header>
          <i className="ph ph-shield-check i" /> Your data
          <div className="spacer" />
          <button className="ghost icon" onClick={onClose}>
            <i className="ph ph-x" />
          </button>
        </header>

        <div className="content">
          <div className="field">
            <label>Where it lives</label>
            <p className="muted" style={{ margin: 0 }}>
              The choreography and the audio are stored in this browser on this machine. Signed out, nothing leaves
              it. Signed in, the choreography and the song are copied to your Google account, and a backup file
              leaves the song out.
            </p>
          </div>

          <div className="result" style={{ cursor: 'default' }}>
            <i
              className={`ph ${persisted ? 'ph-shield-check' : 'ph-warning'} i`}
              style={{ color: persisted ? 'var(--e1)' : 'var(--e2)', fontSize: 20 }}
            />
            <div style={{ flex: 1 }}>
              <div className="move-name">{persisted ? 'Protected from browser cleanup' : 'Not protected yet'}</div>
              <div className="move-note">
                {persisted
                  ? `Using ${mb(usage.used)} of ${mb(usage.quota)}`
                  : 'The browser may evict this data if the disk gets full'}
              </div>
            </div>
            {!persisted && (
              <button className="primary" onClick={askPersistence}>
                Protect it
              </button>
            )}
          </div>

          {restoredName && (
            <div className="result" style={{ cursor: 'default' }} role="status">
              <i className="ph ph-music-notes i" style={{ color: 'var(--e2)', fontSize: 20 }} />
              <div style={{ flex: 1 }}>
                <div className="move-name">Restored {restoredName}</div>
                <div className="move-note">A backup leaves the song out. Pick the song file to hear it.</div>
              </div>
              <button className="primary" onClick={() => audioInput.current?.click()}>
                Pick the song
              </button>
            </div>
          )}

          <div className="field">
            <label>Song file</label>
            <div className="row wrap">
              <span className="chip">
                <i className="ph ph-waveform i" /> {project.audioName}
              </span>
              <button onClick={() => audioInput.current?.click()}>
                <i className="ph ph-music-notes i" /> Load a different file
              </button>
            </div>
            <span className="faint" style={{ fontSize: 11 }}>
              Swaps the audio and keeps every count, move and lyric. Use this after restoring a backup, or on a new
              device. Pick the same file and nothing shifts.
            </span>
            <input
              ref={audioInput}
              type="file"
              accept="audio/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void replaceAudio(file)
              }}
            />
          </div>

          <div className="field">
            <label>Backup file</label>
            <div className="row">
              <button className="primary" onClick={doExport}>
                <i className="ph ph-download-simple i" /> Export backup
              </button>
              <button onClick={() => fileInput.current?.click()}>
                <i className="ph ph-upload-simple i" /> Restore from file
              </button>
            </div>
            <span className="faint" style={{ fontSize: 11 }}>
              Contains the choreography, moves, lyrics and markers. The song itself is not included, so pick the same
              audio file again after restoring.
            </span>
            <input
              ref={fileInput}
              type="file"
              accept="application/json"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void doImport(file)
              }}
            />
          </div>

          <div className="field">
            <label>Start over</label>
            <p className="muted" style={{ margin: 0 }}>
              Deletes this choreography and its moves from this device and starts a new song from scratch.
            </p>
            <button
              className="ghost"
              style={{ color: 'var(--danger)' }}
              onClick={async () => {
                if (!confirm('Delete this choreography and start over? This cannot be undone.')) return
                await deleteProject(project.id)
                location.reload()
              }}
            >
              <i className="ph ph-trash i" /> Delete and start over
            </button>
          </div>

          <div className="field">
            <label>Sync across devices</label>
            {syncStatus.configured ? (
              <>
                <div className="result" style={{ cursor: 'default' }}>
                  <i className="ph ph-cloud-check i" style={{ color: 'var(--e1)', fontSize: 20 }} />
                  <div style={{ flex: 1 }}>
                    <div className="move-name">Signed in as {syncStatus.email}</div>
                    <div className="move-note">
                      {syncStatus.syncing
                        ? 'Syncing...'
                        : syncStatus.lastSyncedAt
                          ? `Last synced ${new Date(syncStatus.lastSyncedAt).toLocaleString()}`
                          : 'Not synced yet'}
                    </div>
                  </div>
                  <button onClick={() => void pushNow()} disabled={syncStatus.syncing}>
                    Sync now
                  </button>
                </div>
                <span className="faint" style={{ fontSize: 11 }}>
                  Pushes the choreography to your Google account and pulls in whatever changed elsewhere. The song
                  itself stays on this device only.
                </span>
                <div className="row">
                  <button onClick={() => void syncAll()} disabled={syncStatus.syncing || syncingAll}>
                    <i className="ph ph-cloud-arrow-up i" /> {syncingAll ? 'Syncing all...' : 'Sync all projects'}
                  </button>
                  <button className="ghost" onClick={disconnect}>
                    Sign out
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="muted" style={{ margin: 0 }}>
                  Sign in with Google to carry this choreography between devices. No token to copy, no repo to set
                  up.
                </p>
                <button className="primary" disabled={signingIn} onClick={() => void connectGoogle()}>
                  <i className="ph ph-google-logo i" /> {signingIn ? 'Signing in...' : 'Sign in with Google'}
                </button>
              </>
            )}
          </div>

          {syncStatus.conflict && (
            <div className="field">
              <label>Sync conflict</label>
              <p className="muted" style={{ margin: 0 }}>
                This device saved at {new Date(syncStatus.conflict.local.updatedAt).toLocaleString()}. The cloud has a
                version saved at {new Date(syncStatus.conflict.remote.updatedAt).toLocaleString()}, the{' '}
                {syncStatus.conflict.remote.updatedAt > syncStatus.conflict.local.updatedAt ? 'newer' : 'older'} one.
              </p>
              <div className="row">
                <button className="primary" onClick={() => void resolveConflictKeepMine()}>
                  Keep this device's version
                </button>
                <button onClick={() => void resolveConflictTakeRemote()}>Take the cloud version</button>
              </div>
            </div>
          )}

          <div className="field">
            <label>Automatic history ({snapshots.length})</label>
            {snapshots.length ? (
              snapshots.map((snap, i) => (
                <div key={i} className="result" style={{ cursor: 'default' }}>
                  <i className="ph ph-clock-counter-clockwise i" />
                  <div style={{ flex: 1 }}>
                    <div className="move-name">{new Date(snap.at).toLocaleString()}</div>
                    <div className="move-note">
                      {snap.label} · {plural(snap.project.segments.length, 'song')}
                    </div>
                  </div>
                  <button
                    onClick={async () => {
                      if (!confirm('Replace the current choreography with this version?')) return
                      const restored = await restoreSnapshot(snap)
                      // restoreSnapshot already wrote storage, so drop the queued write before
                      // adopting it or the unload flush puts the pre-restore project back on top.
                      cancelPendingSave()
                      replaceProject(restored, { selection: null }, false)
                      flash('Restored')
                      onClose()
                    }}
                  >
                    Restore
                  </button>
                </div>
              ))
            ) : (
              <span className="faint" style={{ fontSize: 11 }}>
                A version is kept automatically about once a minute while you work.
              </span>
            )}
          </div>
        </div>

        <footer>
          <button className="primary" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </div>
  )
}
