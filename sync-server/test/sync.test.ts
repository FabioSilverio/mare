import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Secp256k1Keypair } from '@atproto/crypto'
import { createServiceJwt } from '@atproto/xrpc-server'
import { handle, LXM, didDocument, didWebFromHost, type Deps, type Verifier, type ReadPosition } from '../lib/core.js'
import { createMemoryStorage } from '../lib/storage.js'
import { createVerifier } from '../lib/auth.js'

const SERVICE_DID = 'did:web:sync.example.com'
const ALICE = 'did:plc:alice1234567890abcdefgh'

// Fake verifier: token "<did>|<lxm>" is valid only when the lxm matches the requested one.
const fakeVerify: Verifier = async (jwt, _aud, lxm) => {
  const [did, tokenLxm] = jwt.split('|')
  if (tokenLxm !== lxm) throw Object.assign(new Error(`bad lxm, must be ${lxm}`), { error: 'BadJwtLexiconMethod' })
  return did
}

const mkDeps = (verify: Verifier = fakeVerify): Deps => ({ storage: createMemoryStorage(), verify, serviceDid: SERVICE_DID })
const auth = (lxm: string, did = ALICE) => ({ authorization: `Bearer ${did}|${lxm}` })
const pos = (updatedAt: string, extra: Partial<ReadPosition> = {}): ReadPosition => ({
  postKey: 'at://did:plc:x/app.bsky.feed.post/abc',
  sortAt: '2026-01-01T00:00:00.000Z',
  updatedAt,
  ...extra
})

test('missing auth → 401', async () => {
  const r = await handle({ method: 'GET', headers: {} }, mkDeps())
  assert.equal(r.status, 401)
  assert.equal((r.body as any).error, 'AuthenticationRequired')
})

test('bad lxm → 401', async () => {
  const r = await handle({ method: 'GET', headers: auth(LXM.PUT) }, mkDeps())
  assert.equal(r.status, 401)
  assert.equal((r.body as any).error, 'BadJwtLexiconMethod')
})

test('OPTIONS preflight → 204 with CORS headers, no auth needed', async () => {
  const r = await handle({ method: 'OPTIONS', headers: {} }, mkDeps())
  assert.equal(r.status, 204)
  assert.equal(r.headers['Access-Control-Allow-Origin'], '*')
  assert.match(r.headers['Access-Control-Allow-Headers'], /authorization/)
})

test('PUT then GET roundtrip', async () => {
  const deps = mkDeps()
  const p = pos('2026-01-02T10:00:00.000Z', { mastodonId: '123', device: 'pc' })
  const put = await handle({ method: 'PUT', headers: auth(LXM.PUT), body: { position: p } }, deps)
  assert.equal(put.status, 200)
  assert.deepEqual((put.body as any).position, p)
  const get = await handle({ method: 'GET', headers: auth(LXM.GET) }, deps)
  assert.equal(get.status, 200)
  assert.deepEqual((get.body as any).position, p)
  // other users see nothing
  const other = await handle({ method: 'GET', headers: auth(LXM.GET, 'did:plc:bob') }, deps)
  assert.deepEqual(other.body, { position: null })
})

test('older updatedAt does not overwrite (last-writer-wins)', async () => {
  const deps = mkDeps()
  const newer = pos('2026-01-02T10:00:00.000Z', { postKey: 'new' })
  const older = pos('2026-01-01T10:00:00.000Z', { postKey: 'old' })
  await handle({ method: 'PUT', headers: auth(LXM.PUT), body: { position: newer } }, deps)
  const r = await handle({ method: 'PUT', headers: auth(LXM.PUT), body: { position: older } }, deps)
  assert.equal(r.status, 200)
  assert.equal((r.body as any).position.postKey, 'new')
  const get = await handle({ method: 'GET', headers: auth(LXM.GET) }, deps)
  assert.equal((get.body as any).position.postKey, 'new')
})

