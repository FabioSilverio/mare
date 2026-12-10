/** Mastodon OAuth login (authorization-code flow through the main-process modal window). */
import type { MastoAccount, MastoApp, MastoToken } from './api-types'
import { apiRequest, MastodonError } from './http'

export interface MastodonSession {
  /** Instance origin, e.g. `https://mastodon.social`. */
  instance: string
  accessToken: string
  clientId: string
  clientSecret: string
  accountId: string
}

const REDIRECT_URI = 'mare-app://oauth'
const SCOPES = 'read write follow push'
const CLIENT_NAME = 'Maré'

/** Accepts `mastodon.social`, `https://mastodon.social/anything`, `@user@mastodon.social`, `user@mastodon.social`. */
export function normalizeInstance(input: string): string {
  let value = input.trim()
  if (!value) throw new Error('Informe o endereço da instância.')

  if (!/^https?:\/\//i.test(value)) {
    // Handle form: take what follows the last "@".
    const at = value.lastIndexOf('@')
    if (at >= 0) value = value.slice(at + 1)
    value = `https://${value}`
  }

  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('Endereço de instância inválido.')
  }
  const host = url.hostname
  if (!host || (!host.includes('.') && host !== 'localhost')) {
    throw new Error('Endereço de instância inválido.')
  }
  return url.origin
}

async function step<T>(failure: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof MastodonError) throw new Error(`${failure} ${e.message}`)
    throw e
  }
}

export async function startMastodonLogin(instanceInput: string): Promise<MastodonSession> {
  const origin = normalizeInstance(instanceInput)

  const app = await step('Não foi possível registrar o Maré nesta instância.', async () => {
    const res = await apiRequest<MastoApp>(origin, undefined, '/api/v1/apps', {
      method: 'POST',
      json: { client_name: CLIENT_NAME, redirect_uris: REDIRECT_URI, scopes: SCOPES }
    })
    return res.data
  })
  if (!app.client_id || !app.client_secret) {
    throw new Error('A instância não retornou credenciais de aplicativo válidas.')
  }

  const authorizeUrl =
    `${origin}/oauth/authorize?` +
    new URLSearchParams({
      client_id: app.client_id,
      response_type: 'code',
      redirect_uri: REDIRECT_URI,
      scope: SCOPES
    }).toString()

  const code = await window.mare.mastodonOAuth(authorizeUrl, REDIRECT_URI)
  if (!code) throw new Error('Login cancelado')

  const token = await step('Não foi possível concluir o login.', async () => {
    const res = await apiRequest<MastoToken>(origin, undefined, '/oauth/token', {
      method: 'POST',
      json: {
        grant_type: 'authorization_code',
        code,
        client_id: app.client_id,
        client_secret: app.client_secret,
        redirect_uri: REDIRECT_URI,
        scope: SCOPES
      }
    })
    return res.data
  })
  if (!token.access_token) throw new Error('A instância não retornou um token de acesso.')

  const account = await step('Não foi possível verificar a conta.', async () => {
    const res = await apiRequest<MastoAccount>(origin, token.access_token, '/api/v1/accounts/verify_credentials')
    return res.data
  })

  return {
    instance: origin,
    accessToken: token.access_token,
    clientId: app.client_id,
    clientSecret: app.client_secret,
    accountId: account.id
  }
}

/** Best-effort token revocation; never throws. */
export async function revokeMastodon(session: MastodonSession): Promise<void> {
  try {
    await apiRequest<unknown>(session.instance, undefined, '/oauth/revoke', {
      method: 'POST',
      json: {
        client_id: session.clientId,
        client_secret: session.clientSecret,
        token: session.accessToken
      },
      timeoutMs: 10_000
    })
  } catch {
    // ignore: the local session is dropped regardless
  }
}
