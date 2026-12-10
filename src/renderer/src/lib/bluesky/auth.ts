import { AtpAgent, type AtpSessionData, type AtpSessionEvent } from '@atproto/api'

export interface BlueskyStoredSession {
  service: string
  session: AtpSessionData
}

const STORE_KEY = 'bluesky-session'

async function resolvePds(identifier: string): Promise<string> {
  const id = identifier.trim().replace(/^@/, '')
  // E-mail logins can only be resolved by the main Bluesky PDS entryway.
  if (id.includes('@') || !id.includes('.')) return 'https://bsky.social'
  try {
    let did = id.startsWith('did:') ? id : ''
    if (!did) {
      const r = await fetch(
        `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(id)}`
      )
      if (!r.ok) return 'https://bsky.social'
      did = (await r.json()).did
    }
    const docUrl = did.startsWith('did:plc:')
      ? `https://plc.directory/${did}`
      : `https://${did.slice('did:web:'.length).replace(/%3A/gi, ':')}/.well-known/did.json`
    const doc = await (await fetch(docUrl)).json()
    const svc = (doc.service ?? []).find(
      (s: { id: string; type: string }) => s.id === '#atproto_pds' || s.type === 'AtprotoPersonalDataServer'
    )
    return svc?.serviceEndpoint ?? 'https://bsky.social'
  } catch {
    return 'https://bsky.social'
  }
}

function persistHandler(service: string, onExpired: () => void) {
  return (evt: AtpSessionEvent, session?: AtpSessionData) => {
    if ((evt === 'create' || evt === 'update') && session) {
      void window.mare.secureSet(STORE_KEY, JSON.stringify({ service, session } satisfies BlueskyStoredSession))
    } else if (evt === 'expired' || evt === 'create-failed') {
      void window.mare.secureSet(STORE_KEY, null)
      if (evt === 'expired') onExpired()
    }
  }
}

export async function loginBluesky(identifier: string, password: string, onExpired: () => void): Promise<AtpAgent> {
  const service = await resolvePds(identifier)
  const agent = new AtpAgent({ service, persistSession: persistHandler(service, onExpired) })
  try {
    await agent.login({ identifier: identifier.trim().replace(/^@/, ''), password: password.trim() })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (/AuthFactorTokenRequired|auth factor/i.test(msg))
      throw new Error('Sua conta usa verificação em duas etapas. Use uma senha de app (Configurações → Privacidade e segurança → Senhas de app).')
    if (/Invalid identifier or password|AuthenticationRequired/i.test(msg))
      throw new Error('Usuário ou senha de app incorretos.')
    throw new Error(`Não foi possível entrar: ${msg}`)
  }
  return agent
}

export async function resumeBluesky(onExpired: () => void): Promise<AtpAgent | null> {
  const raw = await window.mare.secureGet(STORE_KEY)
  if (!raw) return null
  try {
    const stored = JSON.parse(raw) as BlueskyStoredSession
    const agent = new AtpAgent({ service: stored.service, persistSession: persistHandler(stored.service, onExpired) })
    await agent.resumeSession(stored.session)
    return agent
  } catch {
    return null
  }
}

export async function logoutBluesky(agent?: AtpAgent | null): Promise<void> {
  try {
    await agent?.logout()
  } catch {
    /* session may already be gone */
  }
  await window.mare.secureSet(STORE_KEY, null)
}

/** Unauthenticated read-only agent against the public AppView (guest / preview mode). */
export function publicAgent(): AtpAgent {
  return new AtpAgent({ service: 'https://public.api.bsky.app' })
}
