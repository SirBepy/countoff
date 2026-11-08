/* The shares/{token}/comments create rule against the REAL firestore.rules in the Firebase
 * emulator, over plain REST with no Authorization header (an anonymous caller, which is
 * exactly what a stranger holding the public web API key is).
 *
 * Why it exists: comments are open to anyone by design, so the only thing standing between
 * a stranger and unlimited junk writes (billed per write) is that the parent share must
 * exist. Without that check any made-up token accepts comments.
 *
 * Needs `firebase emulators:start --only auth,firestore,storage` running. The Firestore
 * port is the one argument (defaults to 8080, firebase.json's own).
 */
const PORT = process.argv[2] || '8080'
const BASE = `http://localhost:${PORT}/v1/projects/generic-sirbepy-project/databases/(default)/documents`

const results = []
const check = (name, ok, detail) => {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` :: ${detail}`}`)
}

const comment = (extra = {}) => ({
  fields: {
    name: { stringValue: 'dancer' },
    text: { stringValue: 'nice' },
    at: { integerValue: '1' },
    ...extra,
  },
})

const post = async (token, id, body) => {
  const r = await fetch(`${BASE}/shares/${token}/comments?documentId=${id}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  return r.status
}

;(async () => {
  const stamp = Date.now()
  const real = `rule-probe-real-${stamp}`
  const ghost = `rule-probe-ghost-${stamp}`

  // "Bearer owner" is the emulator's admin bypass, used only to seed the parent share.
  const seed = await fetch(`${BASE}/shares/${real}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ fields: { ownerUid: { stringValue: 'someone' } } }),
  })
  check('seeding the parent share worked', seed.status === 200, `status ${seed.status}`)

  const onReal = await post(real, 'c1', comment())
  check('an anonymous comment on an existing share is accepted', onReal === 200, `status ${onReal}`)

  const onGhost = await post(ghost, 'c1', comment())
  check('an anonymous comment under a share that does not exist is refused', onGhost === 403, `status ${onGhost}`)

  const extra = await post(real, 'c2', comment({ admin: { booleanValue: true } }))
  check('a comment carrying an extra field is still refused', extra === 403, `status ${extra}`)

  process.exit(results.every(Boolean) ? 0 : 1)
})().catch((e) => {
  console.error(e)
  process.exit(1)
})
