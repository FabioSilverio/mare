import type { ReadPosition } from '@/lib/types'

export type { ReadPosition }

const TIMEOUT_MS = 10_000

const LXM_GET = 'app.mare.sync.getPosition'
const LXM_PUT = 'app.mare.sync.putPosition'
const LXM_DELETE = 'app.mare.sync.deletePosition'

/** https://host[:port] -> did:web:host (a port's ':' is encoded as %3A). */
export function serviceDidFromUrl(baseUrl: string): string {
  const url = new URL(baseUrl)
  return `did:web:${url.host.replace(/:/g, '%3A')}`
}

export function createSyncServerBackend(
  baseUrl: string,
  getServiceToken: (aud: string, lxm: string) => Promise<string>
): {
  get(): Promise<ReadPosition | null>
  put(p: ReadPosition): Promise<ReadPosition | null>
  remove(): Promise<void>
  health(): Promise<boolean>
} {
  const base = baseUrl.replace(/\/+$/, '')
  const aud = serviceDidFromUrl(base)

  async function request(path: string, init: RequestInit, timeoutMessage: string): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
    try {
      return await fetch(`${base}${path}`, { ...init, signal: controller.signal })
    } catch (e) {
      if (controller.signal.aborted) throw new Error(timeoutMessage)
      throw new Error('Não foi possível conectar ao servidor de sincronização.')
    } finally {
      clearTimeout(timer)
    }
  }

  async function authed(method: 'GET' | 'PUT' | 'DELETE', lxm: string, body?: unknown): Promise<unknown> {
    let token: string
    try {
      token = await getServiceToken(aud, lxm)
    } catch {
      throw new Error('Não foi possível obter autorização do seu PDS para sincronizar.')
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await request(
      '/api/position',
      { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
      'O servidor de sincronização demorou demais para responder.'
    )
    if (!res.ok) {
      let detail = ''
      try {
        detail = ((await res.json()) as { message?: string }).message ?? ''
      } catch {
        /* non-JSON error body */
      }
      if (res.status === 401) throw new Error(`Autenticação recusada pelo servidor de sincronização${detail ? `: ${detail}` : '.'}`)
      if (res.status === 400) throw new Error(`Posição de leitura inválida${detail ? `: ${detail}` : '.'}`)
      throw new Error(`Erro do servidor de sincronização (${res.status})${detail ? `: ${detail}` : '.'}`)
    }
    try {
      return await res.json()
    } catch {
      throw new Error('Resposta inválida do servidor de sincronização.')
    }
  }

  return {
    async get() {
      const data = (await authed('GET', LXM_GET)) as { position?: ReadPosition | null }
      return data.position ?? null
    },
    async put(p) {
      const data = (await authed('PUT', LXM_PUT, { position: p })) as { position?: ReadPosition | null }
      return data.position ?? null
    },
    async remove() {
      await authed('DELETE', LXM_DELETE)
    },
    async health() {
      try {
        const res = await request('/api/health', { method: 'GET' }, 'Tempo esgotado ao verificar o servidor.')
        if (!res.ok) return false
        const data = (await res.json()) as { ok?: boolean }
        return data.ok === true
      } catch {
        return false
      }
    }
  }
}
