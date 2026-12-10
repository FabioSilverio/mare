/** Mastodon API payload → network-neutral model normalizers. */
import type {
  AppNotification,
  Author,
  CustomEmoji,
  LinkCard,
  Media,
  NotificationKind,
  Poll,
  Post,
  PostViewer,
  Profile,
  QuoteUnavailable,
  TimelineItem
} from '../types'
import type {
  MastoAccount,
  MastoCard,
  MastoEmoji,
  MastoMedia,
  MastoNotification,
  MastoPoll,
  MastoRelationship,
  MastoStatus
} from './api-types'
import { htmlToRichText, richTextToPlain } from './html'

function toEmojis(list: MastoEmoji[] | undefined): CustomEmoji[] | undefined {
  if (!list || list.length === 0) return undefined
  return list.map((e) => ({ shortcode: e.shortcode, url: e.url }))
}

/** Handle always includes the instance: `alice` → `alice@<localDomain>`. */
export function fullHandle(acct: string, localDomain: string): string {
  return acct.includes('@') ? acct : `${acct}@${localDomain}`
}

export function toAuthor(acc: MastoAccount, localDomain: string): Author {
  return {
    network: 'mastodon',
    id: acc.id,
    handle: fullHandle(acc.acct, localDomain),
    displayName: acc.display_name.trim() || acc.username,
    avatar: acc.avatar || undefined,
    url: acc.url,
    emojis: toEmojis(acc.emojis),
    ...(acc.bot ? { bot: true } : {})
  }
}

export function viewerOf(s: MastoStatus): PostViewer {
  return {
    liked: !!s.favourited,
    reposted: !!s.reblogged,
    bookmarked: !!s.bookmarked
  }
}

export function toPoll(p: MastoPoll): Poll {
  return {
    id: p.id,
    options: p.options.map((o) => ({ title: o.title, votes: o.votes_count ?? 0 })),
    totalVotes: p.votes_count,
    expiresAt: p.expires_at ?? undefined,
    expired: p.expired,
    multiple: p.multiple,
    voted: !!p.voted,
    ownVotes: p.own_votes ?? []
  }
}

function toMedia(m: MastoMedia): Media | undefined {
  const full = m.url ?? m.remote_url ?? m.preview_url
  if (!full) return undefined
  const original = m.meta?.original
  const dims = {
    ...(original?.width ? { width: original.width } : {}),
    ...(original?.height ? { height: original.height } : {})
  }
  const alt = m.description ?? ''
  switch (m.type) {
    case 'image':
      return { kind: 'image', url: full, thumb: m.preview_url ?? full, alt, ...dims }
    case 'gifv':
      return { kind: 'video', url: full, thumb: m.preview_url ?? undefined, alt, gifv: true, ...dims }
    case 'video':
    case 'audio':
      return { kind: 'video', url: full, thumb: m.preview_url ?? undefined, alt, ...dims }
    default:
      return undefined
  }
}

function toCard(c: MastoCard): LinkCard | undefined {
  if (!c.url || (!c.title && !c.description)) return undefined
  let domain = ''
  try {
    domain = new URL(c.url).hostname.replace(/^www\./, '')
  } catch {
    domain = c.provider_name ?? ''
  }
  return {
    url: c.url,
    title: c.title,
    description: c.description,
    image: c.image ?? undefined,
    domain
  }
}

function quoteReason(state: string): string {
  switch (state) {
    case 'pending':
      return 'A citação aguarda aprovação do autor.'
    case 'rejected':
      return 'O autor recusou esta citação.'
    case 'revoked':
      return 'O autor removeu a citação.'
    case 'deleted':
      return 'A publicação citada foi apagada.'
    case 'unauthorized':
      return 'Você não tem permissão para ver a publicação citada.'
    case 'blocked_account':
    case 'blocked_domain':
    case 'muted_account':
      return 'A publicação citada é de uma conta ou domínio que você bloqueou ou silenciou.'
    default:
      return 'A publicação citada não está disponível.'
  }
}

function normalizeQuote(s: MastoStatus, localDomain: string, depth: number): Post | QuoteUnavailable | undefined {
  const q = s.quote
  if (!q) return undefined
  if (q.state === 'accepted' && q.quoted_status) {
    // Never recurse more than one extra level; Mastodon does not nest quotes anyway.
    return toPost(q.quoted_status, localDomain, depth + 1)
  }
  return { unavailable: true, reason: quoteReason(q.state) }
}

