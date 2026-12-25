import { loadAudio } from './db'

const HOP = 512
const MIN_BPM = 60
const MAX_BPM = 185
/** How close the double-tempo lag must score to the best one to be preferred over it. */
const OCTAVE_RATIO = 0.9
/** Down to here the double-tempo lag is an ambiguous alternation, settled by PRIOR_BPM. */
const AMBIGUOUS_RATIO = 0.5
/** The tempo listeners default to when a pattern fits two octaves equally well. */
const PRIOR_BPM = 115
/** Half-width in frames of the triangular smoothing applied to the onset envelope. */
const SMOOTH = 2

export interface TempoEstimate {
  bpm: number
  /** Time of the first beat, phase-aligned but not necessarily a downbeat. */
  phase: number
  /** 0-1. Below ~0.25 the envelope had no clear pulse, so prompt the user to tap instead. */
  confidence: number
}

const MIN_MEASURABLE_SECONDS = 8

/**
 * `measurable: false` is its own outcome, not a low-confidence reading, so a range
 * too short to analyse can never be mistaken for a fabricated 120 BPM guess.
 */
export type TempoResult = ({ measurable: true } & TempoEstimate) | { measurable: false; secondsNeeded: number }

/**
 * Rectified energy difference per hop. Rising energy marks note onsets, which
 * pulse at the beat rate far more cleanly than raw amplitude does.
 */
function onsetEnvelope(buffer: AudioBuffer): { env: Float32Array; fps: number } {
  const channel = buffer.getChannelData(0)
  const other = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null
  const frames = Math.floor(channel.length / HOP)
  const energy = new Float32Array(frames)
  for (let i = 0; i < frames; i++) {
    let sum = 0
    const start = i * HOP
    for (let j = 0; j < HOP; j++) {
      const s = other ? (channel[start + j] + other[start + j]) * 0.5 : channel[start + j]
      sum += s * s
    }
    energy[i] = Math.sqrt(sum / HOP)
  }
  const env = new Float32Array(frames)
  for (let i = 1; i < frames; i++) env[i] = Math.max(0, energy[i] - energy[i - 1])
  return { env, fps: buffer.sampleRate / HOP }
}

/** Mean-removed and smoothed over a few frames. A beat period is rarely a whole number of
 *  frames, and an unsmoothed onset is one frame wide, so a lag a fraction of a frame off
 *  the true period missed every onset and scored a fast song below its own half tempo. */
function normalise(env: Float32Array) {
  const smooth = new Float32Array(env.length)
  for (let i = 0; i < env.length; i++) {
    let sum = 0
    let weight = 0
    for (let k = -SMOOTH; k <= SMOOTH; k++) {
      const j = i + k
      if (j < 0 || j >= env.length) continue
      const w = SMOOTH + 1 - Math.abs(k)
      sum += env[j] * w
      weight += w
    }
    smooth[i] = sum / weight
  }
  let mean = 0
  for (const v of smooth) mean += v
  mean /= smooth.length || 1
  for (let i = 0; i < smooth.length; i++) smooth[i] -= mean
  return smooth
}

/**
 * Autocorrelation over the onset envelope: the lag with the highest correlation
 * inside the BPM window is the beat period.
 */
