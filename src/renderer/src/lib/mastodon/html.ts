/**
 * Mastodon HTML (statuses, bios, profile fields) → network-neutral RichText.
 * Runs in the Electron renderer, so the browser DOMParser is available.
 */
import type { CustomEmoji, RichText, Segment } from '../types'
import type { MastoMention } from './api-types'

export interface HtmlToRichTextOptions {
  /** `mentions` array of the status, used to resolve @mention links to handle + id. */
  mentions?: ReadonlyArray<MastoMention>
  /** Custom emojis available for `:shortcode:` replacement. */
  emojis?: ReadonlyArray<CustomEmoji>
  /** The status has a quote: strip Mastodon's "RE: <url>" fallback paragraph. */
  hasQuote?: boolean
}

const EMOJI_RE = /:([A-Za-z0-9_]+):/g

class Builder {
  readonly segs: Segment[] = []
  private pending = ''
  private readonly emojiMap = new Map<string, string>()

  constructor(emojis: ReadonlyArray<CustomEmoji> | undefined) {
    for (const e of emojis ?? []) this.emojiMap.set(e.shortcode, e.url)
  }

  /** Request a separator before the next content (longest request wins; ignored at the start). */
  startBlock(sep: string): void {
    if (sep.length > this.pending.length) this.pending = sep
  }

  private flushPending(): void {
    if (this.pending && this.segs.length > 0) this.rawText(this.pending)
    this.pending = ''
  }

  private rawText(text: string): void {
    if (!text) return
    const last = this.segs[this.segs.length - 1]
    if (last && last.t === 'text') last.text += text
    else this.segs.push({ t: 'text', text })
  }

  /** Plain text, with `:shortcode:` turned into emoji segments. */
  text(text: string): void {
    if (!text) return
    this.flushPending()
    if (this.emojiMap.size === 0) {
      this.rawText(text)
      return
    }
    let idx = 0
    for (const m of text.matchAll(EMOJI_RE)) {
      const url = this.emojiMap.get(m[1])
      if (!url) continue
      const start = m.index ?? 0
      this.rawText(text.slice(idx, start))
      this.segs.push({ t: 'emoji', shortcode: m[1], url })
      idx = start + m[0].length
    }
    this.rawText(text.slice(idx))
  }

  push(seg: Segment): void {
    this.flushPending()
    this.segs.push(seg)
  }
}

function hasClass(el: Element, name: string): boolean {
  return (el.getAttribute('class') ?? '').split(/\s+/).includes(name)
}

/** Visible text of a node: skips `.invisible`, adds "…" after `.ellipsis`. */
function visibleText(node: Node): string {
  if (node.nodeType === 3) return node.textContent ?? ''
  if (node.nodeType !== 1) return ''
  const el = node as Element
  if (hasClass(el, 'invisible')) return ''
  let out = ''
  for (const child of Array.from(el.childNodes)) out += visibleText(child)
  if (hasClass(el, 'ellipsis')) out += '…'
  return out
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).host
  } catch {
    return undefined
  }
}

function normUrl(url: string): string {
  try {
    const u = new URL(url)
    return `${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`
  } catch {
    return url.replace(/\/+$/, '')
  }
}

function mentionHandle(m: MastoMention): string {
  if (m.acct.includes('@')) return m.acct
  const host = hostOf(m.url)
  return host ? `${m.acct}@${host}` : m.acct
}

function resolveMention(
  href: string,
  text: string,
  mentions: ReadonlyArray<MastoMention>
): { handle: string; id?: string } {
  const target = normUrl(href)
  const found =
    mentions.find((m) => normUrl(m.url) === target) ??
    mentions.find((m) => `@${m.username}`.toLowerCase() === text.toLowerCase())
  if (found) return { handle: mentionHandle(found), id: found.id }

  // Fallback: derive from the profile URL (`https://host/@user`).
  try {
    const u = new URL(href)
    const m = /^\/@([^/]+)/.exec(u.pathname)
    if (m) return { handle: `${m[1]}@${u.host}` }
  } catch {
    // not a valid URL; fall through
  }
  return { handle: text.replace(/^@/, '') }
}

