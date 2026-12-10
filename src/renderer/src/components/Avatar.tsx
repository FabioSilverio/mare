import { useState } from 'react'
import type { Author } from '@/lib/types'

const COLORS = ['#26b5c4', '#5b7cfa', '#e0679b', '#f08c3a', '#3bb273', '#9a6bf0', '#e05d5d']

function colorFor(id: string) {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return COLORS[Math.abs(h) % COLORS.length]
}

export function Avatar({
  author,
  size = 44,
  ring = true,
  onClick
}: {
  author: Pick<Author, 'id' | 'avatar' | 'displayName' | 'network'>
  size?: number
  ring?: boolean
  onClick?: (e: React.MouseEvent) => void
}) {
  const [failed, setFailed] = useState(false)
  const initial = (author.displayName || '?').trim().charAt(0).toUpperCase()
  return (
    <div
      className={`avatar ${ring ? author.network : ''}`}
      style={{ width: size, height: size, cursor: onClick ? 'pointer' : undefined }}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
    >
      {author.avatar && !failed ? (
        <img src={author.avatar} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
      ) : (
        <div className="fallback" style={{ background: colorFor(author.id), fontSize: size * 0.42 }}>
          {initial}
        </div>
      )}
    </div>
  )
}
