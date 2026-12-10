import { useApp } from './store'
import { BlueskyClient } from './bluesky/client'
import { loginBluesky, logoutBluesky, publicAgent, resumeBluesky } from './bluesky/auth'
import { MastodonClient, revokeMastodon, startMastodonLogin, type MastodonSession } from './mastodon'
import { resetFeeds } from './timeline'

const MASTO_KEY = 'mastodon-session'

function onBlueskyExpired() {
  const s = useApp.getState()
  s.setClients({ bluesky: null })
  s.toast('Sua sessão do Bluesky expirou. Entre novamente em Configurações.', { tone: 'error' })
}

let booting: Promise<void> | null = null

/** Restore saved sessions at startup (once, even under StrictMode's double effects). */
export function bootstrapAccounts(): Promise<void> {
  booting ??= doBootstrap()
  return booting
}

async function doBootstrap(): Promise<void> {
  const app = useApp.getState()
  const [bsky, masto] = await Promise.allSettled([
    (async () => {
      const agent = await resumeBluesky(onBlueskyExpired)
      return agent ? BlueskyClient.create(agent) : null
    })(),
    (async () => {
      const raw = await window.mare.secureGet(MASTO_KEY)
      if (!raw) return null
      return MastodonClient.create(JSON.parse(raw) as MastodonSession)
    })()
  ])
  app.setClients({
    bluesky: bsky.status === 'fulfilled' ? bsky.value : null,
    mastodon: masto.status === 'fulfilled' ? masto.value : null
  })
  app.setReady(true)
}

export async function connectBluesky(identifier: string, appPassword: string): Promise<BlueskyClient> {
  const agent = await loginBluesky(identifier, appPassword, onBlueskyExpired)
  const client = await BlueskyClient.create(agent)
  resetFeeds()
  useApp.getState().setClients({ bluesky: client })
  return client
}

export async function connectMastodon(instance: string): Promise<MastodonClient> {
  const session = await startMastodonLogin(instance)
  await window.mare.secureSet(MASTO_KEY, JSON.stringify(session))
  const client = await MastodonClient.create(session)
  resetFeeds()
  useApp.getState().setClients({ mastodon: client })
  return client
}

export async function disconnect(network: 'bluesky' | 'mastodon'): Promise<void> {
  const app = useApp.getState()
  if (network === 'bluesky') {
    const c = app.bluesky
    await logoutBluesky(c && !c.guest ? c.agent : null)
    app.setClients({ bluesky: null })
  } else {
    const raw = await window.mare.secureGet(MASTO_KEY)
    if (raw) await revokeMastodon(JSON.parse(raw) as MastodonSession).catch(() => {})
    await window.mare.secureSet(MASTO_KEY, null)
    app.setClients({ mastodon: null })
  }
  resetFeeds()
}

/** Read-only browsing of Bluesky's Discover feed without an account. */
export function enterGuestMode(): void {
  resetFeeds()
  useApp.getState().setClients({ bluesky: BlueskyClient.guestClient(publicAgent()) })
}

export function hasAccount(): boolean {
  const s = useApp.getState()
  return !!(s.bluesky && !s.bluesky.guest) || !!s.mastodon
}
