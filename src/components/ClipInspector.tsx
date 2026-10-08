import type { beatAt } from '../lib/floor'
import { flash, updateClip } from '../lib/store'
import { clipLength, MIN_CLIP, minSrcIn, roomAt, slipRoom } from '../lib/video'
import type { Clip, Project, Take } from '../lib/types'
import { formatPrecise, TimeField } from './TimeField'

/** What one caret click or arrow key is worth. A hundredth is a frame or two, a tenth is
 *  the size of a sync that is visibly off. */
export const NUDGE_STEPS = [0.01, 0.1]

/** A field names an exact time where a handle can only be dragged towards one, so each
 *  one carries the limits its matching drag already enforces. `srcOut` never floors
 *  below where the clip already ends: a clip dragged over its neighbour is legal here,
 *  and merely tabbing through the field must not silently trim it back. */
export function fieldLimits(project: Project, c: Clip, source: Take) {
  const duration = project.duration || 1
  const room = Math.min(source.duration, c.srcIn + roomAt(project, c.songStart, c.id))
  return {
    songStart: { min: 0, max: Math.max(0, duration - clipLength(c)) },
    srcIn: { min: minSrcIn(c), max: c.srcOut - MIN_CLIP },
    srcOut: { min: c.srcIn + MIN_CLIP, max: Math.max(c.srcOut, room) },
  }
}

/** Slides the footage inside a clip while the clip holds still on the song. Neither
 *  handle can do this: both of them retime the song as well as the film. */
export function slip(c: Clip, source: Take, by: number) {
  const shift = slipRoom(c, source, by)
  if (!shift) return flash(by < 0 ? 'No footage before the start of this take' : 'No footage after the end of this take')
  updateClip(c.id, { srcIn: Number((c.srcIn + shift).toFixed(3)), srcOut: Number((c.srcOut + shift).toFixed(3)) })
}

/** A head trim, exactly like the left handle: song start and source in-point move
 *  together, so the clip carries on cutting out at the same moment of the song. */
function trimHead(c: Clip, srcIn: number, key?: string) {
  updateClip(c.id, { songStart: Number((c.songStart + (srcIn - c.srcIn)).toFixed(3)), srcIn }, key)
}

interface Props {
  project: Project
  clip: Clip
  take: Take
  /** The count the clip starts on, if the song has a grid there. */
  here: ReturnType<typeof beatAt>
  /** Shared with VideoScreen's arrow-key nudging, so the chip and the keys agree. */
  step: number
  onStep: (step: number) => void
}

/** The selected clip's exact-time fields, footage slip and step chip. Every edit goes
 *  straight to the store; the step is the one piece of state VideoScreen keeps for it. */
export default function ClipInspector({ project, clip, take, here, step, onStep }: Props) {
  const limits = fieldLimits(project, clip, take)
  return (
    <>
      <i className="ph ph-scissors head" />
      <div className="f">
        <label>Source</label>
        <span className="v src">{take.name}</span>
      </div>
      <div className="f">
        <label>Starts on song</label>
        <TimeField
          value={clip.songStart}
          min={limits.songStart.min}
          max={limits.songStart.max}
          step={step}
          onCommit={(v) => updateClip(clip.id, { songStart: v }, `clip-song-${clip.id}`)}
          onNudge={(v) => updateClip(clip.id, { songStart: v })}
        />
      </div>
      <div className="f">
        <label>Footage sync</label>
        <span className="vs-slip">
          <button
            className="ghost sm icon"
            title={`Shift the film ${Math.round(step * 1000)}ms earlier inside the clip, without moving the clip (Shift+Left)`}
            onClick={() => slip(clip, take, -step)}
          >
            <i className="ph ph-caret-left" />
          </button>
          <span className="amt mono">{step.toFixed(2)}s</span>
          <button
            className="ghost sm icon"
            title={`Shift the film ${Math.round(step * 1000)}ms later inside the clip, without moving the clip (Shift+Right)`}
            onClick={() => slip(clip, take, step)}
          >
            <i className="ph ph-caret-right" />
          </button>
        </span>
      </div>
      <div className="f">
        <label>From</label>
        <TimeField
          value={clip.srcIn}
          min={limits.srcIn.min}
          max={limits.srcIn.max}
          step={step}
          onCommit={(v) => trimHead(clip, v, `clip-in-${clip.id}`)}
          onNudge={(v) => trimHead(clip, v)}
        />
      </div>
      <div className="f">
        <label>To</label>
        <TimeField
          value={clip.srcOut}
          min={limits.srcOut.min}
          max={limits.srcOut.max}
          step={step}
          onCommit={(v) => updateClip(clip.id, { srcOut: v }, `clip-out-${clip.id}`)}
          onNudge={(v) => updateClip(clip.id, { srcOut: v })}
        />
      </div>
      <div className="f">
        <label>Length</label>
        <span className="v">{formatPrecise(clipLength(clip))}</span>
      </div>
      {here && (
        <div className="f">
          <label>Lands on</label>
          <span className="v">count {(here.beat % here.segment.countsPerRow) + 1}</span>
        </div>
      )}
      <div className="f">
        <label>Step</label>
        <span className="vs-step">
          {NUDGE_STEPS.map((s) => (
            <button
              key={s}
              className={`sm${s === step ? ' on' : ''}`}
              title={`Every caret and arrow key moves ${Math.round(s * 1000)}ms`}
              onClick={() => onStep(s)}
            >
              {s.toFixed(2)}
            </button>
          ))}
        </span>
      </div>
    </>
  )
}
