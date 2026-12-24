/* Direct unit test for lib/grid.ts's plural(): the QA pass found "1 songs", "1 takes",
 * "1 clips" and "Clap - 1 counts" printed on screen. Imports the real module, bundled with
 * the esbuild that ships with vite because grid.ts is imported without extensions elsewhere.
 * Run: node verify/plural-unit.mjs
 */
import { build } from 'esbuild'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const out = join(mkdtempSync(join(tmpdir(), 'countoff-unit-')), 'bundle.mjs')
await build({
  stdin: { contents: "export * from './src/lib/grid'", resolveDir: fileURLToPath(new URL('..', import.meta.url)) },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: out,
  logLevel: 'error',
})
const { plural } = await import(pathToFileURL(out).href)

const cases = [
  [plural(1, 'song'), '1 song'],
  [plural(0, 'song'), '0 songs'],
  [plural(2, 'take'), '2 takes'],
  [plural(1, 'count'), '1 count'],
  [plural(8, 'count'), '8 counts'],
]
let failed = 0
for (const [got, want] of cases) {
  const pass = got === want
  if (!pass) failed++
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${want} :: ${JSON.stringify(got)}`)
}
console.log(`\n${cases.length - failed}/${cases.length} passed`)
process.exit(failed ? 1 : 0)
