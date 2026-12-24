/* Regression probe for three of the four "high" defects from the 2026-12-24 QA pass
 * (the fourth, undo steps, is a store unit: undo-steps-unit.mjs).
 *   1. The setup wizard had no play button and no way back to the library.
 *   2. A backup restored from file came back with no song, silently, on Home.
 *   3. A non-audio file froze the import on "Decoding..." forever.
 * Also covers the medium defect that Escape did not close modals.
 * Run: node verify/qa-high-probe.cjs [port]
 */
const { withBrowser, desktopContext, phoneContext, seedProject, silentWav, createChecklist } = require('./harness.cjs')
const { PROJECT } = require('./fixtures.cjs')

const PORT = process.argv[2] || '42210'
const URL = `http://localhost:${PORT}`
const { check, report } = createChecklist()

const emptyProject = () => ({ ...PROJECT, id: 'qa-empty', name: 'Empty song', blocks: [] })

async function setupTransport(browser, label, context) {
  const ctx = await browser.newContext(context)
  const page = await ctx.newPage()
  await seedProject(page, URL, { project: emptyProject(), audioBytes: silentWav(30) })
  await page.waitForSelector('.setup-flow', { timeout: 10000 })
  const play = page.locator('.setup-flow button[title^="Play"]')
  check(`${label}: the setup wizard has a play button`, (await play.count()) === 1, await play.count())
  if ((await play.count()) === 1) {
    await play.click()
    await page.waitForTimeout(400)
    const paused = await page.evaluate(() => document.querySelector('audio')?.paused)
    check(`${label}: pressing it starts the song`, paused === false, `paused=${paused}`)
    await page.locator('.setup-flow button[title^="Pause"]').click()
  }
  const home = page.locator('.setup-flow button[title="Back to my choreographies"]')
  check(`${label}: the setup wizard has a way back to the library`, (await home.count()) === 1)
  if ((await home.count()) === 1) {
    await home.click()
    await page.waitForSelector('.home-card.new', { timeout: 5000 }).catch(() => {})
    check(`${label}: it lands on the library`, (await page.locator('.home-card.new').count()) === 1)
  }
  await ctx.close()
}

async function badFile(browser) {
  const ctx = await browser.newContext(desktopContext())
  const page = await ctx.newPage()
  await page.goto(URL, { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => {
    indexedDB.deleteDatabase('countoff')
    localStorage.clear()
  })
  await page.goto(URL, { waitUntil: 'networkidle' })
  await page.click('.home-card.new')
  await page.waitForSelector('.drop', { timeout: 10000 })
  await page.setInputFiles('.drop input[type=file]', {
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('this is not audio'),
  })
  await page.waitForTimeout(1500)
  const button = page.locator('.drop button.primary')
  check('a non-audio file leaves the picker usable', await button.isEnabled(), await button.textContent())
  check('and says it is not an audio file', (await page.locator('.drop [role=alert]').count()) === 1)
  // The picker must really work again, not just look enabled.
  await page.setInputFiles('.drop input[type=file]', { name: 'ok.wav', mimeType: 'audio/wav', buffer: silentWav(3) })
  await page.waitForSelector('.drop', { state: 'detached', timeout: 10000 }).catch(() => {})
  check('a real audio file imports afterwards', (await page.locator('.drop').count()) === 0)
  await ctx.close()
}

async function restore(browser) {
  const ctx = await browser.newContext({ ...desktopContext(), acceptDownloads: true })
  const page = await ctx.newPage()
  page.on('dialog', (d) => d.accept())
  await seedProject(page, URL, { project: PROJECT, audioBytes: silentWav(3) })
  await page.click('button[title*="Backups"]')
  await page.waitForSelector('.modal-back')
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByText('Export backup').click()])
  const file = await download.path()

  let reloaded = false
  page.on('framenavigated', (f) => f === page.mainFrame() && (reloaded = true))
  // An edit still inside the 400ms save debounce when the restore lands must not be lost.
  await page.fill('.project-name', 'EDITED JUST BEFORE RESTORE')
  await page.setInputFiles('.modal input[accept="application/json"]', file)
  await page.waitForTimeout(1500)
  const leftBehind = await page.evaluate(
    (id) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('countoff')
        open.onsuccess = () => {
          const r = open.result.transaction('project', 'readonly').objectStore('project').get(id)
          r.onsuccess = () => resolve(r.result?.name)
          r.onerror = () => reject(r.error)
        }
      }),
    PROJECT.id,
  )
  check('the edit made just before restoring was saved to the project it belonged to', leftBehind === 'EDITED JUST BEFORE RESTORE', leftBehind)

  check('the restore did not bounce through a reload to Home', !reloaded)
  check('Home is not what is on screen', (await page.locator('.home-card.new').count()) === 0)
  const hasSrc = await page.evaluate(() => !!document.querySelector('audio')?.getAttribute('src'))
  check('no song is attached yet (backups leave it out)', !hasSrc)
  const prompt = page.locator('.modal [role=status]')
  check('the app says the song is missing and asks for it', (await prompt.count()) === 1)

  // Before the fix the modal is gone by now (the page reloaded), so there is nothing to pick with.
  const picked = await page
    .setInputFiles('.modal input[accept="audio/*"]', { name: 'probe.wav', mimeType: 'audio/wav', buffer: silentWav(3) }, { timeout: 3000 })
    .then(() => true, () => false)
  await page.waitForTimeout(1200)
  const attached = await page.evaluate(() => !!document.querySelector('audio')?.getAttribute('src'))
  check('picking the song attaches it to the restored project', picked && attached)
  await ctx.close()
}

async function escapeCloses(browser) {
  const ctx = await browser.newContext(desktopContext())
  const page = await ctx.newPage()
  await seedProject(page, URL, { project: PROJECT, audioBytes: silentWav(3) })
  await page.click('button[title*="Backups"]')
  await page.waitForSelector('.modal-back')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  check('Escape closes an open modal (medium defect)', (await page.locator('.modal-back').count()) === 0)
  await ctx.close()
}

async function main() {
  await withBrowser(async (browser) => {
    await setupTransport(browser, 'desktop', desktopContext())
    await setupTransport(browser, 'phone', phoneContext())
    await badFile(browser)
    await restore(browser)
    await escapeCloses(browser)
  })
  report()
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
