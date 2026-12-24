/* Direct unit test for the QA defect "undo walks through phantom states". A fill or an
 * alternate used to push two history entries (clearRange, then addBlocks), and clearRange
 * pushed one even when it cleared nothing. One user action must be exactly one undo step.
 * Imports the real store and arrange modules, not copies.
 * The store imports its siblings without extensions, which node's own resolver rejects, so
 * the two modules are bundled with the esbuild that ships with vite and imported from there.
 * Run: node verify/undo-steps-unit.mjs
 */
import { build } from 'esbuild'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const out = join(mkdtempSync(join(tmpdir(), 'countoff-unit-')), 'bundle.mjs')
await build({
  stdin: {
    contents: "export * from './src/lib/store'; export * from './src/lib/arrange'",
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: out,
  logLevel: 'error',
})
const { replaceProject, getState, undo, redo, clearRange, fillSelection, alternateSelection } = await import(pathToFileURL(out).href)

const results = []
function check(name, pass, detail) {
  results.push({ name, pass })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? ` :: ${JSON.stringify(detail)}` : ''}`)
}

const moves = [
  { id: 'bounce', name: 'Bounce', beats: 1, energy: 1 },
  { id: 'clap', name: 'Clap', beats: 1, energy: 1 },
]
const base = {
  id: 'p',
  name: 'undo probe',
  audioName: 'x.wav',
  duration: 30,
  segments: [{ id: 's', name: 'Song 1', start: 0, bpm: 120, anchor: 0, transitionIn: 0, countsPerRow: 8, lyrics: [], fit: { offset: 0, scale: 1 } }],
  blocks: [],
  moves,
  markers: [],
  people: [],
  groups: [],
  movements: [],
  takes: [],
  clips: [],
  floor: { cols: 6, rows: 4 },
  walkCounts: 4,
  pinned: [],
  focus: { kind: 'audience' },
  updatedAt: 1,
}
const sel = { segmentId: 's', startBeat: 0, beats: 4 }
const blocks = () => getState().project.blocks
const sig = () => JSON.stringify(blocks().map((b) => [b.moveId, b.startBeat, b.beats]))

// 1. A fill into empty counts is one step: one Ctrl+Z empties the row, and there is nothing left to undo.
replaceProject(structuredClone(base), {}, false)
fillSelection(sel, 'bounce')
check('fill into empty counts places 4 blocks', blocks().length === 4, blocks().length)
undo()
check('one undo removes the whole fill', blocks().length === 0, blocks().length)
check('and no dead step is left behind', getState().canUndo === false)

// 2. A fill over existing moves is one step: one undo brings back exactly what was there, never an empty row.
replaceProject(structuredClone(base), {}, false)
fillSelection(sel, 'bounce')
const before = sig()
fillSelection(sel, 'clap')
check('the replacement fill landed', blocks().every((b) => b.moveId === 'clap'), sig())
undo()
check('one undo restores the previous row, not an empty one', sig() === before, sig())
redo()
check('one redo brings the replacement back', blocks().every((b) => b.moveId === 'clap') && blocks().length === 4, sig())

// 3. Alternate over existing moves is one step too.
replaceProject(structuredClone(base), {}, false)
fillSelection(sel, 'bounce')
const beforeAlt = sig()
alternateSelection(sel, 'bounce', 'clap')
undo()
check('one undo reverts an alternate', sig() === beforeAlt, sig())

// 4. A clear that touches nothing is not an edit.
replaceProject(structuredClone(base), {}, false)
clearRange('s', 0, 4)
check('clearing empty counts pushes no history', getState().canUndo === false)

const failed = results.filter((r) => !r.pass).length
console.log(`\n${results.length - failed}/${results.length} passed`)
// The store's debounced save would reach for IndexedDB, which node has none of.
process.exit(failed ? 1 : 0)