export function toPost(s: MastoStatus, localDomain: string, depth = 0): Post {
  const hasQuote = !!s.quote
  const emojis = toEmojis(s.emojis)
  const text = htmlToRichText(s.content, { mentions: s.mentions, emojis, hasQuote })

  const media: Media[] = []
  for (const m of s.media_attachments ?? []) {
    const n = toMedia(m)
    if (n) media.push(n)
  }

  const author = toAuthor(s.account, localDomain)

  let reply: Post['reply']
  if (s.in_reply_to_id) {
    let parentAuthorHandle: string | undefined
    if (s.in_reply_to_account_id) {
      if (s.in_reply_to_account_id === s.account.id) {
        parentAuthorHandle = author.handle
      } else {
        const m = s.mentions.find((x) => x.id === s.in_reply_to_account_id)
        if (m) parentAuthorHandle = fullHandle(m.acct, localDomain)
      }
    }
    reply = { parentId: s.in_reply_to_id, ...(parentAuthorHandle ? { parentAuthorHandle } : {}) }
  }

  const spoiler = s.spoiler_text?.trim()
  let sensitive: Post['sensitive']
  if (spoiler) {
    sensitive = { warning: spoiler, mediaOnly: false }
  } else if (s.filtered && s.filtered.length > 0) {
    const titles = s.filtered.map((f) => f.filter.title).join(', ')
    sensitive = { warning: `Filtrado: ${titles}`, mediaOnly: false }
  } else if (s.sensitive && media.length > 0) {
    sensitive = { mediaOnly: true }
  }

  const visibility = (['public', 'unlisted', 'private', 'direct'] as const).find((v) => v === s.visibility)

  return {
    key: `mastodon:${s.id}`,
    network: 'mastodon',
    id: s.id,
    url: s.url ?? s.uri,
    author,
    createdAt: s.created_at,
    text,
    plainText: richTextToPlain(text),
    media,
    card: s.card ? toCard(s.card) : undefined,
    quote: depth < 2 ? normalizeQuote(s, localDomain, depth) : undefined,
    replyCount: s.replies_count ?? 0,
    repostCount: s.reblogs_count ?? 0,
    likeCount: s.favourites_count ?? 0,
    ...(s.quotes_count !== undefined ? { quoteCount: s.quotes_count } : {}),
    viewer: viewerOf(s),
    reply,
    sensitive,
    via: s.application?.name || undefined,
    visibility,
    poll: s.poll ? toPoll(s.poll) : undefined
  }
}

export function toTimelineItem(s: MastoStatus, localDomain: string): TimelineItem {
  if (s.reblog) {
    return {
      key: `mastodon:${s.id}`,
      post: toPost(s.reblog, localDomain),
      repostedBy: toAuthor(s.account, localDomain),
      sortAt: s.created_at
    }
  }
  return {
    key: `mastodon:${s.id}`,
    post: toPost(s, localDomain),
    sortAt: s.created_at
  }
}

export function toProfile(
  acc: MastoAccount,
  rel: MastoRelationship | undefined,
  meId: string,
  localDomain: string
): Profile {
  const emojis = toEmojis(acc.emojis)
  const header = acc.header && !acc.header.includes('missing.png') ? acc.header : undefined
  return {
    ...toAuthor(acc, localDomain),
    banner: header,
    description: htmlToRichText(acc.note, { emojis }),
    followers: acc.followers_count,
    following: acc.following_count,
    posts: acc.statuses_count,
    createdAt: acc.created_at,
    fields: (acc.fields ?? []).map((f) => ({
      name: f.name,
      value: htmlToRichText(f.value, { emojis }),
      verified: !!f.verified_at
    })),
    viewer: {
      following: !!rel?.following,
      followedBy: !!rel?.followed_by,
      muted: !!rel?.muting,
      blocked: !!rel?.blocking
    },
    isMe: acc.id === meId
  }
}

function notificationKind(n: MastoNotification): NotificationKind {
  switch (n.type) {
    case 'favourite':
      return 'like'
    case 'reblog':
      return 'repost'
    case 'follow':
      return 'follow'
    case 'mention':
      return n.status?.in_reply_to_id ? 'reply' : 'mention'
    case 'quote':
      return 'quote'
    case 'poll':
      return 'poll'
    default:
      return 'other'
  }
}

export function toNotification(n: MastoNotification, read: boolean, localDomain: string): AppNotification {
  const kind = notificationKind(n)
  const status = n.status ?? undefined
  const out: AppNotification = {
    key: `mastodon:notif:${n.id}`,
    network: 'mastodon',
    kind,
    createdAt: n.created_at,
    actor: toAuthor(n.account, localDomain),
    read
  }
  if (!status) return out

  switch (kind) {
    case 'like':
    case 'repost':
    case 'poll':
      out.subject = toPost(status, localDomain)
      break
    case 'quote': {
      out.post = toPost(status, localDomain)
      const quoted = status.quote?.state === 'accepted' ? status.quote.quoted_status : undefined
      if (quoted) out.subject = toPost(quoted, localDomain)
      break
    }
    case 'mention':
    case 'reply':
    case 'other':
      out.post = toPost(status, localDomain)
      break
    case 'follow':
      break
  }
  return out
}
