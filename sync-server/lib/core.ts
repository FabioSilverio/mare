// Pure request handling core: no Vercel/Node types, storage and token verification are injected.

export interface ReadPosition {
  postKey: string
  sortAt: string
  mastodonId?: string
  updatedAt: string
  device?: string
}

export interface Storage {
  get(did: string): Promise<ReadPosition | null>
  set(did: string, position: ReadPosition): Promise<void>
  del(did: string): Promise<void>
}

/** Verifies a service-auth JWT for the given audience + lexicon method and returns the issuer DID. */
export type Verifier = (jwt: string, serviceDid: string, lxm: string) => Promise<string>

export interface RequestLike {
  method: string
  headers: Record<string, string | string[] | undefined>
  body?: unknown
}

export interface ResponseLike {
  status: number
  headers: Record<string, string>
  body?: unknown
}

export interface Deps {
  storage: Storage
  verify: Verifier
  serviceDid: string
}

export const LXM = {
  GET: 'app.mare.sync.getPosition',
  PUT: 'app.mare.sync.putPosition',
  DELETE: 'app.mare.sync.deletePosition'
} as const

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, content-type',
  'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
  'Access-Control-Max-Age': '86400'
}

const json = (status: number, body: unknown, extra: Record<string, string> = {}): ResponseLike => ({
  status,
  headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  body
})

const err = (status: number, error: string, message: string) => json(status, { error, message })

function header(req: RequestLike, name: string): string | undefined {
  const v = req.headers[name] ?? req.headers[name.toLowerCase()]
  return Array.isArray(v) ? v[0] : v
}

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/

function isIso(v: unknown): v is string {
  return typeof v === 'string' && v.length <= 64 && ISO_RE.test(v) && !Number.isNaN(Date.parse(v))
}

/** Validates and sanitizes (drops unknown fields). Returns a string error message on failure. */
export function parsePosition(input: unknown): ReadPosition | string {
  if (!input || typeof input !== 'object') return 'position must be an object'
  const p = input as Record<string, unknown>
  if (typeof p.postKey !== 'string' || p.postKey.length === 0 || p.postKey.length > 300) {
    return 'postKey must be a string of 1-300 chars'
  }
  if (!isIso(p.sortAt)) return 'sortAt must be an ISO date string'
  if (!isIso(p.updatedAt)) return 'updatedAt must be an ISO date string'
  // Never trust a client clock from the future: one fast clock would win last-writer-wins forever.
  const updatedAt = new Date(Math.min(Date.parse(p.updatedAt), Date.now())).toISOString()
  const out: ReadPosition = { postKey: p.postKey, sortAt: p.sortAt, updatedAt }
  if (p.mastodonId !== undefined) {
    if (typeof p.mastodonId !== 'string' || p.mastodonId.length > 64) return 'mastodonId must be a string up to 64 chars'
    out.mastodonId = p.mastodonId
  }
  if (p.device !== undefined) {
    if (typeof p.device !== 'string' || p.device.length > 64) return 'device must be a string up to 64 chars'
    out.device = p.device
  }
  return out
}

export function isNewer(candidate: ReadPosition, stored: ReadPosition | null): boolean {
  if (!stored) return true
  return Date.parse(candidate.updatedAt) > Date.parse(stored.updatedAt)
}

export async function handle(req: RequestLike, deps: Deps): Promise<ResponseLike> {
  const method = req.method.toUpperCase()
  if (method === 'OPTIONS') return { status: 204, headers: { ...CORS_HEADERS } }
  if (method !== 'GET' && method !== 'PUT' && method !== 'DELETE') {
    return err(405, 'MethodNotAllowed', 'Use GET, PUT or DELETE')
  }
  const lxm = LXM[method]

  const auth = header(req, 'authorization')
  const match = auth && /^Bearer\s+(\S+)$/i.exec(auth)
  if (!match) return err(401, 'AuthenticationRequired', 'Missing bearer token')

  let did: string
  try {
    did = await deps.verify(match[1], deps.serviceDid, lxm)
  } catch (e) {
    const name = (e as { error?: string })?.error
    const message = e instanceof Error ? e.message : 'Invalid token'
    return err(401, typeof name === 'string' && name ? name : 'AuthenticationRequired', message)
  }

  if (method === 'GET') {
    return json(200, { position: await deps.storage.get(did) })
  }

  if (method === 'DELETE') {
    await deps.storage.del(did)
    return json(200, { ok: true })
  }

  // PUT
  let body = req.body
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    } catch {
      return err(400, 'InvalidRequest', 'Body is not valid JSON')
    }
  }
  const parsed = parsePosition((body as { position?: unknown } | null | undefined)?.position)
  if (typeof parsed === 'string') return err(400, 'InvalidRequest', parsed)

  const current = await deps.storage.get(did)
  if (isNewer(parsed, current)) {
    await deps.storage.set(did, parsed)
    return json(200, { position: parsed })
  }
  return json(200, { position: current })
}

/** did:web identifier for a host (a port's ':' is encoded as %3A per the did:web spec). */
export function didWebFromHost(host: string): string {
  return `did:web:${host.replace(/:/g, '%3A')}`
}

export function didDocument(host: string) {
  const did = didWebFromHost(host)
  const scheme = /^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? 'http' : 'https'
  return {
    '@context': ['https://www.w3.org/ns/did/v1'],
    id: did,
    service: [{ id: '#mare_sync', type: 'MareSync', serviceEndpoint: `${scheme}://${host}` }]
  }
}
