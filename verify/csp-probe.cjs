/* Exercises a candidate Content-Security-Policy WITHOUT shipping it: the policy is injected as
   a response header on the document, and every `securitypolicyviolation` the page raises is
   collected. index.html still carries no policy; the candidate lives here until the one check
   this probe cannot make has been made by hand.

   What it covers: the app boot (scripts, styles, the bundled Phosphor font, data: icons), song
   playback from a blob: object URL, a live lyrics search against lrclib.net, and a signed-in
   Firestore and Storage round trip against the emulator.

   What it does NOT cover, and must not be read as covering: the real Google sign-in. The
   emulator's `window.__testSignIn` never loads https://apis.google.com/js/api.js or the
   authDomain's /__/auth/iframe, which are exactly the two entries (script-src and frame-src)
   most likely to break sign-in silently. The Firestore and Storage traffic also goes to the
   emulator's localhost ports, not the production googleapis hosts, so the production
   connect-src hosts are enumerated (todo 02 has the receipts) but not exercised here.

   The dev server adds three things a production build does not have: Vite's inline
   react-refresh preamble (allowed by its exact sha256 hash, never 'unsafe-inline'), the HMR
   websocket, and the emulator ports. DEV_ONLY below is everything added for that, and it is
   kept apart from CANDIDATE so the candidate can be copied into a meta tag unchanged.

   Needs the dev server and the Firebase emulator suite, same as collab-probe.cjs:
     firebase emulators:start --only auth,firestore,storage
     npm run dev -- --port 42210

   node verify/csp-probe.cjs [port]
*/
const crypto = require('crypto')
const { withBrowser, desktopContext, seedProject, silentWav, createChecklist } = require('./harness.cjs')

const PORT = process.argv[2] || 42210
const URL = `http://localhost:${PORT}/?emulator=1`
const FIRESTORE = 'http://127.0.0.1:8080/v1/projects/generic-sirbepy-project/databases/(default)/documents'
const SIGN_IN_ARG = process.env.COUNTOFF_PROBE_SIGN_IN || 'changeme'
const RUN_ID = crypto.randomUUID().replace(/-/g, '').slice(0, 10)
const OWNER = { email: `csp-${RUN_ID}@countoff.test`, pass: SIGN_IN_ARG }

const CANDIDATE = {
  'default-src': ["'self'"],
  'script-src': ["'self'", 'https://apis.google.com'],
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:', 'blob:'],
  'font-src': ["'self'"],
  'media-src': ["'self'", 'blob:'],
  'connect-src': [
    "'self'",
    'https://lrclib.net',
    'https://firestore.googleapis.com',
    'https://identitytoolkit.googleapis.com',
    'https://securetoken.googleapis.com',
    'https://firebasestorage.googleapis.com',
    'https://storage.googleapis.com',
    'https://generic-sirbepy-project.firebaseapp.com',
  ],
  'frame-src': ['https://generic-sirbepy-project.firebaseapp.com'],
  'worker-src': ["'self'"],
  'manifest-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
}

const DEV_ONLY = {
  // src/lib/firebase.ts points the SDK at the emulators by `localhost`, not 127.0.0.1.
  'connect-src': [`ws://localhost:${PORT}`, 'http://localhost:9099', 'http://localhost:8080', 'http://localhost:9199'],
}

/** The candidate plus the dev server's own needs, with every inline script in the served page
 *  allowed by hash only. */
function devPolicy(html) {
  const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
    (m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`,
  )
  const extra = { ...DEV_ONLY, 'script-src': hashes }
  return Object.entries(CANDIDATE)
    .map(([directive, sources]) => [directive, ...sources, ...(extra[directive] ?? [])].join(' '))
    .join('; ')
}

const PROJECT = {
  id: `csp-probe-${RUN_ID}`,
  name: 'CSP probe',
  audioName: 'probe.wav',
  duration: 12,
  segments: [{ id: 's1', name: 'Song 1', start: 0, bpm: 120, anchor: 0, transitionIn: 0, countsPerRow: 8, lyrics: [], fit: { offset: 0, scale: 1 } }],
  blocks: [{ id: 'b1', segmentId: 's1', moveId: 'step-touch', startBeat: 0, beats: 2 }],
  moves: [{ id: 'step-touch', name: 'Step touch', beats: 2, energy: 1 }],
  markers: [],
  people: [],
  movements: [],
  takes: [],
  clips: [],
  updatedAt: Date.now(),
}

async function admin(docPath) {
  const res = await fetch(`${FIRESTORE}/${docPath}`, { headers: { Authorization: 'Bearer owner' } })
  return res.ok ? ((await res.json()).fields ?? null) : null
}

async function dropProject() {
  const drop = (relative) => fetch(`${FIRESTORE}/${relative}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } })
  for (const child of ['content', 'members']) {
    const res = await fetch(`${FIRESTORE}/projects/${PROJECT.id}/${child}?pageSize=50`, { headers: { Authorization: 'Bearer owner' } })
    for (const d of res.ok ? ((await res.json()).documents ?? []) : []) await drop(d.name.split('/documents/')[1])
  }
  await drop(`projects/${PROJECT.id}`)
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

