/* Direct unit test for tempo detection doubling slow songs and disagreeing with itself
 * between import and the Beats step. Synthesised click tracks (an accented downbeat, plus a quieter off-beat
 * tick on the second variant, the way a hi-hat sits between kicks) go through the real
 * detectSongTempo, over the window an import measures and over the window the Beats step
 * measures for the same song. Both must land on the right octave, at every track length
 * the QA pass tried, and agree with each other.
 * src/lib/bpm.ts imports its siblings without extensions, so it is bundled with vite's
 * esbuild first, the same way undo-steps-unit.mjs does it.
 * Run: node verify/tempo-unit.mjs
 */
import { build } from 'esbuild'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const out = join(mkdtempSync(join(tmpdir(), 'countoff-unit-')), 'bundle.mjs')
await build({
  stdin: { contents: "export * from './src/lib/bpm'", resolveDir: fileURLToPath(new URL('..', import.meta.url)) },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: out,
  logLevel: 'error',
})
const { detectSongTempo } = await import(pathToFileURL(out).href)

const RATE = 44100

/** Just enough of an AudioBuffer for the detector: one channel of samples. */
function clickTrack(bpm, seconds, offbeat) {
  const data = new Float32Array(Math.round(seconds * RATE))
  const tick = (at, freq, amp) => {
    const start = Math.round(at * RATE)
    const len = Math.round(0.03 * RATE)
    for (let i = 0; i < len && start + i < data.length; i++)
      data[start + i] += amp * Math.sin((2 * Math.PI * freq * i) / RATE) * Math.exp(-i / (0.006 * RATE))
  }
  const beat = 60 / bpm
  // A first beat off zero, so the phase answer is not trivially 0.
  for (let n = 0, t = 0.25; t < seconds; n++, t += beat) {
    tick(t, n % 4 === 0 ? 1600 : 1000, n % 4 === 0 ? 0.9 : 0.6)
    if (offbeat) tick(t + beat / 2, 6000, 0.25)
  }
  return { sampleRate: RATE, numberOfChannels: 1, duration: seconds, length: data.length, getChannelData: () => data }
}

const results = []
function check(name, pass, detail) {
  results.push(pass)
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? ` :: ${JSON.stringify(detail)}` : ''}`)
}

for (const offbeat of [false, true]) {
  for (const bpm of [60, 65, 75, 85, 90, 100, 120, 128, 150, 170]) {
    for (const seconds of [20, 30, 45]) {
      const buffer = clickTrack(bpm, seconds, offbeat)
      // What an import measures: the whole file is one song.
      const imported = detectSongTempo(buffer, 0, seconds)
      // What the Beats step measures for that same song after a cut at 0 and the file's end.
      const beats = detectSongTempo(buffer, 0, buffer.duration)
      const label = `${bpm} BPM${offbeat ? ' with off-beats' : ''}, ${seconds}s`
      check(`${label}: import reads it on the right octave`, imported.measurable && Math.abs(imported.bpm - bpm) <= 1, imported.bpm)
      check(`${label}: the Beats step reads the same as import`, beats.measurable && beats.bpm === imported.bpm, [beats.bpm, imported.bpm])
    }
  }
}

// A song that starts mid-file (a second cut) is measured inside its own bounds, with the phase walked back to its start.
const medley = clickTrack(90, 60, true)
const second = detectSongTempo(medley, 30, 60)
check('a song starting at 30s reads 90, not 180', second.measurable && Math.abs(second.bpm - 90) <= 1, second.measurable && second.bpm)
check('and its first beat is at or after its own start', second.measurable && second.phase >= 30 && second.phase < 30 + 60 / 90, second.measurable && second.phase)

const failed = results.filter((r) => !r).length
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
