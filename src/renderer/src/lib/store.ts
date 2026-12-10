import { create } from 'zustand'
import type { Author, Conversation, ListInfo, Media, Network, Post, PostViewer, Profile, SocialClient } from './types'
import type { BlueskyClient } from './bluesky/client'

/* ---------------- settings (persisted per device) ---------------- */

export type ThemeMode = 'system' | 'light' | 'dark'

export interface Settings {
  theme: ThemeMode
  textScale: number
  autoplayVideos: boolean
  desktopNotifications: boolean
  syncServerUrl: string
  deviceName: string
  /** Which networks the composer targets by default. */
  defaultTargets: Network[]
  reduceMotion: boolean
  /** Lists / custom feeds pinned as tabs on the home page. */
  pinnedFeeds: ListInfo[]
  /** Which home tab is selected: 'home' or a pinned ListInfo.key. */
  homeFeed: string
}

const SETTINGS_KEY = 'mare.settings'

function defaultDeviceName(): string {
  const ua = navigator.userAgent
  return /Windows/.test(ua) ? 'PC com Windows' : 'Computador'
}

function loadSettings(): Settings {
  const defaults: Settings = {
    theme: 'system',
    textScale: 1,
    autoplayVideos: true,
    desktopNotifications: true,
    syncServerUrl: '',
    deviceName: defaultDeviceName(),
    defaultTargets: ['bluesky', 'mastodon'],
    reduceMotion: false,
    pinnedFeeds: [],
    homeFeed: 'home'
  }
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    return raw ? { ...defaults, ...JSON.parse(raw) } : defaults
  } catch {
    return defaults
  }
}

/* ---------------- navigation ---------------- */

export type Tab = 'home' | 'notifications' | 'search' | 'messages' | 'profile' | 'lists' | 'saved' | 'settings'

export type Route =
  | { type: 'root' }
  | { type: 'thread'; network: Network; postId: string; post?: Post }
  | { type: 'profile'; network: Network; id: string; author?: Author }
  | { type: 'list'; list: ListInfo }
  | { type: 'conversation'; conversation: Conversation }
  | { type: 'search'; query: string }

export interface ComposerState {
  open: boolean
  replyTo?: Post
  quote?: Post
  initialText?: string
}

export interface Toast {
  id: number
  text: string
  tone?: 'info' | 'error' | 'success'
  action?: { label: string; run: () => void }
}

interface AppState {
  ready: boolean
  bluesky: BlueskyClient | null
  mastodon: SocialClient | null
  settings: Settings
  tab: Tab
  stacks: Record<Tab, Route[]>
  /** Direction of the last navigation, used to pick the page transition. */
  navDirection: 1 | -1
  composer: ComposerState
  toasts: Toast[]
  lightbox: { media: Media[]; index: number; layoutPrefix: string } | null
  /** Optimistic per-post overrides (likes, reposts, counts) shared by every view. */
  postPatches: Record<string, Partial<Post>>
  unread: { notifications: number; messages: number }
  /** Bumps when a post is published so timelines can refresh. */
  publishTick: number
  /** Posts deleted during this session (hidden everywhere). */
  deleted: Record<string, true>

  setClients(p: { bluesky?: BlueskyClient | null; mastodon?: SocialClient | null }): void
  setReady(ready: boolean): void
  updateSettings(patch: Partial<Settings>): void
  selectTab(tab: Tab): void
  push(route: Route): void
  pop(): void
  popToRoot(): void
  openComposer(opts?: Omit<ComposerState, 'open'>): void
  closeComposer(): void
  toast(text: string, opts?: Omit<Toast, 'id' | 'text'>): void
  dismissToast(id: number): void
  openLightbox(media: Media[], index: number, layoutPrefix: string): void
  closeLightbox(): void
  patchPost(key: string, patch: Partial<Post>): void
  setUnread(u: Partial<AppState['unread']>): void
  bumpPublish(): void
  markDeleted(key: string): void
}

const emptyStacks = (): Record<Tab, Route[]> => ({
  home: [{ type: 'root' }],
  notifications: [{ type: 'root' }],
  search: [{ type: 'root' }],
  messages: [{ type: 'root' }],
  profile: [{ type: 'root' }],
  lists: [{ type: 'root' }],
  saved: [{ type: 'root' }],
  settings: [{ type: 'root' }]
})

