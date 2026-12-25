/* Direct unit test for the lyric-line rules behind QA round 2's lyric defects and todo
 * pc-0070: a second paste appends instead of wiping, an untimed line belongs to no sheet
 * row, tap-to-sync times the lines in pasted order, and a double "Add line at playhead"
 * makes one line, not two identical ones, and a newly timed line never sorts below the untimed run. Imports the real src/lib/lrc.ts, bundled with
 * vite's esbuild because it imports its siblings without extensions.
 * Run: node verify/lyrics-unit.mjs
 */
import { build } from 'esbuild'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const out = join(mkdtempSync(join(tmpdir(), 'countoff-unit-')), 'bundle.mjs')
await build({
  stdin: { contents: "export * from './src/lib/lrc'", resolveDir: fileURLToPath(new URL('..', import.meta.url)) },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: out,
  logLevel: 'error',
})
const { parsePlain, parseLrc, appendLyrics, lyricsBetween, timeNextLine, addLineAt, untimedCount, byLyricTime } = await import(pathToFileURL(out).href)

const results = []
function check(name, pass, detail) {
  results.push(pass)
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? ` :: ${JSON.stringify(detail)}` : ''}`)
}
const texts = (lines) => lines.map((l) => l.text)

const first = parsePlain('one\ntwo\nthree')
const both = appendLyrics(first, parsePlain('four\nfive'))
check('a second paste keeps the first paste', texts(both).join() === 'one,two,three,four,five', texts(both))
check('a repeated chorus line is kept, not deduplicated', appendLyrics(first, parsePlain('one')).length === 4)

const lrc = parseLrc('[00:01.00] a\n[00:02.00] b')
check('pasting the same LRC twice does not double it', appendLyrics(lrc, parseLrc('[00:01.00] a\n[00:02.00] b')).length === 2)

check('an untimed line belongs to no row, even one starting before zero', lyricsBetween(first, -5, 5).length === 0)
check('a timed line still lands in its row', lyricsBetween(lrc, 0.5, 1.5).length === 1)

const once = timeNextLine(both, 10)
check('tap-to-sync times the first pasted line first', once[0].text === 'one' && once[0].time === 10, once[0])
check('and leaves the rest untimed', untimedCount(once) === 4, untimedCount(once))
let all = both
for (let t = 1; t <= 5; t++) all = timeNextLine(all, t)
check('five taps time five lines in pasted order', texts(all).join() === 'one,two,three,four,five' && untimedCount(all) === 0)
const sorted = [...timeNextLine(both, 12.5)].sort(byLyricTime)
check('a line given a time sorts above the untimed run, which keeps pasted order', texts(sorted).join() === 'one,two,three,four,five', texts(sorted))
const mixed = [...appendLyrics(parsePlain('x\ny'), parseLrc('[00:03.00] c\n[00:01.00] a'))].sort(byLyricTime)
check('timed lines sort by time, untimed after them', texts(mixed).join() === 'a,c,x,y', texts(mixed))
check('a tap with nothing left to time changes nothing', timeNextLine(all, 9) === null)

const added = addLineAt([], 1.6)
check('Add line at playhead adds a line', added && added.length === 1)
check('a second tap on the same moment adds nothing', addLineAt(added, 1.6) === null)
check('a tap a moment later still adds', addLineAt(added, 2.6)?.length === 2)

const failed = results.filter((r) => !r).length
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
