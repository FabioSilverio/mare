import type { SVGProps } from 'react'
import type { Network } from '@/lib/types'

type P = SVGProps<SVGSVGElement> & { size?: number }

/** Bluesky butterfly (simplified silhouette, used as a network indicator). */
export function BlueskyIcon({ size = 16, ...p }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden {...p}>
      <path d="M5.2 3.6c2.5 1.9 5.2 5.7 6.2 7.8 1-2.1 3.7-5.9 6.2-7.8 1.8-1.4 4.8-2.4 4.8.9 0 .7-.4 5.5-.6 6.3-.8 2.8-3.6 3.5-6.1 3.1 4.4.7 5.5 3.2 3.1 5.7-4.6 4.7-6.6-1.2-7.1-2.7l-.3-.8-.3.8c-.5 1.5-2.5 7.4-7.1 2.7-2.4-2.5-1.3-5 3.1-5.7-2.5.4-5.3-.3-6.1-3.1C1 10 .5 5.2.5 4.5c0-3.3 2.9-2.3 4.7-.9z" />
    </svg>
  )
}

/** Mastodon-style "m" speech bubble (simplified, network indicator). */
export function MastodonIcon({ size = 16, ...p }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden {...p}>
      <path d="M21.3 8.2c0-4.3-2.8-5.5-2.8-5.5C17.1 2 14.6 1.8 12 1.7h-.1c-2.6 0-5.1.3-6.5 1 0 0-2.8 1.2-2.8 5.5v3.4c.1 4.2.8 8.4 4.7 9.4 1.8.5 3.4.6 4.6.5 2.3-.1 3.5-.8 3.5-.8l-.1-1.6s-1.6.5-3.4.5c-1.8-.1-3.7-.2-4-2.4v-.6s1.8.4 4 .5c1.4.1 2.7-.1 4-.2 2.5-.3 4.7-1.8 5-3.3.4-2.3.4-5.5.4-5.5zm-3.4 5.6h-2.1V8.6c0-1.1-.5-1.6-1.4-1.6-1 0-1.5.6-1.5 1.9v2.8h-2.1V8.9c0-1.3-.5-1.9-1.5-1.9-.9 0-1.4.5-1.4 1.6v5.2H5.8V8.5c0-1.1.3-1.9.8-2.5.6-.6 1.3-.9 2.2-.9 1.1 0 1.9.4 2.4 1.3l.5.9.5-.9c.5-.8 1.3-1.3 2.4-1.3.9 0 1.7.3 2.2.9.6.6.8 1.4.8 2.5v5.3z" />
    </svg>
  )
}

export function NetworkIcon({ network, size = 14, ...p }: P & { network: Network }) {
  return network === 'bluesky' ? <BlueskyIcon size={size} {...p} /> : <MastodonIcon size={size} {...p} />
}

/** Maré mark: two stacked waves inside a rounded tile. */
export function MareLogo({ size = 34, ...p }: P) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden {...p}>
      <defs>
        <linearGradient id="mare-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#25c4cf" />
          <stop offset="1" stopColor="#0b6f9e" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#mare-g)" />
      <path
        d="M12 30c5 0 5-5 10-5s5 5 10 5 5-5 10-5 5 5 10 5"
        fill="none"
        stroke="white"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M12 42c5 0 5-5 10-5s5 5 10 5 5-5 10-5 5 5 10 5"
        fill="none"
        stroke="white"
        strokeOpacity="0.6"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
