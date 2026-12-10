import { create } from 'zustand'
import type { Network, Page, SocialClient, TimelineItem } from './types'

/**
 * Merges several paginated sources (Bluesky + Mastodon home) into one chronological list.
 * An item is only shown once every source that still has older pages has loaded past it,
 * so a slow source never makes posts appear "out of order" later.
 */

export interface Source {
  network: Network
  items: TimelineItem[]
  cursor?: string
  exhausted: boolean
  /** Last failure time. A recently failed source is skipped (not ended) so it can't stall the others. */
  failedAt?: number
}

const RETRY_AFTER_MS = 30_000
/** How many newer pages a refresh walks to reconnect with what's loaded before giving up. */
const MAX_GAP_PAGES = 30

function paused(s: Source): boolean {
  return s.exhausted || (!!s.failedAt && Date.now() - s.failedAt < RETRY_AFTER_MS)
}

export function mergeSources(sources: Source[]): TimelineItem[] {
  let boundary = ''
  for (const s of sources) {
    if (paused(s) || !s.items.length) continue
    const oldest = s.items[s.items.length - 1].sortAt
    if (oldest > boundary) boundary = oldest
  }
  const all: TimelineItem[] = []
  const seen = new Set<string>()
  for (const s of sources)
    for (const it of s.items) {
      if (it.sortAt < boundary || seen.has(it.key)) continue
      seen.add(it.key)
      all.push(it)
    }
  return all.sort((a, b) => (a.sortAt < b.sortAt ? 1 : a.sortAt > b.sortAt ? -1 : 0))
}

/** Which sources should load next to extend the merged list downward. */
export function limitingSources(sources: Source[]): Source[] {
  const live = sources.filter((s) => !paused(s))
  if (!live.length) return []
  const withItems = live.filter((s) => s.items.length)
  if (withItems.length < live.length) return live.filter((s) => !s.items.length)
  const max = Math.max(...withItems.map((s) => Date.parse(s.items[s.items.length - 1].sortAt)))
  return withItems.filter((s) => Date.parse(s.items[s.items.length - 1].sortAt) >= max - 1)
}

export type Fetcher = (network: Network, cursor?: string) => Promise<Page<TimelineItem>>

interface FeedState {
  sources: Source[]
  items: TimelineItem[]
  loadingOlder: boolean
  refreshing: boolean
  error?: string
  initialized: boolean
  /** Keys inserted by the last refresh (for the "new posts" entrance animation). */
  freshKeys: Set<string>
}

/** One store per feed id (home, list:<id>, ...). */
const stores = new Map<string, ReturnType<typeof makeFeedStore>>()
/** In-flight "load older" per feed, so concurrent callers share one request instead of no-op'ing. */
const inflight = new Map<string, Promise<void>>()

function makeFeedStore() {
  return create<FeedState>(() => ({
    sources: [],
    items: [],
    loadingOlder: false,
    refreshing: false,
    initialized: false,
    freshKeys: new Set()
  }))
}

export function feedStore(id: string) {
  let s = stores.get(id)
  if (!s) {
    s = makeFeedStore()
    stores.set(id, s)
  }
  return s
}

export function resetFeeds(): void {
  stores.clear()
  inflight.clear()
}

export class FeedController {
  constructor(
    readonly id: string,
    readonly networks: Network[],
    readonly fetcher: Fetcher
  ) {}

  get store() {
    return feedStore(this.id)
  }

  private set(patch: Partial<FeedState>) {
    const st = this.store
    const next = { ...st.getState(), ...patch }
    if (patch.sources) next.items = mergeSources(patch.sources)
    st.setState(next, true)
  }

  async init(): Promise<void> {
    const st = this.store.getState()
    if (st.initialized && sameNetworks(st.sources, this.networks)) return
    this.set({
      sources: this.networks.map((network) => ({ network, items: [], exhausted: false })),
      initialized: true,
      error: undefined,
      refreshing: true
    })
    await this.loadOlder()
    this.set({ refreshing: false })
  }

  /**
   * Load the next page of the sources that limit the merged list. With `until`, load every
   * source that hasn't reached that timestamp yet (in parallel) — used to restore a position.
   */
  loadOlder(until?: string): Promise<void> {
    const running = inflight.get(this.id)
    if (running) return running
    const p = this.doLoadOlder(until).finally(() => inflight.delete(this.id))
    inflight.set(this.id, p)
    return p
  }

