/**
 * Network-neutral model shared by the Bluesky and Mastodon clients and every view.
 * Clients normalize their API payloads into these shapes; views never touch raw API types.
 */

export type Network = 'bluesky' | 'mastodon'

export interface CustomEmoji {
  shortcode: string
  url: string
}

export interface Author {
  network: Network
  /** Bluesky DID, or Mastodon account id (local to the signed-in instance). */
  id: string
  /** Bluesky handle (`alice.bsky.social`) or Mastodon acct (`alice@mastodon.social`, always with instance). */
  handle: string
  displayName: string
  avatar?: string
  /** Public web profile URL. */
  url?: string
  emojis?: CustomEmoji[]
  bot?: boolean
}

/** Rich text as a flat list of segments. Line breaks are plain `\n` inside text segments. */
export type Segment =
  | { t: 'text'; text: string }
  | { t: 'link'; text: string; href: string }
  | { t: 'mention'; text: string; network: Network; handle: string; id?: string }
  | { t: 'tag'; text: string; tag: string }
  | { t: 'emoji'; shortcode: string; url: string }

export type RichText = Segment[]

export type Media =
  | { kind: 'image'; url: string; thumb: string; alt: string; width?: number; height?: number }
  | {
      kind: 'video'
      url: string
      /** true when `url` is an HLS playlist (Bluesky). */
      hls?: boolean
      thumb?: string
      alt: string
      width?: number
      height?: number
      /** Mastodon "gifv": autoplay, loop, muted, no controls. */
      gifv?: boolean
    }

export interface LinkCard {
  url: string
  title: string
  description: string
  image?: string
  domain: string
}

export interface PostViewer {
  liked: boolean
  reposted: boolean
  /** Bluesky record URIs needed to undo a like / repost. */
  likeRef?: string
  repostRef?: string
  bookmarked?: boolean
}

export interface Post {
  /** `${network}:${id}`, unique across networks. */
  key: string
  network: Network
  /** Bluesky at:// URI, or Mastodon status id. */
  id: string
  /** Bluesky CID (needed for likes/reposts/replies). */
  cid?: string
  /** Public web URL of the post. */
  url: string
  author: Author
  createdAt: string
  text: RichText
  /** Plain text version (for copy, search highlighting, counting). */
  plainText: string
  media: Media[]
  card?: LinkCard
  quote?: Post | QuoteUnavailable
  replyCount: number
  repostCount: number
  likeCount: number
  quoteCount?: number
  viewer: PostViewer
  /** Set when this post is a reply. */
  reply?: {
    parentId: string
    /** Bluesky thread root (uri + cid) — required to post replies. */
    rootId?: string
    rootCid?: string
    parentCid?: string
    parentAuthorHandle?: string
  }
  /** Content warning / moderation labels. When set, the UI hides text and/or media behind a tap. */
  sensitive?: { warning?: string; mediaOnly: boolean }
  /** Posting client name (Mastodon application, or "Maré"). */
  via?: string
  visibility?: 'public' | 'unlisted' | 'private' | 'direct'
  poll?: Poll
}

export interface Poll {
  id: string
  options: { title: string; votes: number }[]
  totalVotes: number
  expiresAt?: string
  expired: boolean
  multiple: boolean
  voted: boolean
  ownVotes: number[]
}

export interface QuoteUnavailable {
  unavailable: true
  reason: string
}

export function isQuoteUnavailable(q: Post['quote']): q is QuoteUnavailable {
  return !!q && 'unavailable' in q
}

export interface TimelineItem {
  /** Unique per entry (a repost of the same post gets its own key). */
  key: string
  post: Post
  repostedBy?: Author
  /** Timestamp used to merge timelines: repost time, or post createdAt. */
  sortAt: string
  /** Parent post shown as reply context, when the API provides it. */
  parent?: Post
}

export interface Page<T> {
  items: T[]
  /** Opaque cursor for the next (older) page; undefined when exhausted. */
  cursor?: string
}

export interface ThreadNode {
  post: Post
  replies: ThreadNode[]
  /** Replies the API reported but didn't include (load by opening that post's thread). */
  hiddenReplies?: number
}

export interface ThreadData {
  ancestors: Post[]
  focus: Post
  replies: ThreadNode[]
}