test('invalid body → 400', async () => {
  const deps = mkDeps()
  const bad: unknown[] = [
    undefined,
    {},
    { position: null },
    { position: { ...pos('2026-01-01T00:00:00Z'), postKey: 'x'.repeat(301) } },
    { position: { ...pos('2026-01-01T00:00:00Z'), postKey: 5 } },
    { position: { ...pos('2026-01-01T00:00:00Z'), updatedAt: 'not a date' } },
    { position: { ...pos('2026-01-01T00:00:00Z'), sortAt: 42 } },
    { position: { ...pos('2026-01-01T00:00:00Z'), mastodonId: 'x'.repeat(65) } },
    { position: { ...pos('2026-01-01T00:00:00Z'), device: 'd'.repeat(65) } }
  ]
  for (const body of bad) {
    const r = await handle({ method: 'PUT', headers: auth(LXM.PUT), body }, deps)
    assert.equal(r.status, 400, JSON.stringify(body))
    assert.equal((r.body as any).error, 'InvalidRequest')
  }
  const r = await handle({ method: 'PUT', headers: auth(LXM.PUT), body: '{oops' }, deps)
  assert.equal(r.status, 400)
})

test('DELETE removes the user data', async () => {
  const deps = mkDeps()
  await handle({ method: 'PUT', headers: auth(LXM.PUT), body: { position: pos('2026-01-02T10:00:00.000Z') } }, deps)
  const del = await handle({ method: 'DELETE', headers: auth(LXM.DELETE) }, deps)
  assert.equal(del.status, 200)
  const get = await handle({ method: 'GET', headers: auth(LXM.GET) }, deps)
  assert.deepEqual(get.body, { position: null })
})

test('did document and did:web host encoding', () => {
  assert.equal(didWebFromHost('localhost:3000'), 'did:web:localhost%3A3000')
  const doc = didDocument('sync.example.com')
  assert.equal(doc.id, SERVICE_DID)
  assert.deepEqual(doc.service[0], { id: '#mare_sync', type: 'MareSync', serviceEndpoint: 'https://sync.example.com' })
})

test('real signed service JWT verifies end to end (verifyJwt + injected signing key)', async () => {
  const keypair = await Secp256k1Keypair.create()
  const getSigningKey = async (iss: string) => {
    assert.equal(iss, ALICE)
    return keypair.did()
  }
  const deps = mkDeps(createVerifier(getSigningKey))
  const exp = Math.floor(Date.now() / 1000) + 60
  const sign = (lxm: string, over: Partial<{ iss: string; aud: string; exp: number }> = {}) =>
    createServiceJwt({ iss: ALICE, aud: SERVICE_DID, lxm, exp, keypair, ...over })
  const bearer = async (lxm: string, over = {}) => ({ authorization: `Bearer ${await sign(lxm, over)}` })

  const p = pos('2026-02-01T00:00:00.000Z')
  const put = await handle({ method: 'PUT', headers: await bearer(LXM.PUT), body: { position: p } }, deps)
  assert.equal(put.status, 200, JSON.stringify(put.body))
  const get = await handle({ method: 'GET', headers: await bearer(LXM.GET) }, deps)
  assert.equal(get.status, 200, JSON.stringify(get.body))
  assert.deepEqual((get.body as any).position, p)

  // wrong lxm, wrong audience, expired, tampered signature, issuer with fragment, foreign key
  const wrongLxm = await handle({ method: 'GET', headers: await bearer(LXM.PUT) }, deps)
  assert.equal(wrongLxm.status, 401)
  const wrongAud = await handle({ method: 'GET', headers: await bearer(LXM.GET, { aud: 'did:web:evil.example' }) }, deps)
  assert.equal(wrongAud.status, 401)
  const expired = await handle({ method: 'GET', headers: await bearer(LXM.GET, { exp: Math.floor(Date.now() / 1000) - 10 }) }, deps)
  assert.equal(expired.status, 401)
  const tampered = (await sign(LXM.GET)).replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'))
  const bad = await handle({ method: 'GET', headers: { authorization: `Bearer ${tampered}` } }, deps)
  assert.equal(bad.status, 401)
  const frag = await handle({ method: 'GET', headers: await bearer(LXM.GET, { iss: `${ALICE}#atproto_labeler` }) }, deps)
  assert.equal(frag.status, 401)
  const otherKey = await Secp256k1Keypair.create()
  const foreign = await createServiceJwt({ iss: ALICE, aud: SERVICE_DID, lxm: LXM.GET, exp, keypair: otherKey })
  const forged = await handle({ method: 'GET', headers: { authorization: `Bearer ${foreign}` } }, deps)
  assert.equal(forged.status, 401)
})
