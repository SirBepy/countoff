import { audio, useAudio } from '../lib/audio'
import { formatTime } from '../lib/grid'
import { markSetupDone, set, useStore } from '../lib/store'
import type { Project } from '../lib/types'
import SetupCuts from './SetupCuts'
import SetupBeats from './SetupBeats'
import SetupLyrics from './SetupLyrics'

export const STEPS = ['cuts', 'beats', 'lyrics'] as const
export type Step = (typeof STEPS)[number]

export const STEP_LABEL: Record<Step, string> = {
  cuts: 'Cuts',
  beats: 'Beats',
  lyrics: 'Lyrics',
}

/**
 * The ordered shell around the three setup steps: which step is showing, Back/Next,
 * and the final step's exit to the sheet. All chrome lives here, never in a step -
 * a step only ever receives `{ project }`, same shape as the flat list it replaces.
 * The topbar picker (src/App.tsx) reaches every step directly too, so this never
 * gates re-entry - it only orders a fresh walkthrough.
 *
 * It also owns the transport: "Cut here", "Set the 1" and "Add line at playhead" all
 * depend on hearing the song, and on a phone there is no Space key, so without a play
 * button here the downbeat could not be found by ear at all.
 */
export default function SetupFlow({ project, onHome }: { project: Project; onHome?: () => void }) {
  const { time, playing } = useAudio()
  const setupStep = useStore((s) => s.setupStep)
  const index = STEPS.indexOf(setupStep)

  const goTo = (step: Step) => set({ setupStep: step }, false)
  const goToSheet = () => {
    markSetupDone()
    set({ view: 'sheet' }, false)
  }

  return (
    <div className="setup-flow">
      <div className="setup-flow-head">
        {onHome && (
          <button className="ghost icon" onClick={onHome} title="Back to my choreographies">
            <i className="ph ph-folders" />
          </button>
        )}
        <div className="setup-flow-transport">
          <button className="primary setup-flow-play" onClick={() => audio.toggle()} title={playing ? 'Pause (Space)' : 'Play (Space)'}>
            <i className={`ph ${playing ? 'ph-pause' : 'ph-play'}`} />
          </button>
          <span className="mono faint" style={{ fontSize: 12 }}>
            {formatTime(time)}
          </span>
        </div>
        <div className="setup-flow-steps">
          {STEPS.map((step, i) => (
            <button
              key={step}
              className={`setup-flow-step${step === setupStep ? ' on' : ''}${i < index ? ' done' : ''}`}
              onClick={() => goTo(step)}
            >
              <span className="setup-flow-step-num">{i + 1}</span>
              {STEP_LABEL[step]}
            </button>
          ))}
        </div>
        <div className="setup-flow-nav">
          {index > 0 && (
            <button className="ghost" onClick={() => goTo(STEPS[index - 1])}>
              <i className="ph ph-arrow-left i" /> Back
            </button>
          )}
          {index < STEPS.length - 1 ? (
            <button className="primary" onClick={() => goTo(STEPS[index + 1])}>
              Next <i className="ph ph-arrow-right i" />
            </button>
          ) : (
            <button className="primary" onClick={goToSheet}>
              Go to the sheet <i className="ph ph-check i" />
            </button>
          )}
        </div>
      </div>
      <div className="setup-flow-body">
        {setupStep === 'cuts' && <SetupCuts project={project} />}
        {setupStep === 'beats' && <SetupBeats project={project} />}
        {setupStep === 'lyrics' && <SetupLyrics project={project} />}
      </div>
    </div>
  )
}
