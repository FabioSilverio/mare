/** Tiny fetch wrapper for the Mastodon REST API with Portuguese error messages. */

export class MastodonError extends Error {
  readonly status: number

  constructor(message: string, status = 0) {
    super(message)
    this.name = 'MastodonError'
    this.status = status
  }
}

export type QueryValue = string | number | boolean | undefined | null | string[]
export type Query = Record<string, QueryValue>

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  query?: Query
  json?: unknown
  form?: FormData
  idempotencyKey?: string
  timeoutMs?: number
}

export interface ApiResponse<T> {
  data: T
  status: number
  headers: Headers
}

function appendQuery(url: URL, query?: Query): void {
  if (!query) return
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null) continue
    if (Array.isArray(value)) {
      for (const v of value) url.searchParams.append(key, v)
    } else {
      url.searchParams.set(key, String(value))
    }
  }
}

function errorFromBody(body: unknown): string | undefined {
  if (body && typeof body === 'object') {
    const rec = body as Record<string, unknown>
    if (typeof rec.error_description === 'string' && rec.error_description) return rec.error_description
    if (typeof rec.error === 'string' && rec.error) return rec.error
  }
  return undefined
}

function rateLimitMessage(headers: Headers): string {
  const reset = headers.get('x-ratelimit-reset')
  if (reset) {
    const secs = Math.ceil((new Date(reset).getTime() - Date.now()) / 1000)
    if (Number.isFinite(secs) && secs > 0) {
      return secs > 90
        ? `Limite de requisições da instância atingido. Tente novamente em ${Math.ceil(secs / 60)} min.`
        : `Limite de requisições da instância atingido. Tente novamente em ${secs} s.`
    }
  }
  return 'Limite de requisições da instância atingido. Tente novamente em instantes.'
}

export async function apiRequest<T>(
  origin: string,
  token: string | undefined,
  path: string,
  opts: RequestOptions = {}
): Promise<ApiResponse<T>> {
  const url = new URL(path, origin)
  appendQuery(url, opts.query)

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (token) headers.Authorization = `Bearer ${token}`
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey

  let body: BodyInit | undefined
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.json)
  } else if (opts.form) {
    body = opts.form
  }

  let res: Response
  try {
    res = await fetch(url, {
      method: opts.method ?? 'GET',
      headers,
      body,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000)
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'TimeoutError') {
      throw new MastodonError('A instância demorou demais para responder.')
    }
    throw new MastodonError('Sem conexão com a instância. Verifique sua internet.')
  }

  const raw = await res.text()
  let parsed: unknown
  if (raw) {
    try {
      parsed = JSON.parse(raw)
    } catch {
      parsed = undefined
    }
  }

  if (!res.ok) {
    const detail = errorFromBody(parsed)
    switch (res.status) {
      case 401:
        throw new MastodonError(detail ?? 'Sessão expirada ou não autorizada. Entre novamente.', 401)
      case 403:
        throw new MastodonError(detail ?? 'Você não tem permissão para fazer isso.', 403)
      case 404:
        throw new MastodonError(detail ?? 'Não encontrado.', 404)
      case 410:
        throw new MastodonError(detail ?? 'Este conteúdo não está mais disponível.', 410)
      case 422:
        throw new MastodonError(detail ?? 'A instância recusou a requisição.', 422)
      case 429:
        throw new MastodonError(rateLimitMessage(res.headers), 429)
      default:
        if (res.status >= 500) {
          throw new MastodonError(`A instância está com problemas (erro ${res.status}). Tente novamente.`, res.status)
        }
        throw new MastodonError(detail ?? `Erro ${res.status} ao falar com a instância.`, res.status)
    }
  }

  return { data: parsed as T, status: res.status, headers: res.headers }
}

/** Cursor for the next (older) page: the `max_id` of the `rel="next"` Link entry. */
export function nextCursor(headers: Headers): string | undefined {
  const link = headers.get('link')
  if (!link) return undefined
  const m = /<([^>]+)>\s*;\s*rel="next"/.exec(link)
  if (!m) return undefined
  try {
    return new URL(m[1]).searchParams.get('max_id') ?? undefined
  } catch {
    return undefined
  }
}

/** Mastodon ids are numeric snowflakes: compare by length, then lexicographically. */
export function compareIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length
  return a < b ? -1 : a > b ? 1 : 0
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