export function detectTempo(buffer: AudioBuffer, from = 0, to = Infinity, origin = 0): TempoResult {
  const { env: raw, fps } = onsetEnvelope(buffer)
  const startFrame = Math.max(0, Math.floor(from * fps))
  const endFrame = Math.min(raw.length, Math.ceil(Math.min(to, buffer.duration) * fps))
  const slice = normalise(raw.subarray(startFrame, endFrame))
  if (slice.length < fps * MIN_MEASURABLE_SECONDS) return { measurable: false, secondsNeeded: MIN_MEASURABLE_SECONDS }

  const minLag = Math.floor((60 / MAX_BPM) * fps)
  const maxLag = Math.ceil((60 / MIN_BPM) * fps)
  let bestLag = minLag
  let bestScore = -Infinity
  let zeroLag = 0
  for (const v of slice) zeroLag += v * v

  const scores = new Float64Array(maxLag + 1)
  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0
    for (let i = 0; i + lag < slice.length; i++) score += slice[i] * slice[i + lag]
    // Longer lags overlap fewer samples, so normalise before comparing.
    scores[lag] = score / (slice.length - lag)
    if (scores[lag] > bestScore) {
      bestScore = scores[lag]
      bestLag = lag
    }
  }

  // A period of two beats correlates almost as well as one beat, so a fast song can peak
  // at half its tempo. The faster octave wins when it is nearly as strong; a slow song's
  // half-beat lag lands between its beats and scores far lower, so it keeps its own tempo.
  // In between sits a loud-soft alternation, which is the same signal whether it is a slow
  // song with off-beat hats or a fast one with a faint backbeat: it takes the octave nearer
  // the tempo people tap along to by default.
  // Half a whole-frame lag falls between frames, so take the stronger of its neighbours.
  const near = Math.floor(bestLag / 2)
  const half = scores[near + 1] > scores[near] ? near + 1 : near
  // A best score at or under zero means no pulse at all, where the ratio would invert.
  if (half >= minLag && bestScore > 0) {
    const ratio = scores[half] / bestScore
    const distanceFromPrior = (lag: number) => Math.abs(Math.log((60 * fps) / lag / PRIOR_BPM))
    const nearerPrior = distanceFromPrior(half) < distanceFromPrior(bestLag)
    if (ratio >= OCTAVE_RATIO || (ratio >= AMBIGUOUS_RATIO && nearerPrior)) {
      bestLag = half
      bestScore = scores[half]
    }
  }

  // One hop is ~3 BPM of resolution up here, enough to drift a grid by seconds
  // over a four-minute track, so interpolate the peak to sub-hop precision.
  let refinedLag = bestLag
  if (bestLag > minLag && bestLag < maxLag) {
    const [a, b, c] = [scores[bestLag - 1], scores[bestLag], scores[bestLag + 1]]
    const denom = a - 2 * b + c
    if (denom !== 0) refinedLag = bestLag + Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom))
  }

  // No octave folding here: the lag search above is already bounded to MIN_BPM..MAX_BPM,
  // and doubling everything under 90 is what turned every 75 BPM song into 150.
  const bpm = (60 * fps) / refinedLag

  const period = (60 / bpm) * fps
  let bestPhase = 0
  let bestPhaseScore = -Infinity
  for (let offset = 0; offset < period; offset++) {
    let score = 0
    for (let t = offset; t < slice.length; t += period) score += slice[Math.round(t)] ?? 0
    if (score > bestPhaseScore) {
      bestPhaseScore = score
      bestPhase = offset
    }
  }

  const confidence = zeroLag > 0 ? Math.min(1, Math.max(0, (bestScore * (slice.length - bestLag)) / zeroLag)) : 0
  const rounded = Math.round(bpm * 10) / 10
  // Analysis starts mid-track to dodge the intro, so walk the detected beat back
  // to the first one at or after `origin`. Otherwise the grid starts 20s in and
  // everything before it is unreachable on the sheet.
  const beat = 60 / rounded
  const detected = from + bestPhase / fps
  const phase = detected - Math.floor((detected - origin) / beat) * beat

  return { measurable: true, bpm: rounded, phase, confidence }
}

/**
 * Tempo of one song spanning [start, end) of the file. The one window rule every
 * whole-song detection uses (import, the Beats step), so the same song never reads two
 * different tempos depending on which screen asked: intros and fades skew the estimate,
 * so skip the first 20s (or a tenth of a shorter song) and measure up to a minute.
 */
export function detectSongTempo(buffer: AudioBuffer, start: number, end: number): TempoResult {
  const stop = Math.min(end, buffer.duration)
  const length = stop - start
  // Never skip so much that a short song drops under the measurable floor.
  const from = start + Math.max(0, Math.min(20, length * 0.1, length - MIN_MEASURABLE_SECONDS))
  return detectTempo(buffer, from, Math.min(from + 60, stop), start)
}

/** Median inter-tap interval, so one clumsy tap does not wreck the estimate. */
export function bpmFromTaps(times: number[]): number | null {
  if (times.length < 4) return null
  const gaps = times.slice(1).map((t, i) => t - times[i]).filter((g) => g > 0.2 && g < 2)
  if (gaps.length < 3) return null
  gaps.sort((a, b) => a - b)
  const median = gaps[Math.floor(gaps.length / 2)]
  return Math.round((60 / median) * 10) / 10
}

/** Only place that opens a transient decode `AudioContext`; always closes it, even on failure. */
export async function decodeAudioBlob(blob: Blob): Promise<AudioBuffer> {
  const ctx = new AudioContext()
  try {
    return await ctx.decodeAudioData(await blob.arrayBuffer())
  } finally {
    void ctx.close()
  }
}

/** Re-decodes the stored audio and measures tempo over [from, to); null if there is none yet. */
export async function measureStoredTempo(from: number, to: number, origin = from): Promise<TempoResult | null> {
  const blob = await loadAudio()
  if (!blob) return null
  const buffer = await decodeAudioBlob(blob)
  return detectTempo(buffer, from, to, origin)
}

/** The stored song's tempo for one whole song, under the same window rule as import and Beats. */
export async function measureStoredSongTempo(start: number, end: number): Promise<TempoResult | null> {
  const blob = await loadAudio()
  if (!blob) return null
  return detectSongTempo(await decodeAudioBlob(blob), start, end)
}
