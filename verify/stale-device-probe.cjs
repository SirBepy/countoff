/* A device whose copy of a project is newer but poorer than the cloud's must not overwrite
   the cloud on sign-in. The 2026-09-30 shape: the cloud held 12 people, 67 movements,
   12 clips and 4 takes, a long-idle browser tab held none of them under a later updatedAt,
   and onSignedIn's push replaced the cloud copy with the empty one.

   Runs against the Firebase emulator, same setup as collab-probe.cjs:
     firebase emulators:start --only auth,firestore,storage
     npm run dev -- --port 42210

   node verify/stale-device-probe.cjs [port]
*/
const crypto = require('crypto')
const { withBrowser, desktopContext, seedProject, silentWav, createChecklist } = require('./harness.cjs')

const PORT = process.argv[2] || 42210
const URL = `http://localhost:${PORT}/?emulator=1`
const FIRESTORE = 'http://127.0.0.1:8080/v1/projects/generic-sirbepy-project/databases/(default)/documents'
const SIGN_IN_ARG = process.env.COUNTOFF_PROBE_SIGN_IN || 'changeme'
// Per-run namespace, for the reason collab-probe.cjs gives: the emulator is shared by every
// run against it, and reused ids let one run's leftovers corrupt the next one's assertions.
const RUN_ID = crypto.randomUUID().replace(/-/g, '').slice(0, 10)
const OWNER = { email: `stale-${RUN_ID}@countoff.test`, pass: SIGN_IN_ARG }

const T0 = Date.now() - 60_000
const segment = { id: 's1', name: 'Song 1', start: 0, bpm: 120, anchor: 0, transitionIn: 0, countsPerRow: 8, lyrics: [], fit: { offset: 0, scale: 1 } }
const person = (id, name, colour) => ({ id, name, initials: name.slice(0, 2).toUpperCase(), colour })

const RICH = {
  id: `stale-device-probe-${RUN_ID}`,
  name: 'Stale device probe',
  audioName: 'probe.wav',
  duration: 12,
  segments: [segment],
  blocks: [{ id: 'b1', segmentId: 's1', moveId: 'step-touch', startBeat: 0, beats: 2 }],
  moves: [{ id: 'step-touch', name: 'Step touch', beats: 2, energy: 1 }],
  markers: [],
  people: [person('ana', 'Ana', '#e66'), person('ben', 'Ben', '#6ae')],
  movements: [{ id: 'mv1', personId: 'ana', segmentId: 's1', beat: 4, travel: 2, to: { col: 2, row: 2 } }],
  takes: [],
  clips: [],
  updatedAt: T0,
}
// Touched later, so it wins on updatedAt, but it never had the cast.
const POOR = { ...RICH, people: [], movements: [], updatedAt: T0 + 30_000 }
// Touched later AND holds everything the cloud has plus one more dancer: an ordinary push.
const RICHER = { ...RICH, people: [...RICH.people, person('cid', 'Cid', '#6c6')], updatedAt: T0 + 45_000 }
// Older than every cloud copy, and poorer: the device that should simply take the cloud's.
const STALE = { ...RICH, people: [], movements: [], updatedAt: T0 - 10_000 }

const admin = async (docPath) => {
  const res = await fetch(`${FIRESTORE}/${docPath}`, { headers: { Authorization: 'Bearer owner' } })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`admin read ${docPath}: HTTP ${res.status}`)
  return (await res.json()).fields ?? null
}

/** Names of the people in the cloud copy, read straight off the Firestore REST shape. */
async function cloudPeople() {
  const doc = await admin(`projects/${RICH.id}/content/project`)
  const values = doc?.data?.mapValue?.fields?.people?.arrayValue?.values
  if (!doc) return null
  return (values ?? []).map((v) => v.mapValue.fields.name.stringValue).sort()
}

