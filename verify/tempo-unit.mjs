/* Direct unit test that tempo detection reads 60-170 BPM songs on the right octave (a
 * plain slow beat is not doubled, a faint backbeat up to about 160 BPM is not halved;
 * above 115 times root 2 the backbeat's half tempo is nearer the prior and wins), and that import and the Beats step agree on the
 * same song. Synthesised click tracks (an accented downbeat, plus a quieter off-beat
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
function clickTrack(bpm, seconds, offbeat, backbeat = false) {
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
    // A backbeat track alternates a loud kick with a faint, brighter snare, so a lag of two
    // beats correlates better than one: the shape that can pull a mid-tempo song down an octave.
    if (backbeat) tick(t, n % 2 === 0 ? 120 : 3000, n % 2 === 0 ? 0.9 : 0.3)
    else tick(t, n % 4 === 0 ? 1600 : 1000, n % 4 === 0 ? 0.9 : 0.6)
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
      // A slow beat with off-beat ticks is the very signal of a song twice as fast with a faint
      // backbeat; it reads in the octave nearer 115 BPM, so under about 81 it reads doubled.
      const expected = offbeat && bpm < 81 ? bpm * 2 : bpm
      check(`${label}: import reads it on the right octave (${expected})`, imported.measurable && Math.abs(imported.bpm - expected) <= 1, imported.bpm)
      check(`${label}: the Beats step reads the same as import`, beats.measurable && beats.bpm === imported.bpm, [beats.bpm, imported.bpm])
    }
  }
}

// The lag search reaches 60 BPM, so a mid-tempo song's two-beat lag is a candidate too.
for (const bpm of [110, 120, 128, 135, 150, 160]) {
  for (const offbeat of [false, true]) {
    const got = detectSongTempo(clickTrack(bpm, 30, offbeat, true), 0, 30)
    check(`${bpm} BPM backbeat${offbeat ? ' with off-beats' : ''}: not read at half tempo`, got.measurable && Math.abs(got.bpm - bpm) <= 1, got.bpm)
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
