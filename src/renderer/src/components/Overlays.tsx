import { AnimatePresence, motion } from 'motion/react'
import { useEffect } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-react'
import { useApp } from '@/lib/store'
import { VideoPlayer } from './Media'
import './overlays.css'

export function Lightbox() {
  const lb = useApp((s) => s.lightbox)
  const close = useApp((s) => s.closeLightbox)
  const open = useApp((s) => s.openLightbox)

  useEffect(() => {
    if (!lb) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation()
        close()
      } else if (e.key === 'ArrowRight' && lb.index < lb.media.length - 1) open(lb.media, lb.index + 1, lb.layoutPrefix)
      else if (e.key === 'ArrowLeft' && lb.index > 0) open(lb.media, lb.index - 1, lb.layoutPrefix)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [lb, close, open])

  const m = lb?.media[lb.index]
  return (
    <AnimatePresence>
      {lb && m && (
        <motion.div
          className="lightbox"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={close}
        >
          <div className="lb-top">
            <span className="lb-count">{lb.media.length > 1 ? `${lb.index + 1} de ${lb.media.length}` : ''}</span>
            <button
              className="lb-btn"
              title="Abrir original"
              onClick={(e) => {
                e.stopPropagation()
                void window.mare.openExternal(m.url)
              }}
            >
              <ExternalLink size={18} />
            </button>
            <button className="lb-btn" title="Fechar (Esc)" onClick={close}>
              <X size={20} />
            </button>
          </div>
          <div className="lb-stage">
            {m.kind === 'image' ? (
              <motion.img
                key={lb.index}
                layoutId={`${lb.layoutPrefix}-${lb.index}`}
                src={m.url}
                alt={m.alt}
                className="lb-img"
                transition={{ type: 'spring', stiffness: 380, damping: 36 }}
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <div className="lb-video" onClick={(e) => e.stopPropagation()}>
                <VideoPlayer media={m} autoPlay />
              </div>
            )}
          </div>
          {lb.index > 0 && (
            <button
              className="lb-nav left"
              aria-label="Anterior"
              onClick={(e) => {
                e.stopPropagation()
                open(lb.media, lb.index - 1, lb.layoutPrefix)
              }}
            >
              <ChevronLeft size={26} />
            </button>
          )}
          {lb.index < lb.media.length - 1 && (
            <button
              className="lb-nav right"
              aria-label="Próxima"
              onClick={(e) => {
                e.stopPropagation()
                open(lb.media, lb.index + 1, lb.layoutPrefix)
              }}
            >
              <ChevronRight size={26} />
            </button>
          )}
          {m.alt && (
            <motion.div
              className="lb-alt selectable"
              initial={{ x: '-50%', y: 20, opacity: 0 }}
              animate={{ x: '-50%', y: 0, opacity: 1 }}
              onClick={(e) => e.stopPropagation()}
            >
              {m.alt}
            </motion.div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts)
  const dismiss = useApp((s) => s.dismissToast)
  return (
    <div className="toasts" role="status" aria-live="polite">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            className={`toast ${t.tone ?? ''}`}
            initial={{ opacity: 0, y: 24, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 520, damping: 34 }}
            onClick={() => dismiss(t.id)}
          >
            <span>{t.text}</span>
            {t.action && (
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  dismiss(t.id)
                  t.action!.run()
                }}
              >
                {t.action.label}
              </button>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  )
}
