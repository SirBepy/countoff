/* Regression probe for the 2026-12-25 QA round 2 defects, plus the landing half of todo
 * pc-0070 (the octave half of pc-0069 is tempo-unit.mjs, the lyric rules lyrics-unit.mjs):
 *   1. A deleted project came back: delete the open one, New, then the X reopened it.
 *   3. A second lyrics paste wiped the lines already there.
 *   4. A lyric time could not be typed: each key reformatted and re-sorted the row.
 *   5. An export right after an edit left the edit out.
 *   9. Enter on a Home rename also opened the project.
 *  10. Play with no song attached showed Pause over silence.
 *  pc-0070: an import and a reload of the same empty project landed on different screens,
 *  "Go to the sheet" did not survive a reload, and pasted untimed lines were invisible.
 * Run: node verify/qa2-probe.cjs [port]
 */
const fs = require('fs')
const path = require('path')
const { withBrowser, desktopContext, seedProject, readProject, silentWav, screenshotDir, createChecklist } = require('./harness.cjs')
const { PROJECT } = require('./fixtures.cjs')

const PORT = process.argv[2] || '42210'
const URL = `http://localhost:${PORT}`
const { check, report } = createChecklist()

/** Raw IndexedDB access from the page, since a probe must read past the app's own state. */
const idb = (page, op, store, key, value) =>
  page.evaluate(
    ({ op, store, key, value }) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('countoff')
        open.onsuccess = () => {
          const s = open.result.transaction(store, op === 'get' || op === 'getAll' ? 'readonly' : 'readwrite').objectStore(store)
          const r = op === 'put' ? s.put(value, key) : op === 'getAll' ? s.getAll() : s[op](key)
          r.onsuccess = () => resolve(r.result ?? null)
          r.onerror = () => reject(r.error)
        }
        open.onerror = () => reject(open.error)
      }),
    { op, store, key, value },
  )

const libraryNames = async (page) => ((await idb(page, 'getAll', 'project')) || []).map((p) => p.name).sort()

async function deletedStaysDeleted(browser) {
  const ctx = await browser.newContext(desktopContext())
  const page = await ctx.newPage()
  page.on('dialog', (d) => d.accept())
  await seedProject(page, URL, { project: { ...PROJECT, id: 'doomed', name: 'doomed' }, audioBytes: silentWav(3) })
  await idb(page, 'put', 'project', 'keeper', { ...PROJECT, id: 'keeper', name: 'keeper', updatedAt: Date.now() - 60000 })
  await page.click('button[title^="Your choreographies"]')
  await page.waitForSelector('.home-card.new')
  const doomed = page.locator('.home-card', { hasText: 'doomed' })
  await doomed.locator('.home-more').click()
  await page.locator('.home-menu button', { hasText: 'Delete' }).click()
  await page.waitForTimeout(600)
  await page.click('.home-card.new')
  await page.waitForSelector('.drop')
  const back = page.locator('button[title="Back to current project"]')
  check('1: after deleting the open project, New offers no way back into it', (await back.count()) === 0, `${await back.count()} back buttons`)
  if (await back.count()) {
    await back.click()
    await page.waitForTimeout(400)
    // The QA repro: one edit on the reopened project wrote it back to the library.
    if (await page.locator('.project-name').count()) await page.fill('.project-name', 'ZOMBIE')
    await page.waitForTimeout(800)
  }
  await page.goto(URL, { waitUntil: 'networkidle' })
  await page.waitForTimeout(800)
  const names = await libraryNames(page)
  check('1: and after a reload the library still holds only the kept project', JSON.stringify(names) === '["keeper"]', JSON.stringify(names))
  await ctx.close()
}

async function renameEnterStaysHome(browser) {
  const ctx = await browser.newContext(desktopContext())
  const page = await ctx.newPage()
  await seedProject(page, URL, { project: PROJECT, audioBytes: silentWav(3) })
  await page.click('button[title^="Your choreographies"]')
  await page.waitForSelector('.home-card.new')
  await page.locator('.home-card', { hasText: PROJECT.name }).locator('.home-more').click()
  await page.locator('.home-menu button', { hasText: 'Rename' }).click()
  await page.fill('.home-rename', 'Renamed on Home')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(700)
  check('9: Enter in a Home rename stays on Home', (await page.locator('.home-card.new').count()) === 1)
  const saved = await idb(page, 'get', 'project', PROJECT.id)
  check('9: and saves the name', saved?.name === 'Renamed on Home', saved?.name)
  await ctx.close()
}

async function exportCarriesLastEdit(browser) {
  const ctx = await browser.newContext({ ...desktopContext(), acceptDownloads: true })
  const page = await ctx.newPage()
  await seedProject(page, URL, { project: PROJECT, audioBytes: silentWav(3) })
  // The modal is opened first, so the export lands well inside the 400ms save debounce.
  await page.click('button[title*="Backups"]')
  await page.waitForSelector('.modal-back')
  await page.evaluate(async () => {
    const { updateProject } = await import('/src/lib/store.ts')
    updateProject({ name: 'Edited just before export' })
  })
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByText('Export backup').click()])
  const inside = JSON.parse(fs.readFileSync(await download.path(), 'utf8')).project.name
  check('5: an export right after an edit carries the edit', inside === 'Edited just before export', inside)
  await ctx.close()
}