const violations = (page) => page.evaluate(() => window.__cspViolations.splice(0))
const describe = (list) => list.map((v) => `${v.directive} blocked ${v.blocked}`).join(' | ')

async function run(browser) {
  const { check, report } = createChecklist()
  const context = await browser.newContext(desktopContext())
  let applied = null
  // Scoped to the app's own origin: routing the emulator's cross-origin calls too made every
  // auth request fail with auth/network-request-failed and no violation at all.
  await context.route(`http://localhost:${PORT}/**`, async (route) => {
    if (route.request().resourceType() !== 'document') return route.continue()
    const response = await route.fetch()
    const body = await response.text()
    applied = devPolicy(body)
    await route.fulfill({ response, body, headers: { ...response.headers(), 'content-security-policy': applied } })
  })
  await context.addInitScript(() => {
    window.__cspViolations = []
    document.addEventListener('securitypolicyviolation', (e) =>
      window.__cspViolations.push({ directive: e.effectiveDirective, blocked: e.blockedURI || '(inline)' }),
    )
  })
  const page = await context.newPage()
  page.on('pageerror', (e) => console.log('  [pageerror]', e.message))

  try {
    await seedProject(page, URL, { project: PROJECT, audioBytes: silentWav(12) })
    await page.waitForSelector('.counts, .setup-flow, .setup', { timeout: 25000 })
    check('the policy really was served on the document', !!applied && applied.includes("script-src 'self'"), applied && applied.slice(0, 60))
    await page.waitForTimeout(1500)
    const booted = await violations(page)
    check('the app boots with no violation', booted.length === 0, describe(booted))

    const enforced = await page.evaluate(async () => {
      const before = window.__cspViolations.length
      const s = document.createElement('script')
      s.textContent = 'window.__inlineRan = true'
      document.head.appendChild(s)
      await new Promise((r) => setTimeout(r, 200))
      return { ran: !!window.__inlineRan, reported: window.__cspViolations.length > before }
    })
    // Control: without this a policy the browser silently ignored would make every check
    // below pass for the wrong reason.
    check('an injected inline script is refused, so the policy is enforced', !enforced.ran && enforced.reported, JSON.stringify(enforced))
    await violations(page)

    const played = await page.evaluate(async () => {
      const { audio } = await import('/src/lib/audio.ts')
      audio.toggle()
      await new Promise((r) => setTimeout(r, 1500))
      const el = document.querySelector('audio')
      audio.toggle()
      return el ? { src: el.src.slice(0, 5), time: el.currentTime } : null
    })
    const playViolations = await violations(page)
    check(
      'the song plays from its blob: url with no violation',
      !!played && played.src === 'blob:' && played.time > 0 && playViolations.length === 0,
      `${JSON.stringify(played)} ${describe(playViolations)}`,
    )

    const lyrics = await page.evaluate(async () => {
      const { searchLyrics } = await import('/src/lib/lrc.ts')
      try {
        return { count: (await searchLyrics('bohemian rhapsody')).length }
      } catch (e) {
        return { error: String(e) }
      }
    })
    const lyricViolations = await violations(page)
    check(
      'a live lyrics search reaches lrclib.net with no violation',
      lyricViolations.length === 0 && !lyrics.error,
      `${JSON.stringify(lyrics)} ${describe(lyricViolations)}`,
    )

    await page.evaluate((w) => window.__testSignIn(w.email, w.pass), OWNER)
    await waitFor('the content document', () => admin(`projects/${PROJECT.id}/content/project`))
    const withSong = await waitFor('the song upload', async () => {
      const meta = await admin(`projects/${PROJECT.id}`)
      return meta?.audioUrl ? meta : null
    })
    const syncViolations = await violations(page)
    check(
      'a signed-in push and the song upload to Storage raise no violation',
      !!withSong && syncViolations.length === 0,
      describe(syncViolations),
    )
  } catch (e) {
    // A blocked request usually surfaces as an SDK network error, so name what was blocked.
    const pending = await violations(page).catch(() => [])
    check('the probe ran to the end', false, `${e.message.split('\n')[0]} ${describe(pending)}`)
  } finally {
    await context.close()
    await dropProject().catch(() => {})
  }
  return report()
}

// A document fulfilled through page.route has no server address, so Chromium files it under
// the public address space and refuses its requests to the loopback emulators and to Vite's
// own websocket. Turning that check off restores what the real localhost page already gets.
withBrowser((browser) => run(browser), { args: ['--disable-features=LocalNetworkAccessChecks'] }).catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})
