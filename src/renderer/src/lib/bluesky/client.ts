import {
  AppBskyEmbedExternal,
  AppBskyEmbedGallery,
  AppBskyEmbedImages,
  AppBskyEmbedRecord,
  AppBskyEmbedRecordWithMedia,
  AppBskyEmbedVideo,
  AppBskyFeedDefs,
  AppBskyFeedPost,
  AtUri,
  BlobRef,
  jsonToLex,
  RichText as BskyRichText,
  type AppBskyActorDefs,
  type AppBskyNotificationListNotifications,
  type AppBskyRichtextFacet,
  type AtpAgent,
  type ChatBskyConvoDefs,
  type ComAtprotoLabelDefs
} from '@atproto/api'
import type {
  AppNotification,
  Author,
  AuthorFeedFilter,
  Conversation,
  LinkCard,
  ListInfo,
  Media,
  Message,
  NotificationKind,
  Page,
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
import { domainOf, imageDimensions, prepareImage, videoDimensions } from '../media'

const DISCOVER_FEED = 'at://did:plc:z72i7hdynmk6r22z27h6tvur/app.bsky.feed.generator/whats-hot'
const IMAGE_MAX_BYTES = 976_000
const MOD_MEDIA_LABELS: Record<string, string> = {
  porn: 'Conteúdo adulto',
  sexual: 'Conteúdo sexual',
  nudity: 'Nudez',
  'graphic-media': 'Conteúdo explícito',
  gore: 'Conteúdo violento'
}

type ProfileBasic = Pick<AppBskyActorDefs.ProfileViewBasic, 'did' | 'handle' | 'displayName' | 'avatar'>

/* ---------------- normalization ---------------- */

export function bskyAuthor(p: ProfileBasic): Author {
  return {
    network: 'bluesky',
    id: p.did,
    handle: p.handle,
    displayName: p.displayName?.trim() || p.handle,
    avatar: p.avatar,
    url: `https://bsky.app/profile/${p.handle}`
  }
}

export function bskyRichText(text: string, facets?: AppBskyRichtextFacet.Main[]): RichText {
  const rt = new BskyRichText({ text, facets })
  if (!facets?.length) rt.detectFacetsWithoutResolution()
  const out: RichText = []
  for (const seg of rt.segments()) {
    if (seg.link) out.push({ t: 'link', text: seg.text, href: seg.link.uri })
    else if (seg.mention)
      out.push({ t: 'mention', text: seg.text, network: 'bluesky', handle: seg.text.replace(/^@/, ''), id: seg.mention.did })
    else if (seg.tag) out.push({ t: 'tag', text: seg.text, tag: seg.tag.tag })
    else out.push({ t: 'text', text: seg.text })
  }
  return out
}

function postUrl(uri: string, handle: string): string {
  const u = new AtUri(uri)
  return `https://bsky.app/profile/${handle}/post/${u.rkey}`
}

function moderation(labels?: ComAtprotoLabelDefs.Label[]): Post['sensitive'] {
  if (!labels?.length) return undefined
  for (const l of labels) {
    if (l.neg) continue
    if (MOD_MEDIA_LABELS[l.val]) return { warning: MOD_MEDIA_LABELS[l.val], mediaOnly: true }
    if (l.val === '!warn') return { warning: 'Aviso de conteúdo', mediaOnly: false }
  }
  return undefined
}

function mediaFromEmbed(raw: unknown): { media: Media[]; card?: LinkCard } {
  const media: Media[] = []
  let card: LinkCard | undefined
  // The generated guards narrow poorly from `unknown`; check, then view through the real type.
  const embed = raw as { $type?: string } | undefined
  if (AppBskyEmbedImages.isView(embed)) {
    const v = embed as unknown as AppBskyEmbedImages.View
    for (const img of v.images)
      media.push({
        kind: 'image',
        url: img.fullsize,
        thumb: img.thumb,
        alt: img.alt,
        width: img.aspectRatio?.width,
        height: img.aspectRatio?.height
      })
  } else if (AppBskyEmbedGallery.isView(embed)) {
    for (const img of (embed as unknown as AppBskyEmbedGallery.View).items)
      if (AppBskyEmbedGallery.isViewImage(img))
        media.push({
          kind: 'image',
          url: img.fullsize,
          thumb: img.thumbnail,
          alt: img.alt,
          width: img.aspectRatio?.width,
          height: img.aspectRatio?.height
        })
  } else if (AppBskyEmbedVideo.isView(embed)) {
    const v = embed as unknown as AppBskyEmbedVideo.View
    media.push({
      kind: 'video',
      url: v.playlist,
      hls: true,
      thumb: v.thumbnail,
      alt: v.alt ?? '',
      width: v.aspectRatio?.width,
      height: v.aspectRatio?.height
    })
  } else if (AppBskyEmbedExternal.isView(embed)) {
    const e = (embed as unknown as AppBskyEmbedExternal.View).external
    card = { url: e.uri, title: e.title, description: e.description, image: e.thumb, domain: domainOf(e.uri) }
  }
  return { media, card }
}

function quoteFromRecordView(rec: AppBskyEmbedRecord.View['record']): Post['quote'] {
  if (AppBskyEmbedRecord.isViewRecord(rec)) {
    const value = rec.value as AppBskyFeedPost.Record
    const inner = rec.embeds?.[0]
    const { media, card } = mediaFromEmbed(
      AppBskyEmbedRecordWithMedia.isView(inner) ? inner.media : inner
    )
    const author = bskyAuthor(rec.author)
    return {
      key: `bluesky:${rec.uri}`,
      network: 'bluesky',
      id: rec.uri,
      cid: rec.cid,
      url: postUrl(rec.uri, rec.author.handle),
      author,
      createdAt: value.createdAt ?? rec.indexedAt,
      text: bskyRichText(value.text ?? '', value.facets),
      plainText: value.text ?? '',
      media,
      card,
      replyCount: rec.replyCount ?? 0,
      repostCount: rec.repostCount ?? 0,
      likeCount: rec.likeCount ?? 0,
      quoteCount: rec.quoteCount,
      viewer: { liked: false, reposted: false },
      sensitive: moderation(rec.labels)
    }
  }
  if (AppBskyEmbedRecord.isViewNotFound(rec)) return { unavailable: true, reason: 'Post apagado' }
  if (AppBskyEmbedRecord.isViewBlocked(rec)) return { unavailable: true, reason: 'Post bloqueado' }
  if (AppBskyEmbedRecord.isViewDetached(rec)) return { unavailable: true, reason: 'Citação removida pelo autor' }
  return undefined // feed generators, lists, starter packs: not rendered as quotes
}

export function bskyPost(p: AppBskyFeedDefs.PostView): Post {
  const record = p.record as AppBskyFeedPost.Record & { via?: unknown }
  let media: Media[] = []
  let card: LinkCard | undefined
  let quote: Post['quote']
  const embed = p.embed
  if (AppBskyEmbedRecord.isView(embed)) {
    quote = quoteFromRecordView(embed.record)
  } else if (AppBskyEmbedRecordWithMedia.isView(embed)) {
    quote = quoteFromRecordView(embed.record.record)
    ;({ media, card } = mediaFromEmbed(embed.media))
  } else {
    ;({ media, card } = mediaFromEmbed(embed))
  }
  const viewer: PostViewer = {
    liked: !!p.viewer?.like,
    reposted: !!p.viewer?.repost,
    likeRef: p.viewer?.like,
    repostRef: p.viewer?.repost,
    bookmarked: !!p.viewer?.bookmarked
  }
  const reply = record.reply
  return {
    key: `bluesky:${p.uri}`,
    network: 'bluesky',
    id: p.uri,
    cid: p.cid,
    url: postUrl(p.uri, p.author.handle),
    author: bskyAuthor(p.author),
    createdAt: record.createdAt ?? p.indexedAt,
    text: bskyRichText(record.text ?? '', record.facets),
    plainText: record.text ?? '',
    media,
    card,
    quote,
    replyCount: p.replyCount ?? 0,
    repostCount: p.repostCount ?? 0,
    likeCount: p.likeCount ?? 0,
    quoteCount: p.quoteCount,
    viewer,
    reply: reply
      ? { parentId: reply.parent.uri, parentCid: reply.parent.cid, rootId: reply.root.uri, rootCid: reply.root.cid }
      : undefined,
    sensitive: moderation([...(p.labels ?? [])]),
    via: typeof record.via === 'string' ? record.via : undefined
  }
}

function sortTime(post: AppBskyFeedDefs.PostView): string {
  const created = (post.record as AppBskyFeedPost.Record).createdAt
  // Backdated or future-dated records shouldn't jump around the merged timeline.
  if (!created) return post.indexedAt
  return created < post.indexedAt ? created : post.indexedAt
}

export function bskyFeedItem(item: AppBskyFeedDefs.FeedViewPost): TimelineItem {
  const post = bskyPost(item.post)
  let repostedBy: Author | undefined
  let sortAt = sortTime(item.post)
  let key = post.key
  if (AppBskyFeedDefs.isReasonRepost(item.reason)) {
    repostedBy = bskyAuthor(item.reason.by)
    sortAt = item.reason.indexedAt
    key = `bluesky:repost:${item.reason.by.did}:${item.post.uri}`
  }
  let parent: Post | undefined
  if (item.reply && AppBskyFeedDefs.isPostView(item.reply.parent)) {
    parent = bskyPost(item.reply.parent)
    if (post.reply) post.reply.parentAuthorHandle = parent.author.handle
  }
  return { key, post, repostedBy, sortAt, parent }
}

/* ---------------- client ---------------- */

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

export class BlueskyClient implements SocialClient {
  readonly network = 'bluesky' as const
  readonly charLimit = 300
  readonly guest: boolean
  me: Author

  constructor(
    readonly agent: AtpAgent,
    me: Author,
    guest = false
  ) {
    this.me = me
    this.guest = guest
  }

  static async create(agent: AtpAgent): Promise<BlueskyClient> {
    const did = agent.session!.did
    const { data } = await agent.getProfile({ actor: did })
    return new BlueskyClient(agent, bskyAuthor(data))
  }

  static guestClient(agent: AtpAgent): BlueskyClient {
    return new BlueskyClient(
      agent,
      { network: 'bluesky', id: 'guest', handle: 'visitante', displayName: 'Visitante' },
      true
    )
  }

  private requireAuth() {
    if (this.guest) throw new Error('Entre na sua conta do Bluesky para fazer isso.')
  }

  private get chat() {
    return this.agent.withProxy('bsky_chat', 'did:web:api.bsky.chat')
  }

  /** JWT for inter-service auth (read-position sync server). */
  async serviceToken(aud: string, lxm: string): Promise<string> {
    this.requireAuth()
    const { data } = await this.agent.com.atproto.server.getServiceAuth({
      aud,
      lxm,
      exp: Math.floor(Date.now() / 1000) + 120
    })
    return data.token
  }

  async homeTimeline(cursor?: string): Promise<Page<TimelineItem>> {
    if (this.guest) {
      const { data } = await this.agent.app.bsky.feed.getFeed({ feed: DISCOVER_FEED, cursor, limit: 40 })
      return { items: data.feed.map(bskyFeedItem), cursor: data.cursor }
    }
    const { data } = await this.agent.getTimeline({ cursor, limit: 100 })
    return { items: data.feed.map(bskyFeedItem), cursor: data.cursor }
  }

  async getPost(postId: string): Promise<Post> {
    const { data } = await this.agent.getPosts({ uris: [postId] })
    if (!data.posts[0]) throw new Error('Post não encontrado.')
    return bskyPost(data.posts[0])
  }

  async thread(postId: string): Promise<ThreadData> {
    const { data } = await this.agent.getPostThread({ uri: postId, depth: 8, parentHeight: 40 })
    const t = data.thread
    if (!AppBskyFeedDefs.isThreadViewPost(t)) {
      throw new Error(AppBskyFeedDefs.isBlockedPost(t) ? 'Post bloqueado.' : 'Post não encontrado.')
    }
    const ancestors: Post[] = []
    let parent = t.parent
    while (parent && AppBskyFeedDefs.isThreadViewPost(parent)) {
      ancestors.unshift(bskyPost(parent.post))
      parent = parent.parent
    }
    const focus = bskyPost(t.post)
    const opDid = focus.author.id
    const build = (node: AppBskyFeedDefs.ThreadViewPost): ThreadNode => {
      const replies = (node.replies ?? [])
        .filter(AppBskyFeedDefs.isThreadViewPost)
        .map(build)
        .sort((a, b) => {
          const ao = a.post.author.id === opDid ? 1 : 0
          const bo = b.post.author.id === opDid ? 1 : 0
          if (ao !== bo) return bo - ao
          return b.post.likeCount - a.post.likeCount || a.post.createdAt.localeCompare(b.post.createdAt)
        })
      const reported = node.post.replyCount ?? 0
      return {
        post: bskyPost(node.post),
        replies,
        hiddenReplies: node.replies === undefined && reported > 0 ? reported : undefined
      }
    }
    const root = build(t)
    return { ancestors, focus, replies: root.replies }
  }

  async like(post: Post, on: boolean): Promise<PostViewer> {
    this.requireAuth()
    if (on) {
      const r = await this.agent.like(post.id, post.cid!)
      return { ...post.viewer, liked: true, likeRef: r.uri }
    }
    if (post.viewer.likeRef) await this.agent.deleteLike(post.viewer.likeRef)
    return { ...post.viewer, liked: false, likeRef: undefined }
  }

  async repost(post: Post, on: boolean): Promise<PostViewer> {
    this.requireAuth()
    if (on) {
      const r = await this.agent.repost(post.id, post.cid!)
      return { ...post.viewer, reposted: true, repostRef: r.uri }
    }
    if (post.viewer.repostRef) await this.agent.deleteRepost(post.viewer.repostRef)
    return { ...post.viewer, reposted: false, repostRef: undefined }
  }

  async bookmark(post: Post, on: boolean): Promise<PostViewer> {
    this.requireAuth()
    if (on) await this.agent.app.bsky.bookmark.createBookmark({ uri: post.id, cid: post.cid! })
    else await this.agent.app.bsky.bookmark.deleteBookmark({ uri: post.id })
    return { ...post.viewer, bookmarked: on }
  }

  async bookmarks(cursor?: string): Promise<Page<TimelineItem>> {
    this.requireAuth()
    const { data } = await this.agent.app.bsky.bookmark.getBookmarks({ cursor, limit: 40 })
    const items: TimelineItem[] = []
    for (const b of data.bookmarks) {
      if (!AppBskyFeedDefs.isPostView(b.item)) continue // deleted or blocked
      const post = bskyPost(b.item as AppBskyFeedDefs.PostView)
      post.viewer.bookmarked = true
      // Sorted by when it was saved, so the newest saves come first.
      items.push({ key: `bluesky:saved:${post.id}`, post, sortAt: b.createdAt ?? post.createdAt })
    }
    return { items, cursor: data.cursor }
  }

  async deletePost(post: Post): Promise<void> {
    this.requireAuth()
    await this.agent.deletePost(post.id)
  }

  async publish(draft: PostDraft): Promise<Post | void> {
    this.requireAuth()
    let text = draft.text
    if (draft.quote && draft.quote.network !== 'bluesky') text = `${text.trimEnd()}\n${draft.quote.url}`
    const rt = new BskyRichText({ text })
    await rt.detectFacets(this.agent)

    let mediaEmbed:
      | AppBskyEmbedImages.Main
      | AppBskyEmbedVideo.Main
      | AppBskyEmbedExternal.Main
      | undefined
    let images = draft.media.filter((m) => m.kind === 'image')
    const video = draft.media.find((m) => m.kind === 'video')
    const gif = draft.media.find((m) => m.kind === 'gif')
    if (video || gif) {
      const file = (video ?? gif)!
      try {
        // Bluesky has no animated images: GIFs go through the video service like videos do.
        const blob = await this.uploadVideo(file.file, file.file.name || 'video.mp4')
        const dims = video ? await videoDimensions(file.file) : await imageDimensions(file.file)
        mediaEmbed = {
          $type: 'app.bsky.embed.video',
          video: blob,
          alt: file.alt || undefined,
          aspectRatio: dims && dims.width && dims.height ? dims : undefined
        }
      } catch (err) {
        if (video) throw err
        images = [gif!] // GIF rejected by the video service: post its first frame instead.
      }
    }
    if (!mediaEmbed && images.length) {
      const uploaded = []
      for (const img of images.slice(0, 4)) {
        const prepared = await prepareImage(img.file, IMAGE_MAX_BYTES)
        const { data } = await this.agent.uploadBlob(prepared.blob, { encoding: prepared.mime })
        uploaded.push({
          image: data.blob,
          alt: img.alt,
          aspectRatio: { width: prepared.width, height: prepared.height }
        })
      }
      mediaEmbed = { $type: 'app.bsky.embed.images', images: uploaded }
    } else if (draft.linkCard && !(draft.quote && draft.quote.network === 'bluesky')) {
      const c = draft.linkCard
      let thumb
      if (c.image) {
        try {
          const bytes = await window.mare.fetchBytes(c.image)
          if (bytes) {
            const prepared = await prepareImage(new Blob([bytes.data as BlobPart], { type: bytes.type }), IMAGE_MAX_BYTES, 1200)
            thumb = (await this.agent.uploadBlob(prepared.blob, { encoding: prepared.mime })).data.blob
          }
        } catch {
          /* card without thumbnail */
        }
      }
      mediaEmbed = {
        $type: 'app.bsky.embed.external',
        external: { uri: c.url, title: c.title, description: c.description, thumb }
      }
    }

    let embed = mediaEmbed as AppBskyFeedPost.Record['embed']
    if (draft.quote && draft.quote.network === 'bluesky') {
      const record = { uri: draft.quote.id, cid: draft.quote.cid! }
      if (mediaEmbed && mediaEmbed.$type !== 'app.bsky.embed.external') {
        embed = {
          $type: 'app.bsky.embed.recordWithMedia',
          record: { $type: 'app.bsky.embed.record', record },
          media: mediaEmbed as AppBskyEmbedImages.Main & { $type: 'app.bsky.embed.images' }
        } as AppBskyFeedPost.Record['embed']
      } else {
        embed = { $type: 'app.bsky.embed.record', record }
      }
    }

    let reply: AppBskyFeedPost.ReplyRef | undefined
    if (draft.replyTo && draft.replyTo.network === 'bluesky') {
      const parent = { uri: draft.replyTo.id, cid: draft.replyTo.cid! }
      const root =
        draft.replyTo.reply?.rootId && draft.replyTo.reply.rootCid
          ? { uri: draft.replyTo.reply.rootId, cid: draft.replyTo.reply.rootCid }
          : parent
      reply = { root, parent }
    }

    const res = await this.agent.post({
      $type: 'app.bsky.feed.post',
      text: rt.text,
      facets: rt.facets,
      embed,
      reply,
      langs: draft.language ? [draft.language] : undefined,
      createdAt: new Date().toISOString(),
      via: 'Maré'
    } as AppBskyFeedPost.Record & { via: string })

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.getPost(res.uri)
      } catch {
        await new Promise((r) => setTimeout(r, 600))
      }
    }
  }

  /**
   * Upload through video.bsky.app (transcoded to HLS), authorised with a service token for the
   * user's PDS. Polls the processing job until the final blob is ready.
   */
  private async uploadVideo(file: Blob, name: string): Promise<BlobRef> {
    const did = this.agent.session!.did
    const pdsHost = (this.agent.pdsUrl ?? this.agent.serviceUrl).host
    const { data: auth } = await this.agent.com.atproto.server.getServiceAuth({
      aud: `did:web:${pdsHost}`,
      lxm: 'com.atproto.repo.uploadBlob',
      exp: Math.floor(Date.now() / 1000) + 30 * 60
    })
    const up = await window.mare.bskyVideo({
      path: `/xrpc/app.bsky.video.uploadVideo?did=${encodeURIComponent(did)}&name=${encodeURIComponent(name)}`,
      method: 'POST',
      token: auth.token,
      contentType: file.type || 'video/mp4',
      body: new Uint8Array(await file.arrayBuffer())
    })
    type Job = { jobId?: string; state?: string; error?: string; message?: string; blob?: unknown }
    let job: Job = (up.json?.jobStatus ?? up.json ?? {}) as Job
    // 409 "already_exists" still carries the job id of the earlier identical upload.
    if (!job.jobId) throw new Error(`Falha ao enviar o vídeo: ${up.json?.message ?? up.json?.error ?? up.status}`)
    const deadline = Date.now() + 5 * 60_000
    while (!job.blob) {
      if (job.state === 'JOB_STATE_FAILED') throw new Error(job.error || job.message || 'O Bluesky não conseguiu processar o vídeo.')
      if (Date.now() > deadline) throw new Error('O processamento do vídeo demorou demais.')
      await new Promise((r) => setTimeout(r, 1500))
      const r = await window.mare.bskyVideo({
        path: `/xrpc/app.bsky.video.getJobStatus?jobId=${encodeURIComponent(job.jobId!)}`,
        method: 'GET'
      })
      if (r.json?.jobStatus) job = { ...r.json.jobStatus, jobId: job.jobId }
    }
    const ref = jsonToLex(job.blob)
    if (!(ref instanceof BlobRef)) throw new Error('Resposta inesperada do serviço de vídeo.')
    return ref
  }

  async notifications(cursor?: string): Promise<Page<AppNotification>> {
    this.requireAuth()
    const { data } = await this.agent.listNotifications({ cursor, limit: 40 })
    const needed = new Set<string>()
    for (const n of data.notifications) {
      if (n.reasonSubject?.includes('/app.bsky.feed.post/')) needed.add(n.reasonSubject)
      if (['reply', 'mention', 'quote', 'subscribed-post'].includes(n.reason)) needed.add(n.uri)
    }
    const posts = new Map<string, Post>()
    await Promise.all(
      chunk([...needed], 25).map(async (uris) => {
        const r = await this.agent.getPosts({ uris })
        for (const p of r.data.posts) posts.set(p.uri, bskyPost(p))
      })
    )
    const kindOf = (n: AppBskyNotificationListNotifications.Notification): NotificationKind => {
      switch (n.reason) {
        case 'like':
        case 'like-via-repost':
          return 'like'
        case 'repost':
        case 'repost-via-repost':
          return 'repost'
        case 'follow':
          return 'follow'
        case 'mention':
        case 'subscribed-post':
          return 'mention'
        case 'reply':
          return 'reply'
        case 'quote':
          return 'quote'
        default:
          return 'other'
      }
    }
    const items: AppNotification[] = data.notifications.map((n) => {
      const kind = kindOf(n)
      return {
        key: `bluesky:${n.uri}:${n.reason}`,
        network: 'bluesky',
        kind,
        createdAt: n.indexedAt,
        actor: bskyAuthor(n.author),
        subject: n.reasonSubject ? posts.get(n.reasonSubject) : undefined,
        post: ['reply', 'mention', 'quote'].includes(kind) ? posts.get(n.uri) : undefined,
        read: n.isRead
      }
    })
    return { items, cursor: data.cursor }
  }

  async unreadNotificationCount(): Promise<number> {
    if (this.guest) return 0
    const { data } = await this.agent.countUnreadNotifications()
    return data.count
  }

  async markNotificationsSeen(): Promise<void> {
    if (this.guest) return
    await this.agent.updateSeenNotifications(new Date().toISOString() as `${string}Z`)
  }

  async searchPosts(query: string, cursor?: string): Promise<Page<Post>> {
    // The public AppView refuses unauthenticated post search (403).
    if (this.guest) throw new Error('Entre na sua conta do Bluesky para buscar posts.')
    const { data } = await this.agent.app.bsky.feed.searchPosts({ q: query, cursor, limit: 25 })
    return { items: data.posts.map(bskyPost), cursor: data.cursor }
  }

  async searchPeople(query: string, cursor?: string): Promise<Page<Author>> {
    const { data } = await this.agent.searchActors({ q: query, cursor, limit: 25 })
    return { items: data.actors.map(bskyAuthor), cursor: data.cursor }
  }

  async typeahead(query: string): Promise<Author[]> {
    if (!query) return []
    const { data } = await this.agent.searchActorsTypeahead({ q: query, limit: 8 })
    return data.actors.map(bskyAuthor)
  }

  async profile(id: string): Promise<Profile> {
    const { data: p } = await this.agent.getProfile({ actor: id })
    return {
      ...bskyAuthor(p),
      banner: p.banner,
      description: bskyRichText(p.description ?? ''),
      followers: p.followersCount ?? 0,
      following: p.followsCount ?? 0,
      posts: p.postsCount ?? 0,
      createdAt: p.createdAt,
      viewer: {
        following: !!p.viewer?.following,
        followRef: p.viewer?.following,
        followedBy: !!p.viewer?.followedBy,
        muted: !!p.viewer?.muted,
        blocked: !!p.viewer?.blocking
      },
      isMe: !this.guest && p.did === this.me.id
    }
  }

  async authorFeed(id: string, filter: AuthorFeedFilter, cursor?: string): Promise<Page<TimelineItem>> {
    const f =
      filter === 'posts' ? 'posts_no_replies' : filter === 'replies' ? 'posts_with_replies' : 'posts_with_media'
    const { data } = await this.agent.getAuthorFeed({ actor: id, filter: f, cursor, limit: 40, includePins: !cursor })
    return { items: data.feed.map(bskyFeedItem), cursor: data.cursor }
  }

  async follow(profile: Profile, on: boolean): Promise<Profile['viewer']> {
    this.requireAuth()
    if (on) {
      const r = await this.agent.follow(profile.id)
      return { ...profile.viewer, following: true, followRef: r.uri }
    }
    if (profile.viewer.followRef) await this.agent.deleteFollow(profile.viewer.followRef)
    return { ...profile.viewer, following: false, followRef: undefined }
  }

  async lists(): Promise<ListInfo[]> {
    if (this.guest) return []
    const out: ListInfo[] = []
    const prefs = await this.agent.getPreferences()
    const saved = prefs.savedFeeds ?? []
    const feedUris = saved.filter((s) => s.type === 'feed').map((s) => s.value)
    if (feedUris.length) {
      const pinned = new Set(saved.filter((s) => s.pinned).map((s) => s.value))
      for (const uris of chunk(feedUris, 25)) {
        const { data } = await this.agent.app.bsky.feed.getFeedGenerators({ feeds: uris })
        for (const g of data.feeds)
          out.push({
            key: `bluesky:${g.uri}`,
            network: 'bluesky',
            id: g.uri,
            name: g.displayName,
            kind: 'feed',
            description: g.description,
            avatar: g.avatar
          })
      }
      out.sort((a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id)))
    }
    const seen = new Set(out.map((l) => l.id))
    const savedLists = saved.filter((s) => s.type === 'list').map((s) => s.value)
    for (const uri of savedLists) {
      if (seen.has(uri)) continue
      try {
        const { data } = await this.agent.app.bsky.graph.getList({ list: uri, limit: 1 })
        out.push({
          key: `bluesky:${uri}`,
          network: 'bluesky',
          id: uri,
          name: data.list.name,
          kind: 'list',
          description: data.list.description,
          avatar: data.list.avatar
        })
        seen.add(uri)
      } catch {
        /* deleted list */
      }
    }
    const { data: own } = await this.agent.app.bsky.graph.getLists({ actor: this.me.id, limit: 50 })
    for (const l of own.lists) {
      if (seen.has(l.uri) || l.purpose !== 'app.bsky.graph.defs#curatelist') continue
      out.push({
        key: `bluesky:${l.uri}`,
        network: 'bluesky',
        id: l.uri,
        name: l.name,
        kind: 'list',
        description: l.description,
        avatar: l.avatar
      })
    }
    return out
  }

  async listTimeline(list: ListInfo, cursor?: string): Promise<Page<TimelineItem>> {
    if (list.kind === 'feed') {
      const { data } = await this.agent.app.bsky.feed.getFeed({ feed: list.id, cursor, limit: 40 })
      return { items: data.feed.map(bskyFeedItem), cursor: data.cursor }
    }
    const { data } = await this.agent.app.bsky.feed.getListFeed({ list: list.id, cursor, limit: 40 })
    return { items: data.feed.map(bskyFeedItem), cursor: data.cursor }
  }

  async conversations(cursor?: string): Promise<Page<Conversation>> {
    this.requireAuth()
    const { data } = await this.chat.chat.bsky.convo.listConvos({ cursor, limit: 30 })
    const items: Conversation[] = data.convos.map((c) => {
      const last = c.lastMessage as ChatBskyConvoDefs.MessageView | undefined
      const isMsg = last && typeof (last as { text?: unknown }).text === 'string'
      return {
        key: `bluesky:convo:${c.id}`,
        network: 'bluesky',
        id: c.id,
        members: c.members.filter((m) => m.did !== this.me.id).map((m) => bskyAuthor(m as ProfileBasic)),
        lastMessage: isMsg
          ? { text: last!.text, createdAt: last!.sentAt, fromMe: last!.sender.did === this.me.id }
          : undefined,
        unread: c.unreadCount
      }
    })
    return { items, cursor: data.cursor }
  }

  async messages(conversationId: string, cursor?: string): Promise<Page<Message>> {
    this.requireAuth()
    const [{ data }, { data: convo }] = await Promise.all([
      this.chat.chat.bsky.convo.getMessages({ convoId: conversationId, cursor, limit: 50 }),
      this.chat.chat.bsky.convo.getConvo({ convoId: conversationId })
    ])
    const members = new Map(convo.convo.members.map((m) => [m.did, bskyAuthor(m as ProfileBasic)]))
    const items: Message[] = []
    for (const m of data.messages) {
      const mv = m as ChatBskyConvoDefs.MessageView
      if (typeof mv.text !== 'string') continue
      items.push(this.toMessage(mv, members))
    }
    items.reverse()
    return { items, cursor: data.cursor }
  }

  private toMessage(mv: ChatBskyConvoDefs.MessageView, members: Map<string, Author>): Message {
    const sender = members.get(mv.sender.did) ?? {
      network: 'bluesky' as const,
      id: mv.sender.did,
      handle: mv.sender.did,
      displayName: mv.sender.did
    }
    return {
      key: `bluesky:msg:${mv.id}`,
      id: mv.id,
      text: bskyRichText(mv.text, mv.facets),
      createdAt: mv.sentAt,
      sender,
      fromMe: mv.sender.did === this.me.id
    }
  }

  async sendMessage(conversationId: string, text: string): Promise<Message> {
    this.requireAuth()
    const rt = new BskyRichText({ text })
    await rt.detectFacets(this.agent)
    const { data } = await this.chat.chat.bsky.convo.sendMessage({
      convoId: conversationId,
      message: { text: rt.text, facets: rt.facets }
    })
    return this.toMessage(data, new Map([[this.me.id, this.me]]))
  }

  async markConversationRead(conversationId: string): Promise<void> {
    if (this.guest) return
    await this.chat.chat.bsky.convo.updateRead({ convoId: conversationId })
  }
}
