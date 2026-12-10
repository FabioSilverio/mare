import { Fragment } from 'react'
import type { CustomEmoji, RichText } from '@/lib/types'
import { openMention, useApp } from '@/lib/store'

/** Renders normalized rich text. Links open in the browser; mentions and tags navigate in-app. */
export function RichTextView({ text, className }: { text: RichText; className?: string }) {
  return (
    <span className={className}>
      {text.map((seg, i) => {
        switch (seg.t) {
          case 'text':
            return <Fragment key={i}>{seg.text}</Fragment>
          case 'link':
            return (
              <a
                key={i}
                className="rt-link"
                href={seg.href}
                title={seg.href}
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  void window.mare.openExternal(seg.href)
                }}
              >
                {seg.text}
              </a>
            )
          case 'mention':
            return (
              <a
                key={i}
                className={`rt-mention ${seg.network}`}
                href="#"
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  openMention(seg.network, seg.handle, seg.id)
                }}
              >
                {seg.text}
              </a>
            )
          case 'tag':
            return (
              <a
                key={i}
                className="rt-tag"
                href="#"
                onClick={(e) => {
                  e.preventDefault()
                  e.stopPropagation()
                  useApp.getState().push({ type: 'search', query: `#${seg.tag}` })
                }}
              >
                {seg.text}
              </a>
            )
          case 'emoji':
            return <img key={i} className="rt-emoji" src={seg.url} alt={`:${seg.shortcode}:`} title={`:${seg.shortcode}:`} />
          default:
            return null
        }
      })}
    </span>
  )
}

/** Display name with Mastodon custom emoji replaced by images. */
export function DisplayName({ name, emojis }: { name: string; emojis?: CustomEmoji[] }) {
  if (!emojis?.length || !name.includes(':')) return <>{name}</>
  const map = new Map(emojis.map((e) => [e.shortcode, e.url]))
  const parts = name.split(/(:[a-zA-Z0-9_]+:)/g)
  return (
    <>
      {parts.map((p, i) => {
        const url = p.startsWith(':') && p.endsWith(':') ? map.get(p.slice(1, -1)) : undefined
        return url ? <img key={i} className="rt-emoji" src={url} alt={p} /> : <Fragment key={i}>{p}</Fragment>
      })}
    </>
  )
}