async function dropProject() {
  const drop = (relative) => fetch(`${FIRESTORE}/${relative}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } })
  for (const child of ['content', 'members']) {
    const res = await fetch(`${FIRESTORE}/projects/${RICH.id}/${child}?pageSize=50`, { headers: { Authorization: 'Bearer owner' } })
    const docs = res.ok ? ((await res.json()).documents ?? []) : []
    for (const d of docs) await drop(d.name.split('/documents/')[1])
  }
  await drop(`projects/${RICH.id}`)
}

async function waitFor(what, probe, timeout = 40000) {
  const until = Date.now() + timeout
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 500))
  }
}

async function device(browser, project, setup) {
  const context = await browser.newContext(desktopContext())
  if (setup) await setup(context)
  const page = await context.newPage()
  page.on('pageerror', (e) => console.log('  [pageerror]', e.message))
  await seedProject(page, URL, { project, audioBytes: silentWav(12) })
  await page.waitForSelector('.counts, .setup-flow, .setup', { timeout: 25000 })
  return page
}

/** Makes the first readContent of `pid` on this device throw, the way a dropped link would.
 *  Firestore's streaming transport cannot be failed per document from Playwright, so the
 *  failure goes in one level up: the dev server's own read module, served with one guard line
 *  prepended to readContent. Returns whether that module was actually rewritten, so a renamed
 *  function cannot turn the scenario into a silent pass. */
async function failContentReadOnce(context, pid) {
  const patched = { done: false }
  await context.addInitScript((id) => (window.__failContentRead = id), pid)
  await context.route('**/src/lib/collab/read.ts*', async (route) => {
    const res = await route.fetch()
    const body = (await res.text()).replace(/export async function readContent\((\w+)\)\s*\{/, (m, arg) => {
      patched.done = true
      return `${m} if (window.__failContentRead === ${arg}) { window.__failContentRead = null; throw new Error('probe: injected content read failure') }`
    })
    await route.fulfill({ response: res, body })
  })
  return patched
}

const signIn = (page) => page.evaluate((w) => window.__testSignIn(w.email, w.pass), OWNER)

/** An ordinary edit on the open project, through the store module the app itself loaded,
 *  so the debounced push path runs exactly as it would after a real gesture. */
const touch = (page) =>
  page.evaluate(async () => {
    const store = await import('/src/lib/store.ts')
    const project = store.getState().project
    store.set({ project: { ...project, name: `${project.name} (touched)`, updatedAt: Date.now() } })
  })

// The push debounce in syncEngine.ts is 8s; this outlasts it with room for the round trip.
const PAST_DEBOUNCE = 12_000

async function run(browser) {
  const { check, report } = createChecklist()
  try {
    const a = await device(browser, RICH)
    await signIn(a)
    const first = await waitFor('the rich copy in the cloud', async () => {
      const names = await cloudPeople()
      return names && names.length === 2 ? names : null
    })
    check('the first device puts its two dancers in the cloud', first.join(',') === 'Ana,Ben', first)
    // Closing a page mid-upload crashes the Storage emulator outright (ENOENT on the
    // abandoned blob), which takes auth down with it for every probe after this one.
    await waitFor('the song upload to finish', async () => (await admin(`projects/${RICH.id}`))?.audioUrl)
    await a.context().close()

    const b = await device(browser, POOR)
    const toast = b.waitForFunction(() => document.body.textContent.includes('missing work the cloud has'), null, { timeout: 30000 })
    await signIn(b)
    const warned = await toast.then(() => true).catch(() => false)
    check('signing in a newer but poorer device says it is holding back', warned)
    await b.waitForTimeout(PAST_DEBOUNCE)
    const afterSignIn = await cloudPeople()
    check('the cloud still has both dancers after that sign-in', afterSignIn.join(',') === 'Ana,Ben', afterSignIn)

    await touch(b)
    await b.waitForTimeout(PAST_DEBOUNCE)
    const afterEdit = await cloudPeople()
    check('an edit on that device afterwards does not push the poorer copy either', afterEdit.join(',') === 'Ana,Ben', afterEdit)
    await b.context().close()

    const c = await device(browser, RICHER)
    await signIn(c)
    const grown = await waitFor('the richer copy to land', async () => {
      const names = await cloudPeople()
      return names && names.length === 3 ? names : null
    }).catch(() => null)
    check('a newer copy that only adds work still pushes on sign-in', !!grown && grown.join(',') === 'Ana,Ben,Cid', grown)
    await c.context().close()

    let patched
    const d = await device(browser, STALE, async (context) => (patched = await failContentReadOnce(context, RICH.id)))
    check('the read module was rewritten to fail once', patched.done)
    const pullFailed = d.waitForFunction(() => document.body.textContent.includes('Sync pull failed'), null, { timeout: 30000 })
    await signIn(d)
    check('the sign-in pull of the older copy fails', await pullFailed.then(() => true).catch(() => false))
    await touch(d)
    await d.waitForTimeout(PAST_DEBOUNCE)
    const afterStaleEdit = await cloudPeople()
    check(
      'an edit on an older device copy whose pull failed does not push it over the cloud',
      afterStaleEdit?.join(',') === 'Ana,Ben,Cid',
      afterStaleEdit,
    )
    await d.context().close()
  } catch (e) {
    check('the probe ran to the end', false, e.message)
  } finally {
    await dropProject().catch(() => {})
  }
  return report()
}

withBrowser((browser) => run(browser)).catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