let toastSeq = 0

/* ---------- navigation persistence: reopen the app where it was closed ---------- */

const NAV_KEY = 'mare.nav'
const TABS: Tab[] = ['home', 'notifications', 'search', 'messages', 'profile', 'lists', 'saved', 'settings']

function loadNav(): { tab: Tab; stacks: Record<Tab, Route[]> } {
  const stacks = emptyStacks()
  try {
    const raw = JSON.parse(localStorage.getItem(NAV_KEY) ?? 'null') as { tab?: Tab; stacks?: Partial<Record<Tab, Route[]>> } | null
    if (!raw) return { tab: 'home', stacks }
    for (const t of TABS) {
      const st = raw.stacks?.[t]
      if (Array.isArray(st) && st.length && st[0]?.type === 'root' && st.every((r) => r && typeof r.type === 'string'))
        stacks[t] = st.slice(-8)
    }
    return { tab: raw.tab && TABS.includes(raw.tab) ? raw.tab : 'home', stacks }
  } catch {
    return { tab: 'home', stacks }
  }
}

/** Drop heavy, re-fetchable payloads (full post objects) before saving routes. */
function slimRoute(r: Route): Route {
  return r.type === 'thread' ? { type: 'thread', network: r.network, postId: r.postId } : r
}

const initialNav = loadNav()

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  bluesky: null,
  mastodon: null,
  settings: loadSettings(),
  tab: initialNav.tab,
  stacks: initialNav.stacks,
  navDirection: 1,
  composer: { open: false },
  toasts: [],
  lightbox: null,
  postPatches: {},
  unread: { notifications: 0, messages: 0 },
  publishTick: 0,
  deleted: {},

  setClients: (p) => set((s) => ({ bluesky: p.bluesky !== undefined ? p.bluesky : s.bluesky, mastodon: p.mastodon !== undefined ? p.mastodon : s.mastodon })),
  setReady: (ready) => set({ ready }),
  updateSettings: (patch) => {
    const settings = { ...get().settings, ...patch }
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
    } catch {
      /* storage unavailable */
    }
    set({ settings })
  },
  selectTab: (tab) => {
    const s = get()
    // Re-selecting the current tab pops to its root, like on mobile.
    if (s.tab === tab && s.stacks[tab].length > 1) {
      set({ stacks: { ...s.stacks, [tab]: [{ type: 'root' }] }, navDirection: -1 })
      return
    }
    set({ tab, navDirection: 1 })
  },
  push: (route) => {
    const s = get()
    set({ stacks: { ...s.stacks, [s.tab]: [...s.stacks[s.tab], route] }, navDirection: 1 })
  },
  pop: () => {
    const s = get()
    const stack = s.stacks[s.tab]
    if (stack.length <= 1) return
    set({ stacks: { ...s.stacks, [s.tab]: stack.slice(0, -1) }, navDirection: -1 })
  },
  popToRoot: () => {
    const s = get()
    set({ stacks: { ...s.stacks, [s.tab]: [{ type: 'root' }] }, navDirection: -1 })
  },
  openComposer: (opts) => set({ composer: { open: true, ...opts } }),
  closeComposer: () => set({ composer: { open: false } }),
  toast: (text, opts) => {
    const id = ++toastSeq
    set((s) => ({ toasts: [...s.toasts.slice(-2), { id, text, ...opts }] }))
    setTimeout(() => get().dismissToast(id), opts?.action ? 7000 : 3800)
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  openLightbox: (media, index, layoutPrefix) => set({ lightbox: { media, index, layoutPrefix } }),
  closeLightbox: () => set({ lightbox: null }),
  patchPost: (key, patch) =>
    set((s) => ({ postPatches: { ...s.postPatches, [key]: { ...s.postPatches[key], ...patch } } })),
  setUnread: (u) => set((s) => ({ unread: { ...s.unread, ...u } })),
  bumpPublish: () => set((s) => ({ publishTick: s.publishTick + 1 })),
  markDeleted: (key) => set((s) => ({ deleted: { ...s.deleted, [key]: true } }))
}))

/* ---------------- helpers ---------------- */

export function clientFor(network: Network): SocialClient | null {
  const s = useApp.getState()
  return network === 'bluesky' ? s.bluesky : s.mastodon
}

