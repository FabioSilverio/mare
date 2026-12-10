/**
 * Minimal raw Mastodon REST API payload types — only the fields Maré reads.
 * These never leave the `lib/mastodon` folder; everything is normalized into `lib/types.ts`.
 */

export interface MastoEmoji {
  shortcode: string
  url: string
  static_url?: string
  visible_in_picker?: boolean
}

export interface MastoField {
  name: string
  value: string
  verified_at: string | null
}

export interface MastoAccount {
  id: string
  username: string
  acct: string
  url: string
  display_name: string
  note: string
  avatar: string
  avatar_static?: string
  header: string
  header_static?: string
  locked?: boolean
  bot?: boolean
  created_at: string
  followers_count: number
  following_count: number
  statuses_count: number
  emojis?: MastoEmoji[]
  fields?: MastoField[]
}

export interface MastoMention {
  id: string
  username: string
  url: string
  acct: string
}

export interface MastoMediaMetaSize {
  width?: number
  height?: number
}

export interface MastoMedia {
  id: string
  type: 'image' | 'video' | 'gifv' | 'audio' | 'unknown'
  url: string | null
  preview_url: string | null
  remote_url?: string | null
  description: string | null
  meta?: {
    original?: MastoMediaMetaSize
    small?: MastoMediaMetaSize
  } | null
}

export interface MastoCard {
  url: string
  title: string
  description: string
  image: string | null
  type?: string
  provider_name?: string
}

export interface MastoPollOption {
  title: string
  votes_count: number | null
}

export interface MastoPoll {
  id: string
  expires_at: string | null
  expired: boolean
  multiple: boolean
  votes_count: number
  voters_count?: number | null
  options: MastoPollOption[]
  voted?: boolean
  own_votes?: number[] | null
}

/** Mastodon 4.5+ quote post wrapper. */
export interface MastoQuote {
  state: string
  quoted_status?: MastoStatus | null
  quoted_status_id?: string | null
}

export interface MastoFilterResult {
  filter: { title: string; filter_action: string }
}

export interface MastoStatus {
  id: string
  uri: string
  url: string | null
  created_at: string
  account: MastoAccount
  content: string
  visibility: string
  sensitive: boolean
  spoiler_text: string
  in_reply_to_id: string | null
  in_reply_to_account_id: string | null
  reblog: MastoStatus | null
  quote?: MastoQuote | null
  mentions: MastoMention[]
  emojis?: MastoEmoji[]
  media_attachments: MastoMedia[]
  card: MastoCard | null
  poll: MastoPoll | null
  application?: { name: string; website?: string | null } | null
  replies_count: number
  reblogs_count: number
  favourites_count: number
  quotes_count?: number
  favourited?: boolean
  reblogged?: boolean
  bookmarked?: boolean
  filtered?: MastoFilterResult[]
}

export interface MastoNotification {
  id: string
  type: string
  created_at: string
  account: MastoAccount
  status?: MastoStatus | null
}

export interface MastoUnreadCount {
  count: number
}

export interface MastoRelationship {
  id: string
  following: boolean
  followed_by: boolean
  requested?: boolean
  muting?: boolean
  blocking?: boolean
}

export interface MastoList {
  id: string
  title: string
}

export interface MastoConversation {
  id: string
  unread: boolean
  accounts: MastoAccount[]
  last_status: MastoStatus | null
}

export interface MastoContext {
  ancestors: MastoStatus[]
  descendants: MastoStatus[]
}

export interface MastoInstance {
  domain?: string
  version?: string
  configuration?: {
    statuses?: {
      max_characters?: number
      max_media_attachments?: number
      characters_reserved_per_url?: number
    }
    media_attachments?: {
      supported_mime_types?: string[]
      image_size_limit?: number
      image_matrix_limit?: number
      video_size_limit?: number
      video_frame_rate_limit?: number
      video_matrix_limit?: number
    }
    polls?: {
      max_options?: number
      max_characters_per_option?: number
      min_expiration?: number
      max_expiration?: number
    }
  }
}

export interface MastoMarker {
  last_read_id: string
  version: number
  updated_at: string
}

export interface MastoMarkers {
  home?: MastoMarker
  notifications?: MastoMarker
}

export interface MastoSearchResults {
  accounts: MastoAccount[]
  statuses: MastoStatus[]
  hashtags: { name: string; url: string }[]
}

export interface MastoApp {
  client_id: string
  client_secret: string
}

export interface MastoToken {
  access_token: string
  token_type: string
  scope: string
}
