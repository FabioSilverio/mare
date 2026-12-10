/** Mastodon implementation of the network-neutral `SocialClient`. */
import type {
  AppNotification,
  Author,
  AuthorFeedFilter,
  Conversation,
  DraftMedia,
  ListInfo,
  Message,
  Page,
  Poll,
  Post,
  PostDraft,
  PostViewer,
  Profile,
  RichText,
  SocialClient,
  ThreadData,
  ThreadNode,
  TimelineItem
} from '../types'
import type {
  MastoAccount,
  MastoContext,
  MastoConversation,
  MastoInstance,
  MastoList,
  MastoMarkers,
  MastoMedia,
  MastoNotification,
  MastoPoll,
  MastoRelationship,
  MastoSearchResults,
  MastoStatus,
  MastoUnreadCount
} from './api-types'
import type { MastodonSession } from './auth'
import { htmlToRichText, richTextToPlain } from './html'
import {
  apiRequest,
  compareIds,
  MastodonError,
  nextCursor,
  sleep,
  type ApiResponse,
  type RequestOptions
} from './http'
import {
  fullHandle,
  toAuthor,
  toNotification,
  toPoll,
  toPost,
  toProfile,
  toTimelineItem,
  viewerOf
} from './normalize'

export interface MastodonInstanceInfo {
  version: string
  /** Local domain of the instance (the part after the `@` in handles). */
  domain: string
  maxMediaAttachments: number
  imageSizeLimit?: number
  videoSizeLimit?: number
  imageMatrixLimit?: number
  videoMatrixLimit?: number
  supportedMimeTypes: string[]
}

const PAGE = 40
const SEARCH_PAGE = 20
const DEFAULT_CHAR_LIMIT = 500

function newKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function supportsQuoteApi(version: string): boolean {
  const m = /^(\d+)\.(\d+)/.exec(version)
  if (!m) return false
  const major = Number(m[1])
  const minor = Number(m[2])
  return major > 4 || (major === 4 && minor >= 5)
}

function byCreatedAt(a: Post, b: Post): number {
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0
}

export class MastodonClient implements SocialClient {
  readonly network = 'mastodon' as const
  readonly me: Author
  readonly charLimit: number
  readonly instanceInfo: MastodonInstanceInfo

  private readonly origin: string
  private readonly token: string
  private readonly meId: string
  private readonly domain: string

  /** Cached notifications marker: undefined = not loaded, null = server has none. */
  private notifMarker: string | null | undefined
  private newestNotifId: string | undefined
  private unreadCountSupported = true
  private readonly convCache = new Map<string, MastoConversation>()

  private constructor(session: MastodonSession, account: MastoAccount, instance: MastoInstance | undefined) {
    this.origin = session.instance
    this.token = session.accessToken
    this.meId = account.id
    this.domain = instance?.domain || new URL(session.instance).host
    this.me = toAuthor(account, this.domain)

    const cfg = instance?.configuration
    this.charLimit = cfg?.statuses?.max_characters ?? DEFAULT_CHAR_LIMIT
    this.instanceInfo = {
      version: instance?.version ?? '',
      domain: this.domain,
      maxMediaAttachments: cfg?.statuses?.max_media_attachments ?? 4,
      imageSizeLimit: cfg?.media_attachments?.image_size_limit,
      videoSizeLimit: cfg?.media_attachments?.video_size_limit,
      imageMatrixLimit: cfg?.media_attachments?.image_matrix_limit,
      videoMatrixLimit: cfg?.media_attachments?.video_matrix_limit,
      supportedMimeTypes: cfg?.media_attachments?.supported_mime_types ?? []
    }
  }

  static async create(session: MastodonSession): Promise<MastodonClient> {
    const [account, instance] = await Promise.all([
      apiRequest<MastoAccount>(session.instance, session.accessToken, '/api/v1/accounts/verify_credentials'),
      apiRequest<MastoInstance>(session.instance, session.accessToken, '/api/v2/instance').then(
        (r) => r.data,
        () => undefined // old or restricted servers: fall back to defaults
      )
    ])
    return new MastodonClient(session, account.data, instance)
  }

  // ---------------------------------------------------------------------------
  // Plumbing
  // ---------------------------------------------------------------------------