  private async doLoadOlder(until?: string): Promise<void> {
    const st = this.store.getState()
    const targets = until
      ? st.sources.filter((s) => !paused(s) && (!s.items.length || s.items[s.items.length - 1].sortAt > until))
      : limitingSources(st.sources)
    if (!targets.length) return
    this.set({ loadingOlder: true })
    const before = this.store.getState().items.length
    try {
      const results = await Promise.allSettled(targets.map((t) => this.fetcher(t.network, t.cursor)))
      const sources = this.store.getState().sources.map((s) => {
        const i = targets.findIndex((t) => t.network === s.network)
        if (i < 0) return s
        const r = results[i]
        if (r.status === 'rejected') return { ...s, failedAt: Date.now() }
        const known = new Set(s.items.map((x) => x.key))
        const fresh = r.value.items.filter((x) => !known.has(x.key))
        return {
          ...s,
          items: [...s.items, ...fresh],
          cursor: r.value.cursor,
          exhausted: !r.value.cursor || r.value.items.length === 0,
          failedAt: undefined
        }
      })
      const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined
      this.set({ sources, loadingOlder: false, error: failed ? String(failed.reason?.message ?? failed.reason) : undefined })
      // A source might have only produced items older than the boundary; keep going (never on failure).
      if (!until && !failed && this.store.getState().items.length === before && limitingSources(sources).length)
        await this.doLoadOlder()
    } catch (err) {
      this.set({ loadingOlder: false, error: String(err) })
    }
  }

  /** Fetch newest pages and prepend anything new. Returns how many items were added. */
  async refresh(): Promise<number> {
    const st = this.store.getState()
    if (st.refreshing || !st.initialized) return 0
    this.set({ refreshing: true })
    const before = new Set(st.items.map((i) => i.key))
    try {
      type Outcome =
        | { kind: 'prepend'; items: TimelineItem[] }
        | { kind: 'restart'; items: TimelineItem[]; cursor?: string }
        | { kind: 'failed' }
      const outcomes = await Promise.all(
        st.sources.map(async (s): Promise<Outcome> => {
          try {
            const known = new Set(s.items.map((x) => x.key))
            let page = await this.fetcher(s.network)
            const collected = [...page.items]
            // Walk forward until we overlap what we already have. Generous bound: after hours away
            // (sleep, app left open) the gap can be thousands of posts, and restarting the source
            // would throw away the reader's position.
            for (let i = 0; i < MAX_GAP_PAGES && page.cursor && s.items.length && !page.items.some((x) => known.has(x.key)); i++) {
              page = await this.fetcher(s.network, page.cursor)
              collected.push(...page.items)
            }
            const overlapped = collected.some((x) => known.has(x.key))
            // Gap still too large, or the source never loaded (e.g. it failed at startup): restart it.
            if (!overlapped || !s.items.length) return { kind: 'restart', items: collected, cursor: page.cursor }
            return { kind: 'prepend', items: collected }
          } catch {
            return { kind: 'failed' }
          }
        })
      )
      // Apply to the *current* sources: older pages may have loaded meanwhile (restoring a position,
      // infinite scroll), and the snapshot taken above would silently drop them.
      const sources = this.store.getState().sources.map((s) => {
        const i = st.sources.findIndex((x) => x.network === s.network)
        const o = i < 0 ? undefined : outcomes[i]
        if (!o) return s
        if (o.kind === 'failed') return { ...s, failedAt: Date.now() }
        if (o.kind === 'restart')
          return { ...s, items: o.items, cursor: o.cursor, exhausted: !o.cursor, failedAt: undefined }
        const known = new Set(s.items.map((x) => x.key))
        const fresh = o.items.filter((x) => !known.has(x.key))
        return { ...s, items: [...fresh, ...s.items], failedAt: undefined }
      })
      const items = mergeSources(sources)
      const freshKeys = new Set(items.filter((i) => !before.has(i.key)).map((i) => i.key))
      this.set({ sources, refreshing: false, freshKeys, error: undefined })
      return freshKeys.size
    } catch (err) {
      this.set({ refreshing: false, error: String(err) })
      return 0
    }
  }

  /**
   * Load older pages until an item at or before `sortAt` is present (bounded). Returns whether it
   * got there. Every round loads all lagging sources in parallel.
   */
  async loadUntil(sortAt: string, maxRounds = 60): Promise<boolean> {
    const reached = () => {
      const { items } = this.store.getState()
      return !!items.length && items[items.length - 1].sortAt <= sortAt
    }
    for (let i = 0; i < maxRounds; i++) {
      if (reached()) return true
      if (!this.store.getState().sources.some((s) => !paused(s))) break
      await this.loadOlder(sortAt)
    }
    // Every source ran out before that point: the oldest loaded post is as close as it gets.
    return reached() || this.store.getState().sources.every((s) => s.exhausted)
  }

  /** Remove one item everywhere (after deleting a post). */
  removePost(postKey: string) {
    const sources = this.store.getState().sources.map((s) => ({
      ...s,
      items: s.items.filter((i) => i.post.key !== postKey)
    }))
    this.set({ sources })
  }
}

function sameNetworks(sources: Source[], networks: Network[]) {
  return sources.length === networks.length && sources.every((s, i) => s.network === networks[i])
}

export function homeFetcher(clients: Partial<Record<Network, SocialClient | null>>): Fetcher {
  return (network, cursor) => {
    const c = clients[network]
    if (!c) return Promise.resolve({ items: [] })
    return c.homeTimeline(cursor)
  }
}
