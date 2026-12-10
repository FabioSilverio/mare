import type { ReadPosition } from '../types'
import { useApp } from '../store'
import { createSyncServerBackend } from './server'

/**
 * Read-position sync. Three layers, newest `updatedAt` wins:
 *  1. local (this device)
 *  2. Maré sync server, authenticated with the Bluesky account (other Maré installs)
 *  3. Mastodon home-timeline marker (shared with any Mastodon client)
 */

/** Positions are per account set (and separate for the guest Discover feed). */
function localKey(): string {
  const { bluesky, mastodon } = useApp.getState()
  const parts = [bluesky ? (bluesky.guest ? 'guest' : bluesky.me.id) : '', mastodon?.me.id ?? '']
  return `mare.readPosition:${parts.join('|')}`
}

interface MarkerCapable {
  getHomeMarker(): Promise<{ lastReadId: string; updatedAt: string } | null>
  setHomeMarker(lastReadId: string): Promise<void>
  statusTime(id: string): Promise<string>
}

function hasMarkers(c: unknown): c is MarkerCapable {
  return !!c && typeof (c as MarkerCapable).getHomeMarker === 'function'
}

export function readLocal(): ReadPosition | null {
  try {
    const raw = localStorage.getItem(localKey())
    return raw ? (JSON.parse(raw) as ReadPosition) : null
  } catch {
    return null
  }
}

function writeLocal(p: ReadPosition) {
  try {
    localStorage.setItem(localKey(), JSON.stringify(p))
  } catch {
    /* ignore */
  }
}

function serverBackend() {
  const { bluesky, settings } = useApp.getState()
  const url = settings.syncServerUrl.trim()
  if (!url || !bluesky || bluesky.guest) return null
  return createSyncServerBackend(url.replace(/\/+$/, ''), (aud, lxm) => bluesky.serviceToken(aud, lxm))
}

export type SyncSource = 'local' | 'server' | 'mastodon'

export interface PulledPosition {
  position: ReadPosition
  source: SyncSource
}

/** Fetch the freshest known position from every available layer. */
export async function pullPosition(): Promise<PulledPosition | null> {
  const candidates: PulledPosition[] = []
  const local = readLocal()
  if (local) candidates.push({ position: local, source: 'local' })

  const tasks: Promise<void>[] = []
  const server = serverBackend()
  if (server)
    tasks.push(
      server
        .get()
        .then((p) => {
          if (p) candidates.push({ position: p, source: 'server' })
        })
        .catch(() => {})
    )
  const masto = useApp.getState().mastodon
  if (hasMarkers(masto))
    tasks.push(
      masto
        .getHomeMarker()
        .then(async (m) => {
          if (!m) return
          // Our own writes come back from the marker too; only trust it if it moved.
          if (local?.mastodonId === m.lastReadId) return
          let sortAt = m.updatedAt
          try {
            // The marker holds the home-timeline entry id (a boost's own id), so use that entry's time.
            sortAt = await masto.statusTime(m.lastReadId)
          } catch {
            /* status deleted: fall back to marker time */
          }
          candidates.push({
            position: { postKey: `mastodon:${m.lastReadId}`, sortAt, mastodonId: m.lastReadId, updatedAt: m.updatedAt },
            source: 'mastodon'
          })
        })
        .catch(() => {})
    )
  await Promise.all(tasks)
  if (!candidates.length) return null
  candidates.sort((a, b) => b.position.updatedAt.localeCompare(a.position.updatedAt))
  return candidates[0]
}

let pushTimer: ReturnType<typeof setTimeout> | null = null
let lastPushed: ReadPosition | null = null
let lastMarker: string | undefined

/**
 * Save locally right away; debounce the network writes. Re-saving the same spot is a no-op so that
 * an idle device (auto-refresh, re-renders) never looks "newer" than one where the user actually read.
 */
export function pushPosition(p: Omit<ReadPosition, 'updatedAt' | 'device'>): void {
  if (readLocal()?.postKey === p.postKey) return
  const full: ReadPosition = { ...p, updatedAt: new Date().toISOString(), device: useApp.getState().settings.deviceName }
  writeLocal(full)
  if (pushTimer) clearTimeout(pushTimer)
  pushTimer = setTimeout(() => void flush(full), 2500)
}

async function flush(p: ReadPosition) {
  if (lastPushed?.postKey === p.postKey) return
  const server = serverBackend()
  const masto = useApp.getState().mastodon
  const results = await Promise.allSettled([
    server ? server.put(p) : Promise.resolve(null),
    hasMarkers(masto) && p.mastodonId && p.mastodonId !== lastMarker
      ? masto.setHomeMarker(p.mastodonId).then(() => {
          lastMarker = p.mastodonId
        })
      : Promise.resolve()
  ])
  // Only remember it as pushed when every backend accepted it; otherwise the next flush retries.
  if (results.every((r) => r.status === 'fulfilled')) lastPushed = p
}

/** Flush immediately (window closing / hidden). */
export function flushNow(): void {
  const p = readLocal()
  if (pushTimer) clearTimeout(pushTimer)
  if (p) void flush(p)
}

export async function testSyncServer(url: string): Promise<boolean> {
  const { bluesky } = useApp.getState()
  if (!bluesky || bluesky.guest) return false
  const b = createSyncServerBackend(url.replace(/\/+$/, ''), (aud, lxm) => bluesky.serviceToken(aud, lxm))
  if (!(await b.health())) return false
  await b.get()
  return true
}