  private req<T>(path: string, opts?: RequestOptions): Promise<ApiResponse<T>> {
    return apiRequest<T>(this.origin, this.token, path, opts)
  }

  private async get<T>(path: string, query?: RequestOptions['query']): Promise<T> {
    return (await this.req<T>(path, { query })).data
  }

  private async post<T>(path: string, json?: unknown): Promise<T> {
    return (await this.req<T>(path, { method: 'POST', json: json ?? {} })).data
  }

  private author(acc: MastoAccount): Author {
    return toAuthor(acc, this.domain)
  }

  private post_(s: MastoStatus): Post {
    return toPost(s, this.domain)
  }

  private item(s: MastoStatus): TimelineItem {
    return toTimelineItem(s, this.domain)
  }

  private async timeline(path: string, query: RequestOptions['query']): Promise<Page<TimelineItem>> {
    const res = await this.req<MastoStatus[]>(path, { query })
    return { items: res.data.map((s) => this.item(s)), cursor: nextCursor(res.headers) }
  }

  // ---------------------------------------------------------------------------
  // Timelines & posts
  // ---------------------------------------------------------------------------

  homeTimeline(cursor?: string): Promise<Page<TimelineItem>> {
    return this.timeline('/api/v1/timelines/home', { limit: PAGE, max_id: cursor })
  }

  /** created_at of the status itself (a boost's own time, not the boosted post's). */
  async statusTime(id: string): Promise<string> {
    const s = await this.get<MastoStatus>(`/api/v1/statuses/${id}`)
    return s.created_at
  }

  async getPost(postId: string): Promise<Post> {
    const s = await this.get<MastoStatus>(`/api/v1/statuses/${postId}`)
    return this.post_(s.reblog ?? s)
  }

  async thread(postId: string): Promise<ThreadData> {
    let [status, context] = await Promise.all([
      this.get<MastoStatus>(`/api/v1/statuses/${postId}`),
      this.get<MastoContext>(`/api/v1/statuses/${postId}/context`)
    ])
    if (status.reblog) {
      // A boost wrapper was requested: show the boosted post's thread instead.
      status = status.reblog
      context = await this.get<MastoContext>(`/api/v1/statuses/${status.id}/context`)
    }

    const focus = this.post_(status)
    const ancestors = context.ancestors.map((s) => this.post_(s))

    const nodes = new Map<string, ThreadNode>()
    for (const s of context.descendants) nodes.set(s.id, { post: this.post_(s), replies: [] })

    const top: ThreadNode[] = []
    for (const s of context.descendants) {
      const node = nodes.get(s.id)
      if (!node) continue
      const parent = s.in_reply_to_id ? nodes.get(s.in_reply_to_id) : undefined
      if (parent) parent.replies.push(node)
      else top.push(node) // direct reply to the focus (or parent not visible)
    }

    const sortNodes = (list: ThreadNode[]): void => {
      list.sort((a, b) => {
        const aOp = a.post.author.id === focus.author.id ? 0 : 1
        const bOp = b.post.author.id === focus.author.id ? 0 : 1
        return aOp - bOp || byCreatedAt(a.post, b.post)
      })
      for (const n of list) sortNodes(n.replies)
    }
    sortNodes(top)

    return { ancestors, focus, replies: top }
  }

  async like(post: Post, on: boolean): Promise<PostViewer> {
    const s = await this.post<MastoStatus>(`/api/v1/statuses/${post.id}/${on ? 'favourite' : 'unfavourite'}`)
    return viewerOf(s.reblog ?? s)
  }

  async repost(post: Post, on: boolean): Promise<PostViewer> {
    // `reblog` answers with the new wrapper status (original under `.reblog`); `unreblog` with the original.
    const s = await this.post<MastoStatus>(`/api/v1/statuses/${post.id}/${on ? 'reblog' : 'unreblog'}`)
    return viewerOf(s.reblog ?? s)
  }

  async bookmark(post: Post, on: boolean): Promise<PostViewer> {
    const s = await this.post<MastoStatus>(`/api/v1/statuses/${post.id}/${on ? 'bookmark' : 'unbookmark'}`)
    return viewerOf(s.reblog ?? s)
  }