export type NotificationKind = 'like' | 'repost' | 'follow' | 'mention' | 'reply' | 'quote' | 'poll' | 'other'

export interface AppNotification {
  key: string
  network: Network
  kind: NotificationKind
  createdAt: string
  actor: Author
  /** The user's own post that was liked / reposted / quoted. */
  subject?: Post
  /** The post that mentions / replies / quotes. */
  post?: Post
  read: boolean
}

export interface Profile extends Author {
  banner?: string
  description: RichText
  followers: number
  following: number
  posts: number
  createdAt?: string
  fields?: { name: string; value: RichText; verified?: boolean }[]
  viewer: {
    following: boolean
    /** Bluesky follow record URI (needed to unfollow). */
    followRef?: string
    followedBy: boolean
    muted?: boolean
    blocked?: boolean
  }
  isMe?: boolean
}

export type AuthorFeedFilter = 'posts' | 'replies' | 'media'

export interface ListInfo {
  key: string
  network: Network
  id: string
  name: string
  kind: 'list' | 'feed'
  description?: string
  avatar?: string
}

export interface Conversation {
  key: string
  network: Network
  id: string
  members: Author[]
  lastMessage?: { text: string; createdAt: string; fromMe: boolean }
  unread: number
}

export interface Message {
  key: string
  id: string
  text: RichText
  createdAt: string
  sender: Author
  fromMe: boolean
}

export interface DraftMedia {
  id: string
  file: File
  kind: 'image' | 'video' | 'gif'
  alt: string
  /** Object URL for previewing in the composer. */
  previewUrl: string
  width?: number
  height?: number
}

export interface PostDraft {
  /** Text already adapted for this network (cross-service mentions mapped). */
  text: string
  media: DraftMedia[]
  replyTo?: Post
  quote?: Post
  linkCard?: { url: string; title: string; description: string; image?: string }
  contentWarning?: string
  language?: string
}

/** A position in the unified home timeline, used for read-position sync. */
export interface ReadPosition {
  /** Key of the topmost timeline entry the user was reading (TimelineItem.key). */
  postKey: string
  /** sortAt of that entry, so the position survives even if the exact post is gone. */
  sortAt: string
  /** Mastodon status id of the nearest Mastodon post at or below the position (for the markers API). */
  mastodonId?: string
  updatedAt: string
  device?: string
}

/** Everything the UI needs from a network. Both clients implement this. */
export interface SocialClient {
  readonly network: Network
  readonly me: Author
  /** Max characters per post on this account. */
  readonly charLimit: number

  homeTimeline(cursor?: string): Promise<Page<TimelineItem>>
  thread(postId: string): Promise<ThreadData>
  getPost(postId: string): Promise<Post>

  like(post: Post, on: boolean): Promise<PostViewer>
  repost(post: Post, on: boolean): Promise<PostViewer>
  /** Private bookmarks ("Salvos"); synced with the network's own apps. */
  bookmark(post: Post, on: boolean): Promise<PostViewer>
  bookmarks(cursor?: string): Promise<Page<TimelineItem>>
  deletePost(post: Post): Promise<void>
  publish(draft: PostDraft): Promise<Post | void>

  notifications(cursor?: string): Promise<Page<AppNotification>>
  unreadNotificationCount(): Promise<number>
  markNotificationsSeen(): Promise<void>

  searchPosts(query: string, cursor?: string): Promise<Page<Post>>
  searchPeople(query: string, cursor?: string): Promise<Page<Author>>
  typeahead(query: string): Promise<Author[]>

  profile(id: string): Promise<Profile>
  authorFeed(id: string, filter: AuthorFeedFilter, cursor?: string): Promise<Page<TimelineItem>>
  follow(profile: Profile, on: boolean): Promise<Profile['viewer']>

  lists(): Promise<ListInfo[]>
  listTimeline(list: ListInfo, cursor?: string): Promise<Page<TimelineItem>>

  conversations(cursor?: string): Promise<Page<Conversation>>
  messages(conversationId: string, cursor?: string): Promise<Page<Message>>
  sendMessage(conversationId: string, text: string): Promise<Message>
  markConversationRead(conversationId: string): Promise<void>
}