async function playWithoutSong(browser) {
  const ctx = await browser.newContext(desktopContext())
  const page = await ctx.newPage()
  await seedProject(page, URL, { project: PROJECT, audioBytes: silentWav(3) })
  await idb(page, 'delete', 'audio', PROJECT.id)
  await page.goto(URL, { waitUntil: 'networkidle' })
  await page.waitForSelector('.home-card.new')
  await page.locator('.home-card', { hasText: PROJECT.name }).click()
  await page.waitForSelector('.bar-play')
  await page.waitForTimeout(3000) // past the "no song" toast from opening it
  await page.click('.bar-play')
  await page.waitForTimeout(400)
  const state = await page.evaluate(() => ({
    paused: document.querySelector('audio')?.paused,
    title: document.querySelector('.bar-play')?.getAttribute('title'),
    toast: document.querySelector('.toast')?.textContent ?? null,
  }))
  check('10: Play with no song attached does not claim to play', state.paused !== false && state.title?.startsWith('Play'), JSON.stringify(state))
  check('10: and says why', !!state.toast && /song/i.test(state.toast), state.toast)
  await ctx.close()
}

async function lyricsAndLanding(browser) {
  const ctx = await browser.newContext(desktopContext())
  const page = await ctx.newPage()
  await seedProject(page, URL, { project: { ...PROJECT, id: 'qa2-empty', name: 'Empty song', blocks: [], segments: [{ ...PROJECT.segments[0], lyrics: [] }] }, audioBytes: silentWav(30) })
  await page.waitForSelector('.setup-flow')
  await page.locator('.setup-flow-step', { hasText: 'Lyrics' }).click()
  await page.fill('.lyrics-card textarea', 'one\ntwo\nthree')
  await page.locator('.lyrics-card button.primary', { hasText: 'Import' }).click()
  await page.fill('.lyrics-card textarea', 'four\nfive')
  await page.locator('.lyrics-card button.primary', { hasText: 'Import' }).click()
  await page.waitForTimeout(300)
  const rows = await page.locator('.lyrics-card .lyric-edit').count()
  check('3: a second paste adds to the first instead of wiping it', rows === 5, `${rows} rows`)

  // Typed into the first untimed line, the way a dancer would, key by key.
  const field = page.locator('.lyrics-card .lyric-edit input.mono').first()
  const textOfFirst = await page.locator('.lyrics-card .lyric-edit').first().locator('input:not(.mono)').inputValue()
  await field.click()
  await page.keyboard.type('12.5', { delay: 60 })
  const whileTyping = await field.inputValue()
  await page.keyboard.press('Enter')
  const saved = await readProject(page)
  const line = saved.segments[0].lyrics.find((l) => l.text === textOfFirst)
  check('4: a multi-digit time types as typed', whileTyping === '12.5', whileTyping)
  check('4: and lands on the line it was typed into', line?.time === 12.5, JSON.stringify(line))

  const timeNext = page.locator('.lyrics-card button', { hasText: 'Time next line' })
  check('pc-0070: untimed lines offer tap-to-sync', (await timeNext.count()) === 1)
  const shots = screenshotDir('qa2')
  await page.locator('.lyrics-card').screenshot({ path: path.join(shots, 'setup-lyrics-untimed.png') })

  await page.locator('.setup-flow button', { hasText: 'Go to the sheet' }).click()
  await page.waitForSelector('.counts')
  const notice = page.locator('.untimed-lyrics')
  await page.screenshot({ path: path.join(shots, 'sheet-untimed-notice.png') })
  check('pc-0070: the sheet says how many lines still need timing', (await notice.count()) === 1 && /4/.test(await notice.textContent()), await notice.count() ? await notice.textContent() : 'none')
  await page.goto(URL, { waitUntil: 'networkidle' })
  await page.waitForSelector('.counts, .setup-flow')
  check('pc-0070: after "Go to the sheet", a reload stays on the sheet', (await page.locator('.setup-flow').count()) === 0)
  await ctx.close()
}

async function importLanding(browser) {
  const ctx = await browser.newContext(desktopContext())
  const page = await ctx.newPage()
  await page.goto(URL, { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => {
    indexedDB.deleteDatabase('countoff')
    localStorage.clear()
  })
  await page.goto(URL, { waitUntil: 'networkidle' })
  await page.click('.home-card.new')
  await page.setInputFiles('.drop input[type=file]', { name: 'fresh.wav', mimeType: 'audio/wav', buffer: silentWav(12) })
  await page.waitForSelector('.drop', { state: 'detached', timeout: 10000 })
  await page.waitForTimeout(300)
  const fresh = (await page.locator('.setup-flow').count()) === 1 ? 'setup' : 'sheet'
  await page.waitForTimeout(600)
  await page.goto(URL, { waitUntil: 'networkidle' })
  await page.waitForSelector('.counts, .setup-flow')
  const reloaded = (await page.locator('.setup-flow').count()) === 1 ? 'setup' : 'sheet'
  check('pc-0070: a fresh import lands where its reload does', fresh === reloaded, `import ${fresh}, reload ${reloaded}`)
  check('pc-0070: and that is setup, where the "1" is confirmed', fresh === 'setup', fresh)
  await ctx.close()
}

async function main() {
  await withBrowser(async (browser) => {
    for (const run of [deletedStaysDeleted, renameEnterStaysHome, exportCarriesLastEdit, playWithoutSong, lyricsAndLanding, importLanding]) {
      try {
        await run(browser)
      } catch (e) {
        check(`${run.name} ran to the end`, false, String(e).split('\n')[0])
      }
    }
  })
  report()
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