  async bookmarks(cursor?: string): Promise<Page<TimelineItem>> {
    return this.timeline('/api/v1/bookmarks', { limit: 40, max_id: cursor })
  }

  async deletePost(post: Post): Promise<void> {
    await this.req<unknown>(`/api/v1/statuses/${post.id}`, { method: 'DELETE' })
  }

  async vote(poll: Poll, choices: number[]): Promise<Poll> {
    const p = await this.post<MastoPoll>(`/api/v1/polls/${poll.id}/votes`, { choices })
    return toPoll(p)
  }

  // ---------------------------------------------------------------------------
  // Publishing
  // ---------------------------------------------------------------------------

  private async uploadMedia(m: DraftMedia): Promise<string> {
    const form = new FormData()
    form.append('file', m.file, m.file.name)
    const alt = m.alt.trim()
    if (alt) form.append('description', alt)

    const res = await this.req<MastoMedia>('/api/v2/media', { method: 'POST', form, timeoutMs: 180_000 })
    if (res.status !== 202 && res.data.url) return res.data.id

    // Asynchronous processing: poll until the attachment has a URL.
    const id = res.data.id
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      await sleep(1000)
      const r = await this.req<MastoMedia>(`/api/v1/media/${id}`)
      if (r.data.url) return id
    }
    throw new MastodonError('O processamento da mídia demorou demais. Tente novamente.')
  }

  private get supportsQuotes(): boolean {
    return supportsQuoteApi(this.instanceInfo.version)
  }

  async publish(draft: PostDraft): Promise<Post> {
    const mediaIds = await Promise.all(draft.media.map((m) => this.uploadMedia(m)))

    const replyTo = draft.replyTo?.network === 'mastodon' ? draft.replyTo : undefined
    // Replies keep a restricted parent's audience; otherwise the account's default privacy applies.
    const pv = replyTo?.visibility
    const visibility = pv === 'private' || pv === 'direct' || pv === 'unlisted' ? pv : undefined
    const cw = draft.contentWarning?.trim()

    const quote = draft.quote
    const appendUrl = (text: string): string => (quote ? `${text}${text ? '\n' : ''}${quote.url}` : text)
    const nativeQuote = !!quote && quote.network === 'mastodon' && this.supportsQuotes

    const send = (text: string, quotedStatusId?: string): Promise<MastoStatus> =>
      this.req<MastoStatus>('/api/v1/statuses', {
        method: 'POST',
        idempotencyKey: newKey(),
        json: {
          status: text,
          media_ids: mediaIds.length ? mediaIds : undefined,
          in_reply_to_id: replyTo?.id,
          spoiler_text: cw || undefined,
          language: draft.language || undefined,
          visibility,
          quoted_status_id: quotedStatusId
        }
      }).then((r) => r.data)

    let created: MastoStatus
    if (quote && nativeQuote) {
      try {
        created = await send(draft.text, quote.id)
      } catch (e) {
        // Server refused the quote (policy, unsupported fork…): fall back to a plain link.
        if (e instanceof MastodonError && (e.status === 422 || e.status === 400)) {
          created = await send(appendUrl(draft.text))
        } else {
          throw e
        }
      }
    } else {
      created = await send(quote ? appendUrl(draft.text) : draft.text)
    }
    return this.post_(created)
  }

  // ---------------------------------------------------------------------------
  // Notifications
  // ---------------------------------------------------------------------------

  private async loadMarkers(timelines: ('home' | 'notifications')[]): Promise<MastoMarkers> {
    return this.get<MastoMarkers>('/api/v1/markers', { 'timeline[]': timelines })
  }

  private async ensureNotifMarker(refresh = false): Promise<string | null> {
    if (this.notifMarker === undefined || refresh) {
      try {
        const m = await this.loadMarkers(['notifications'])
        this.notifMarker = m.notifications?.last_read_id ?? null
      } catch {
        this.notifMarker = this.notifMarker ?? null
      }
    }
    return this.notifMarker ?? null
  }

  async notifications(cursor?: string): Promise<Page<AppNotification>> {
    const [marker, res] = await Promise.all([
      this.ensureNotifMarker(!cursor),
      this.req<MastoNotification[]>('/api/v1/notifications', { query: { limit: 30, max_id: cursor } })
    ])
    if (!cursor && res.data.length > 0) this.newestNotifId = res.data[0].id
    const items = res.data.map((n) =>
      toNotification(n, marker !== null && compareIds(n.id, marker) <= 0, this.domain)
    )
    return { items, cursor: nextCursor(res.headers) }
  }

  async unreadNotificationCount(): Promise<number> {
    if (this.unreadCountSupported) {
      try {
        const marker = await this.ensureNotifMarker(true)
        const r = await this.get<MastoUnreadCount>('/api/v1/notifications/unread_count', {
          limit: 100,
          ...(marker ? { since_id: marker } : {})
        })
        if (typeof r.count === 'number') return r.count
      } catch (e) {
        if (e instanceof MastodonError && (e.status === 404 || e.status === 400 || e.status === 422)) {
          this.unreadCountSupported = false
        } else {
          throw e
        }
      }
    }
    // Fallback: count the first page against the marker.
    const marker = await this.ensureNotifMarker(true)
    const list = await this.get<MastoNotification[]>('/api/v1/notifications', { limit: 40 })
    if (list.length > 0) this.newestNotifId = list[0].id
    if (marker === null) return list.length
    return list.filter((n) => compareIds(n.id, marker) > 0).length
  }

  async markNotificationsSeen(): Promise<void> {
    let newest = this.newestNotifId
    if (!newest) {
      const list = await this.get<MastoNotification[]>('/api/v1/notifications', { limit: 1 })
      newest = list[0]?.id
    }
    if (!newest) return
    await this.post<MastoMarkers>('/api/v1/markers', { notifications: { last_read_id: newest } })
    this.notifMarker = newest
  }

  // ---------------------------------------------------------------------------
  // Read-position sync (home timeline marker)
  // ---------------------------------------------------------------------------

  async getHomeMarker(): Promise<{ lastReadId: string; updatedAt: string } | null> {
    const m = await this.loadMarkers(['home'])
    return m.home ? { lastReadId: m.home.last_read_id, updatedAt: m.home.updated_at } : null
  }

  async setHomeMarker(lastReadId: string): Promise<void> {
    await this.post<MastoMarkers>('/api/v1/markers', { home: { last_read_id: lastReadId } })
  }

  // ---------------------------------------------------------------------------
  // Search
  // ---------------------------------------------------------------------------

  async searchPosts(query: string, cursor?: string): Promise<Page<Post>> {
    const offset = cursor ? Number(cursor) || 0 : 0
    const r = await this.get<MastoSearchResults>('/api/v2/search', {
      q: query,
      type: 'statuses',
      resolve: true,
      limit: SEARCH_PAGE,
      offset
    })
    const items = r.statuses.map((s) => this.post_(s))
    return { items, cursor: items.length >= SEARCH_PAGE ? String(offset + items.length) : undefined }
  }

  async searchPeople(query: string, cursor?: string): Promise<Page<Author>> {
    const offset = cursor ? Number(cursor) || 0 : 0
    const r = await this.get<MastoSearchResults>('/api/v2/search', {
      q: query,
      type: 'accounts',
      resolve: offset === 0,
      limit: SEARCH_PAGE,
      offset
    })
    const items = r.accounts.map((a) => this.author(a))
    return { items, cursor: items.length >= SEARCH_PAGE ? String(offset + items.length) : undefined }
  }

  async typeahead(query: string): Promise<Author[]> {
    const q = query.trim().replace(/^@/, '')
    if (!q) return []
    const accounts = await this.get<MastoAccount[]>('/api/v1/accounts/search', { q, limit: 8, resolve: false })
    return accounts.map((a) => this.author(a))
  }

  // ---------------------------------------------------------------------------
  // Profiles
  // ---------------------------------------------------------------------------

  /** Accepts a numeric account id, an acct (`user`, `@user@host`) or a profile URL. */
  private async resolveAccount(idOrHandle: string): Promise<MastoAccount> {
    const input = idOrHandle.trim()
    if (/^\d+$/.test(input)) return this.get<MastoAccount>(`/api/v1/accounts/${input}`)

    let acct = input.replace(/^@/, '')
    if (/^https?:\/\//i.test(acct)) {
      try {
        const u = new URL(acct)
        const m = /^\/@([^/]+)/.exec(u.pathname)
        if (m) {
          acct = `${m[1]}@${u.host}`
        } else {
          return this.searchAccount(input)
        }
      } catch {
        return this.searchAccount(input)
      }
    }

    // Own-domain suffix is redundant for local accounts.
    const suffix = `@${this.domain}`
    if (acct.toLowerCase().endsWith(suffix.toLowerCase())) acct = acct.slice(0, -suffix.length)

    try {
      return await this.get<MastoAccount>('/api/v1/accounts/lookup', { acct })
    } catch (e) {
      if (!(e instanceof MastodonError) || e.status !== 404) throw e
    }
    if (/^[A-Za-z0-9]+$/.test(acct)) {
      // Looks like a non-numeric id (forks like Pleroma/GoToSocial) rather than a username.
      try {
        return await this.get<MastoAccount>(`/api/v1/accounts/${acct}`)
      } catch (e) {
        if (!(e instanceof MastodonError) || e.status !== 404) throw e
      }
    }
    return this.searchAccount(acct)
  }

  private async searchAccount(q: string): Promise<MastoAccount> {
    const r = await this.get<MastoSearchResults>('/api/v2/search', {
      q,
      type: 'accounts',
      resolve: true,
      limit: 5
    })
    const wanted = q.replace(/^@/, '').toLowerCase()
    const hit = r.accounts.find((a) => a.acct.toLowerCase() === wanted || a.url === q) ?? r.accounts[0]
    if (!hit) throw new MastodonError('Perfil não encontrado.', 404)
    return hit
  }

  async profile(id: string): Promise<Profile> {
    const acc = await this.resolveAccount(id)
    const rels = await this.get<MastoRelationship[]>('/api/v1/accounts/relationships', { 'id[]': [acc.id] })
    return toProfile(acc, rels[0], this.meId, this.domain)
  }

  async authorFeed(id: string, filter: AuthorFeedFilter, cursor?: string): Promise<Page<TimelineItem>> {
    const accountId = /^\d+$/.test(id) ? id : (await this.resolveAccount(id)).id
    return this.timeline(`/api/v1/accounts/${accountId}/statuses`, {
      limit: PAGE,
      max_id: cursor,
      exclude_replies: filter === 'posts' ? true : undefined,
      only_media: filter === 'media' ? true : undefined
    })
  }

  async follow(profile: Profile, on: boolean): Promise<Profile['viewer']> {
    const rel = await this.post<MastoRelationship>(
      `/api/v1/accounts/${profile.id}/${on ? 'follow' : 'unfollow'}`
    )
    return {
      following: rel.following,
      followedBy: rel.followed_by,
      muted: !!rel.muting,
      blocked: !!rel.blocking
    }
  }

  // ---------------------------------------------------------------------------
  // Lists
  // ---------------------------------------------------------------------------

  async lists(): Promise<ListInfo[]> {
    const lists = await this.get<MastoList[]>('/api/v1/lists')
    return lists.map((l) => ({
      key: `mastodon:list:${l.id}`,
      network: 'mastodon' as const,
      id: l.id,
      name: l.title,
      kind: 'list' as const
    }))
  }

  listTimeline(list: ListInfo, cursor?: string): Promise<Page<TimelineItem>> {
    return this.timeline(`/api/v1/timelines/list/${list.id}`, { limit: PAGE, max_id: cursor })
  }

  // ---------------------------------------------------------------------------
  // Direct messages (Mastodon "conversations")
  // ---------------------------------------------------------------------------

  /** Leading @mentions of conversation participants are an artifact of Mastodon DMs: hide them. */
  private stripParticipantMentions(text: RichText, conv: MastoConversation | undefined): RichText {
    const ids = new Set<string>([this.meId])
    const handles = new Set<string>([this.me.handle.toLowerCase()])
    for (const a of conv?.accounts ?? []) {
      ids.add(a.id)
      handles.add(fullHandle(a.acct, this.domain).toLowerCase())
    }
    let i = 0
    while (i < text.length) {
      const seg = text[i]
      if (seg.t === 'mention' && ((seg.id && ids.has(seg.id)) || handles.has(seg.handle.toLowerCase()))) i++
      else if (seg.t === 'text' && seg.text.trim() === '') i++
      else break
    }
    const rest = text.slice(i)
    const first = rest[0]
    if (first && first.t === 'text') rest[0] = { t: 'text', text: first.text.replace(/^\s+/, '') }
    return rest.filter((s) => s.t !== 'text' || s.text.length > 0)
  }

  private statusText(s: MastoStatus, conv: MastoConversation | undefined): RichText {
    const emojis = s.emojis?.map((e) => ({ shortcode: e.shortcode, url: e.url }))
    const rt = htmlToRichText(s.content, { mentions: s.mentions, emojis })
    return this.stripParticipantMentions(rt, conv)
  }

  private toConversation(c: MastoConversation): Conversation {
    this.convCache.set(c.id, c)
    const last = c.last_status
    return {
      key: `mastodon:conv:${c.id}`,
      network: 'mastodon',
      id: c.id,
      members: c.accounts.map((a) => this.author(a)),
      lastMessage: last
        ? {
            text: richTextToPlain(this.statusText(last, c)),
            createdAt: last.created_at,
            fromMe: last.account.id === this.meId
          }
        : undefined,
      unread: c.unread ? 1 : 0
    }
  }

  async conversations(cursor?: string): Promise<Page<Conversation>> {
    const res = await this.req<MastoConversation[]>('/api/v1/conversations', {
      query: { limit: 20, max_id: cursor }
    })
    return { items: res.data.map((c) => this.toConversation(c)), cursor: nextCursor(res.headers) }
  }

  /** Cached conversation, or refetched by walking the conversations list. */
  private async conversation(id: string, forceRefresh = false): Promise<MastoConversation> {
    const cached = this.convCache.get(id)
    if (cached && !forceRefresh) return cached
    let cursor: string | undefined
    for (let page = 0; page < 5; page++) {
      const res = await this.req<MastoConversation[]>('/api/v1/conversations', {
        query: { limit: 40, max_id: cursor }
      })
      for (const c of res.data) this.convCache.set(c.id, c)
      const hit = res.data.find((c) => c.id === id)
      if (hit) return hit
      cursor = nextCursor(res.headers)
      if (!cursor) break
    }
    if (cached) return cached
    throw new MastodonError('Conversa não encontrada.', 404)
  }

  private toMessage(s: MastoStatus, conv: MastoConversation | undefined): Message {
    return {
      key: `mastodon:msg:${s.id}`,
      id: s.id,
      text: this.statusText(s, conv),
      createdAt: s.created_at,
      sender: this.author(s.account),
      fromMe: s.account.id === this.meId
    }
  }

  async messages(conversationId: string, _cursor?: string): Promise<Page<Message>> {
    const conv = await this.conversation(conversationId, true)
    const last = conv.last_status
    if (!last) return { items: [] }

    const context = await this.get<MastoContext>(`/api/v1/statuses/${last.id}/context`)
    const all = [...context.ancestors, last, ...context.descendants]
    const seen = new Set<string>()
    const messages = all
      .filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)))
      .map((s) => this.toMessage(s, conv))
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
    return { items: messages }
  }

  async sendMessage(conversationId: string, text: string): Promise<Message> {
    const conv = await this.conversation(conversationId)
    const mentions = conv.accounts
      .filter((a) => a.id !== this.meId)
      .map((a) => `@${a.acct}`)
      .join(' ')
    const body = mentions ? `${mentions} ${text}` : text

    const created = await this.req<MastoStatus>('/api/v1/statuses', {
      method: 'POST',
      idempotencyKey: newKey(),
      json: {
        status: body,
        visibility: 'direct',
        in_reply_to_id: conv.last_status?.id
      }
    }).then((r) => r.data)

    // Keep the cache coherent so the next message threads under this one.
    this.convCache.set(conv.id, { ...conv, last_status: created, unread: false })
    return this.toMessage(created, conv)
  }

  async markConversationRead(conversationId: string): Promise<void> {
    await this.post<MastoConversation>(`/api/v1/conversations/${conversationId}/read`)
    const cached = this.convCache.get(conversationId)
    if (cached) this.convCache.set(conversationId, { ...cached, unread: false })
  }
}
