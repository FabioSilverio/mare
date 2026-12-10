import type { Author, Network } from './types'

/** Grapheme count (Bluesky counts graphemes, 300 max). */
const segmenter = new Intl.Segmenter('pt-BR', { granularity: 'grapheme' })
export function graphemeLength(text: string): number {
  let n = 0
  for (const _ of segmenter.segment(text)) n++
  return n
}

const URL_RE = /https?:\/\/[^\s<>"']+/g
const MASTO_MENTION_RE = /(^|[^\w@])@([a-zA-Z0-9_.-]+)@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g

/** Mastodon counting: every URL = 23 chars, remote mentions count only the username. */
export function mastodonLength(text: string): number {
  const t = text.replace(URL_RE, 'x'.repeat(23)).replace(MASTO_MENTION_RE, (_m, pre, user) => `${pre}@${user}`)
  return [...t].length
}

export function lengthFor(network: Network, text: string): number {
  return network === 'bluesky' ? graphemeLength(text) : mastodonLength(text)
}

/**
 * A mention inserted from autocomplete. We remember how to address the same person on the
 * other network through the Bridgy Fed bridge, so crossposts keep working mentions.
 */
export interface MentionToken {
  token: string
  bluesky: string
  mastodon: string
}

export function mentionTokenFor(author: Author): MentionToken {
  if (author.network === 'bluesky') {
    return {
      token: `@${author.handle}`,
      bluesky: `@${author.handle}`,
      mastodon: `@${author.handle}@bsky.brid.gy`
    }
  }
  const [user, domain] = author.handle.split('@')
  return {
    token: `@${author.handle}`,
    bluesky: `@${user}.${domain}.ap.brid.gy`,
    mastodon: `@${author.handle}`
  }
}

/** Produce the text for one network, rewriting known cross-network mentions. */
export function textForNetwork(text: string, network: Network, tokens: MentionToken[]): string {
  if (!tokens.length) return text
  // Longest tokens first so "@a.bsky.social" doesn't clobber "@a.bsky.social.extra".
  const sorted = [...tokens].sort((a, b) => b.token.length - a.token.length)
  // Not preceded by a word char (no rewriting inside "foo@alice.bsky.social"),
  // not followed by more handle characters (no rewriting a prefix of a longer handle).
  const alternatives = sorted.map((t) => t.token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  const pattern = new RegExp(`(?<![\\w@.])(?:${alternatives})(?![\\w.@-]*[\\w])`, 'g')
  const map = new Map(sorted.map((t) => [t.token, t[network]]))
  return text.replace(pattern, (m) => map.get(m) ?? m)
}

/** The `@query` being typed right before the caret, if any. */
export function activeMentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret)
  const m = before.match(/(^|[\s(])@([\w.-]*(?:@[\w.-]*)?)$/)
  if (!m) return null
  return { start: caret - m[2].length - 1, query: m[2] }
}

export function firstUrl(text: string): string | undefined {
  return text.match(URL_RE)?.[0]?.replace(/[.,;:!?)]+$/, '')
}