export function requireClient(network: Network): SocialClient {
  const c = clientFor(network)
  if (!c) throw new Error(network === 'bluesky' ? 'Conecte uma conta do Bluesky.' : 'Conecte uma conta do Mastodon.')
  return c
}

/** Merge optimistic patches into a post (subscribe to this post's patch only). */
export function usePost(post: Post): Post {
  const patch = useApp((s) => s.postPatches[post.key])
  return patch ? { ...post, ...patch, viewer: { ...post.viewer, ...patch.viewer } } : post
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}

/** Toggle like/repost optimistically, roll back on failure. */
const inFlight = new Set<string>()

export async function toggleInteraction(raw: Post, kind: 'like' | 'repost'): Promise<void> {
  const { patchPost, toast, postPatches } = useApp.getState()
  // Callers may hold a stale post (keyboard shortcuts): always start from the patched state.
  const patch = postPatches[raw.key]
  const post = patch ? { ...raw, ...patch, viewer: { ...raw.viewer, ...patch.viewer } } : raw
  const client = clientFor(post.network)
  if (!client) return toast('Conta não conectada.', { tone: 'error' })
  const lock = `${kind}:${post.key}`
  if (inFlight.has(lock)) return
  inFlight.add(lock)
  const on = kind === 'like' ? !post.viewer.liked : !post.viewer.reposted
  const countKey = kind === 'like' ? 'likeCount' : 'repostCount'
  const flagKey = kind === 'like' ? 'liked' : 'reposted'
  const before = { viewer: post.viewer, [countKey]: post[countKey] } as Partial<Post>
  patchPost(post.key, {
    viewer: { ...post.viewer, [flagKey]: on } as PostViewer,
    [countKey]: Math.max(0, post[countKey] + (on ? 1 : -1))
  })
  try {
    const viewer = kind === 'like' ? await client.like(post, on) : await client.repost(post, on)
    patchPost(post.key, { viewer })
  } catch (err) {
    patchPost(post.key, before)
    toast(errorMessage(err), { tone: 'error' })
  } finally {
    inFlight.delete(lock)
  }
}

/** Save / unsave a post (optimistic, rolls back on failure). */
export async function toggleBookmark(raw: Post): Promise<void> {
  const { patchPost, toast, postPatches } = useApp.getState()
  const patch = postPatches[raw.key]
  const post = patch ? { ...raw, ...patch, viewer: { ...raw.viewer, ...patch.viewer } } : raw
  const client = clientFor(post.network)
  if (!client) return toast('Conta não conectada.', { tone: 'error' })
  const lock = `bookmark:${post.key}`
  if (inFlight.has(lock)) return
  inFlight.add(lock)
  const on = !post.viewer.bookmarked
  patchPost(post.key, { viewer: { ...post.viewer, bookmarked: on } })
  try {
    const viewer = await client.bookmark(post, on)
    patchPost(post.key, { viewer })
    toast(on ? 'Salvo' : 'Removido dos salvos', {
      action: on ? { label: 'Ver salvos', run: () => useApp.getState().selectTab('saved') } : undefined
    })
  } catch (err) {
    patchPost(post.key, { viewer: post.viewer })
    toast(errorMessage(err), { tone: 'error' })
  } finally {
    inFlight.delete(lock)
  }
}

export function openProfile(author: Pick<Author, 'network' | 'id'> & Partial<Author>): void {
  useApp.getState().push({ type: 'profile', network: author.network, id: author.id, author: author as Author })
}

export function openThread(post: Post): void {
  useApp.getState().push({ type: 'thread', network: post.network, postId: post.id, post })
}

export function openMention(network: Network, handle: string, id?: string): void {
  const c = clientFor(network)
  if (!c) return
  useApp.getState().push({ type: 'profile', network, id: id ?? handle })
}

export type { Profile }

let navTimer: ReturnType<typeof setTimeout> | null = null
useApp.subscribe((state, prev) => {
  if (state.tab === prev.tab && state.stacks === prev.stacks) return
  if (navTimer) clearTimeout(navTimer)
  navTimer = setTimeout(() => {
    const { tab, stacks } = useApp.getState()
    const slim = Object.fromEntries(TABS.map((t) => [t, stacks[t].map(slimRoute)]))
    try {
      localStorage.setItem(NAV_KEY, JSON.stringify({ tab, stacks: slim }))
    } catch {
      /* ignore */
    }
  }, 300)
})
