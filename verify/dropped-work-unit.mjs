/* Direct unit test for src/lib/droppedWork.ts, the check syncEngine's sign-in push runs
 * before letting a newer device copy replace the cloud one. The 2026-09-30 incident shape
 * is the first case: a device copy with a later updatedAt but none of the cloud's people,
 * movements, clips or takes. Imports the real module, not a copy.
 * Run: node --experimental-strip-types verify/dropped-work-unit.mjs
 */
import { droppedWork } from '../src/lib/droppedWork.ts'

const results = []
function check(name, pass, detail) {
  results.push({ name, pass })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? ` :: ${JSON.stringify(detail)}` : ''}`)
}

const base = { id: 'p', name: 'asd', segments: [], blocks: [], moves: [], markers: [], updatedAt: 1 }
const rich = {
  ...base,
  people: [{ id: 'ana' }, { id: 'ben' }],
  movements: [{ id: 'm1' }],
  clips: [{ id: 'c1' }],
  takes: [{ id: 't1' }],
  blocks: [{ id: 'b1' }],
}

const empty = { ...base, people: [], movements: [], clips: [], takes: [], blocks: [{ id: 'b9' }], updatedAt: 2 }
const lost = droppedWork(empty, rich)
check(
  'the incident shape: a newer but empty device copy drops all four kinds of work',
  lost.join(',') === 'people,movements,clips,takes',
  lost,
)

const same = droppedWork({ ...rich, updatedAt: 2 }, rich)
check('an identical copy drops nothing', same.length === 0, same)

const grown = droppedWork({ ...rich, people: [...rich.people, { id: 'cid' }], takes: [...rich.takes, { id: 't2' }] }, rich)
check('a copy that only adds work drops nothing', grown.length === 0, grown)

const oneGone = droppedWork({ ...rich, clips: [] }, rich)
check('losing a single clip is caught, and only clips are named', oneGone.join(',') === 'clips', oneGone)

const blocksOnly = droppedWork({ ...rich, blocks: [{ id: 'other' }] }, rich)
check('blocks the sheet re-filled under new ids are not counted as lost work', blocksOnly.length === 0, blocksOnly)

const legacy = droppedWork({ id: 'p', updatedAt: 2 }, { id: 'p', updatedAt: 1 })
check('a copy predating any of these collections neither throws nor reports a loss', legacy.length === 0, legacy)

const passed = results.filter((r) => r.pass).length
console.log(`\n${passed}/${results.length} passed`)
if (passed !== results.length) process.exitCode = 1