function walkAnchor(a: Element, b: Builder, opts: HtmlToRichTextOptions): void {
  const href = a.getAttribute('href') ?? ''
  const rel = a.getAttribute('rel') ?? ''
  const visible = visibleText(a)

  const isHashtag =
    hasClass(a, 'hashtag') ||
    /\btag\b/.test(rel) ||
    (visible.startsWith('#') && /\/tags\/[^/?#]+/.test(href))
  if (isHashtag) {
    const tag = visible.replace(/^#/, '').trim() || href.split('/').pop() || ''
    b.push({ t: 'tag', text: `#${tag}`, tag })
    return
  }

  if (hasClass(a, 'mention')) {
    const text = visible.startsWith('@') ? visible : `@${visible}`
    const { handle, id } = resolveMention(href, text, opts.mentions ?? [])
    b.push({ t: 'mention', text, network: 'mastodon', handle, ...(id ? { id } : {}) })
    return
  }

  if (!href) {
    b.text(visible)
    return
  }
  b.push({ t: 'link', text: visible || href, href })
}

function walk(node: Node, b: Builder, opts: HtmlToRichTextOptions): void {
  if (node.nodeType === 3) {
    b.text(node.textContent ?? '')
    return
  }
  if (node.nodeType !== 1) return
  const el = node as Element
  const tag = el.tagName.toLowerCase()

  switch (tag) {
    case 'br':
      b.text('\n')
      return
    case 'p':
      if (opts.hasQuote && hasClass(el, 'quote-inline')) return
      b.startBlock('\n\n')
      for (const c of Array.from(el.childNodes)) walk(c, b, opts)
      return
    case 'a':
      walkAnchor(el, b, opts)
      return
    case 'ul':
    case 'ol':
    case 'blockquote':
    case 'pre':
      b.startBlock('\n\n')
      for (const c of Array.from(el.childNodes)) walk(c, b, opts)
      b.startBlock('\n\n')
      return
    case 'li':
      b.startBlock('\n')
      b.text('• ')
      for (const c of Array.from(el.childNodes)) walk(c, b, opts)
      return
    case 'script':
    case 'style':
      return
    default:
      if (hasClass(el, 'invisible')) return
      for (const c of Array.from(el.childNodes)) walk(c, b, opts)
  }
}

function trimSegments(segs: Segment[]): Segment[] {
  const out = segs.filter((s) => s.t !== 'text' || s.text.length > 0)
  const first = out[0]
  if (first && first.t === 'text') first.text = first.text.replace(/^\s+/, '')
  const last = out[out.length - 1]
  if (last && last.t === 'text') last.text = last.text.replace(/\s+$/, '')
  return out.filter((s) => s.t !== 'text' || s.text.length > 0)
}

export function htmlToRichText(html: string, opts: HtmlToRichTextOptions = {}): RichText {
  if (!html) return []
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const b = new Builder(opts.emojis)
  for (const child of Array.from(doc.body.childNodes)) walk(child, b, opts)
  return trimSegments(b.segs)
}

/** Plain string (no markup) → RichText, only resolving custom emoji shortcodes. */
export function textToRichText(text: string, emojis?: ReadonlyArray<CustomEmoji>): RichText {
  const b = new Builder(emojis)
  b.text(text)
  return trimSegments(b.segs)
}

export function richTextToPlain(rt: RichText): string {
  let out = ''
  for (const s of rt) {
    switch (s.t) {
      case 'text':
      case 'mention':
      case 'tag':
        out += s.text
        break
      case 'link':
        // Shortened link text ("example.com/lon…") is useless when copied: prefer the real URL.
        out += s.text.endsWith('…') ? s.href : s.text
        break
      case 'emoji':
        out += `:${s.shortcode}:`
        break
    }
  }
  return out
}
