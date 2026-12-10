import { motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import type { LinkCard, Media } from '@/lib/types'
import { useApp } from '@/lib/store'

/** Video element with HLS support (Bluesky serves .m3u8 playlists). */
export function VideoPlayer({ media, autoPlay }: { media: Extract<Media, { kind: 'video' }>; autoPlay?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [visible, setVisible] = useState(false)
  const [attached, setAttached] = useState(false)

  // Only attach the stream once the video scrolls into view.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver(
      ([e]) => {
        setVisible(e.isIntersecting)
      },
      { threshold: 0.4 }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    const el = ref.current
    if (!el || !visible) return
    let destroyed = false
    let hls: { destroy(): void } | null = null
    if (media.hls) {
      // Always prefer hls.js: recent Chromium answers canPlayType('application/vnd.apple.mpegurl')
      // with "maybe" but then fails to play Bluesky's playlists (MEDIA_ERR_SRC_NOT_SUPPORTED).
      void import('hls.js').then(({ default: Hls }) => {
        if (destroyed) return
        if (!Hls.isSupported()) {
          if (!el.src) el.src = media.url
          setAttached(true)
          return
        }
        const h = new Hls({ capLevelToPlayerSize: true, maxBufferLength: 20 })
        h.on(Hls.Events.MANIFEST_PARSED, () => !destroyed && setAttached(true))
        h.loadSource(media.url)
        h.attachMedia(el)
        hls = h
      })
    } else {
      if (!el.src) el.src = media.url
      setAttached(true)
    }
    return () => {
      destroyed = true
      hls?.destroy()
    }
  }, [visible, media.url, media.hls])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    // Wait for the source to be attached; play() on an empty element just rejects.
    if (visible && attached && (autoPlay || media.gifv)) void el.play().catch(() => {})
    else if (!visible) el.pause()
  }, [visible, attached, autoPlay, media.gifv])

  const ratio = media.width && media.height ? media.width / media.height : 16 / 9
  return (
    <div className="media-single" onClick={(e) => e.stopPropagation()} style={{ aspectRatio: Math.max(ratio, 0.75) }}>
      <video
        ref={ref}
        poster={media.thumb}
        muted
        loop={media.gifv || autoPlay}
        playsInline
        controls={!media.gifv}
        preload="none"
        aria-label={media.alt || undefined}
        style={{ height: '100%', objectFit: 'contain' }}
      />
      {media.alt && <span className="alt-badge">ALT</span>}
    </div>
  )
}

export function MediaView({
  media,
  layoutPrefix,
  sensitive
}: {
  media: Media[]
  layoutPrefix: string
  sensitive?: string
}) {
  const [revealed, setRevealed] = useState(!sensitive)
  const autoplay = useApp((s) => s.settings.autoplayVideos)
  const openLightbox = useApp((s) => s.openLightbox)
  if (!media.length) return null

  const blur = !revealed && (
    <div
      className="media-blur"
      onClick={(e) => {
        e.stopPropagation()
        setRevealed(true)
      }}
    >
      <span>{sensitive} · Mostrar</span>
    </div>
  )

  if (media.length === 1 && media[0].kind === 'video') {
    return (
      <div style={{ position: 'relative' }}>
        {blur}
        <VideoPlayer media={media[0]} autoPlay={autoplay} />
      </div>
    )
  }

  const images = media
  if (images.length === 1) {
    const m = images[0]
    const ratio = m.width && m.height ? m.width / m.height : undefined
    return (
      <div className="media-single" style={{ aspectRatio: ratio ? Math.max(ratio, 0.8) : undefined }}>
        {blur}
        <motion.img
          layoutId={`${layoutPrefix}-0`}
          src={m.kind === 'image' ? m.thumb : m.thumb}
          alt={m.alt}
          loading="lazy"
          decoding="async"
          onClick={(e) => {
            e.stopPropagation()
            openLightbox(media, 0, layoutPrefix)
          }}
        />
        {m.alt && <span className="alt-badge">ALT</span>}
      </div>
    )
  }

  const cls = images.length === 2 ? 'n2' : images.length === 3 ? 'n3' : images.length === 4 ? 'n4' : 'many'
  return (
    <div className={`media-grid ${cls}`} style={{ position: 'relative' }}>
      {blur}
      {images.map((m, i) => (
        <div
          key={i}
          className="media-item"
          onClick={(e) => {
            e.stopPropagation()
            openLightbox(media, i, layoutPrefix)
          }}
        >
          {m.kind === 'image' ? (
            <motion.img layoutId={`${layoutPrefix}-${i}`} src={m.thumb} alt={m.alt} loading="lazy" decoding="async" />
          ) : (
            <video src={m.url} poster={m.thumb} muted loop autoPlay={m.gifv} playsInline />
          )}
          {m.alt && <span className="alt-badge">ALT</span>}
        </div>
      ))}
    </div>
  )
}

export function LinkCardView({ card, compact }: { card: LinkCard; compact?: boolean }) {
  return (
    <a
      className={`link-card ${compact ? 'compact' : ''}`}
      href={card.url}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        void window.mare.openExternal(card.url)
      }}
    >
      {card.image && <img src={card.image} alt="" loading="lazy" />}
      <div className="lc-body">
        <div className="lc-domain">{card.domain}</div>
        <div className="lc-title">{card.title}</div>
        {card.description && <div className="lc-desc">{card.description}</div>}
      </div>
    </a>
  )
}
