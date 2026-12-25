import { segmentAt } from './grid'
import { getState, updateSegment, uid } from './store'
import type { LyricLine } from './types'

const API = 'https://lrclib.net/api'

export interface LrcResult {
  id: number
  trackName: string
  artistName: string
  albumName: string | null
  duration: number | null
  instrumental: boolean
  plainLyrics: string | null
  syncedLyrics: string | null
}

export async function searchLyrics(query: string): Promise<LrcResult[]> {
  const res = await fetch(`${API}/search?q=${encodeURIComponent(query)}`)
  if (!res.ok) throw new Error(`LRCLIB search failed (${res.status})`)
  const rows: LrcResult[] = await res.json()
  // Synced results are the only ones worth placing on a timeline.
  return rows.sort((a, b) => Number(!!b.syncedLyrics) - Number(!!a.syncedLyrics)).slice(0, 12)
}

/** Parses `[mm:ss.xx] text`, the format LRCLIB returns in `syncedLyrics`. A row with no
 * stamp is kept as an untimed line (time -1) rather than dropped, so it's never silently lost. */
export function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = []
  for (const row of lrc.split('\n')) {
    const stamps = [...row.matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)]
    const text = row.replace(/\[[^\]]*\]/g, '').trim()
    if (!text) continue
    if (!stamps.length) {
      lines.push({ id: uid(), time: -1, text })
      continue
    }
    for (const [, mm, ss, frac] of stamps) {
      const fraction = frac ? Number(`0.${frac}`) : 0
      const time = Number(mm) * 60 + Number(ss) + fraction
      lines.push({ id: uid(), time, text, srcTime: time })
    }
  }
  return lines.sort(byLyricTime)
}

/** Timed lines by time, then untimed ones in the order they were pasted: a line given a
 *  time leaves the untimed run instead of jumping above it, and tap-to-sync's "next" line
 *  stays the first untimed one on screen. Array sort is stable, so paste order holds. */
export const byLyricTime = (a: LyricLine, b: LyricLine) =>
  Number(a.time < 0) - Number(b.time < 0) || (a.time < 0 ? 0 : a.time - b.time)

/** Splits pasted plain lyrics into untimed lines for tap-to-sync. */
export function parsePlain(text: string): LyricLine[] {
  return text
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => ({ id: uid(), time: -1, text: t }))
}

/** Hand-placed line at `time`, addressed to the segment that owns that moment. No srcTime, so Phase 2's re-fit skips it. */
export function addLyricAt(time: number): string | null {
  const project = getState().project
  if (!project?.segments.length) return null
  const segment = segmentAt(project.segments, time)
  const id = uid()
  const line: LyricLine = { id, time, text: '' }
  updateSegment(segment.id, { lyrics: [...segment.lyrics, line].sort(byLyricTime) })
  return id
}

export const shiftLyrics = (lines: LyricLine[], by: number): LyricLine[] =>
  lines.map((l) => (l.time < 0 ? l : { ...l, time: l.time + by }))

export function lyricAt(lines: LyricLine[], time: number): LyricLine | null {
  let current: LyricLine | null = null
  for (const line of lines) {
    if (line.time >= 0 && line.time <= time) current = line
    else if (line.time > time) break
  }
  return current
}

/** The lyric lines whose timestamps fall inside a beat window, for one sheet row. An
 *  untimed line (-1) belongs to no row, even one whose window starts before zero. */
export function lyricsBetween(lines: LyricLine[], from: number, to: number): LyricLine[] {
  return lines.filter((l) => l.time >= 0 && l.time >= from && l.time < to)
}

/** A paste adds to the song's lines rather than replacing them, so a second paste never
 *  silently wipes the first. A timed line already there with the same text and time is
 *  not doubled, so pasting the same LRC twice is harmless; untimed lines are always kept,
 *  since a chorus legitimately repeats. */
export function appendLyrics(existing: LyricLine[], incoming: LyricLine[]): LyricLine[] {
  const fresh = incoming.filter(
    (l) => l.time < 0 || !existing.some((e) => e.text === l.text && Math.abs(e.time - l.time) < 0.01),
  )
  return [...existing, ...fresh]
}

/** Two lines closer than this are the same moment: a double tap, not two lyrics. */
const SAME_MOMENT = 0.05

/** A new hand-placed line at `time`, or null when a line already sits on that moment. */
export function addLineAt(lines: LyricLine[], time: number, text = 'New line'): LyricLine[] | null {
  if (lines.some((l) => l.time >= 0 && Math.abs(l.time - time) < SAME_MOMENT)) return null
  return [...lines, { id: uid(), time, text }]
}

/** Tap-to-sync: gives the first untimed line, in pasted order, the time `time`. Null when
 *  every line already has a time. */
export function timeNextLine(lines: LyricLine[], time: number): LyricLine[] | null {
  const index = lines.findIndex((l) => l.time < 0)
  if (index < 0) return null
  return lines.map((l, i) => (i === index ? { ...l, time } : l))
}

export const untimedCount = (lines: LyricLine[]) => lines.filter((l) => l.time < 0).length
