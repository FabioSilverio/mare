import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ChevronLeft } from 'lucide-react'
import { useApp } from '@/lib/store'

/**
 * Standard page chrome: translucent header (drag region, leaves room for the window
 * controls), back button when the tab stack is deep, and a scroll container with
 * infinite-scroll callback.
 */
export function Page({
  title,
  subtitle,
  actions,
  children,
  onEndReached,
  scrollRef,
  onScroll,
  wide,
  headerExtra,
  className
}: {
  title: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  children: ReactNode
  onEndReached?: () => void
  scrollRef?: RefObject<HTMLDivElement | null>
  onScroll?: (el: HTMLDivElement) => void
  /** Use the full width instead of the reading column. */
  wide?: boolean
  /** Rendered under the title row inside the header (e.g. segmented tabs). Increases header height. */
  headerExtra?: ReactNode
  className?: string
}) {
  const ownRef = useRef<HTMLDivElement>(null)
  const ref = scrollRef ?? ownRef
  const [scrolled, setScrolled] = useState(false)
  const canGoBack = useApp((s) => s.stacks[s.tab].length > 1)
  const pop = useApp((s) => s.pop)
  const endRef = useRef(onEndReached)
  endRef.current = onEndReached

  useEffect(() => {
    const el = ref.current
    if (!el) return
    let ticking = false
    const handler = () => {
      if (ticking) return
      ticking = true
      requestAnimationFrame(() => {
        ticking = false
        setScrolled(el.scrollTop > 4)
        onScroll?.(el)
        if (endRef.current && el.scrollHeight - el.scrollTop - el.clientHeight < 900) endRef.current()
      })
    }
    el.addEventListener('scroll', handler, { passive: true })
    // Short lists never scroll: re-check whenever the content size changes.
    const ro = new ResizeObserver(() => {
      if (endRef.current && el.scrollHeight - el.scrollTop - el.clientHeight < 900 && !el.closest('[inert]')) endRef.current()
    })
    if (el.firstElementChild) ro.observe(el.firstElementChild)
    return () => {
      el.removeEventListener('scroll', handler)
      ro.disconnect()
    }
  }, [ref, onScroll])

  const headerH = headerExtra ? 'calc(var(--header-h) + 48px)' : 'var(--header-h)'

  return (
    <div className={`page ${className ?? ''}`} style={{ ['--page-header-h' as string]: headerH }}>
      <header className={`header ${scrolled ? 'scrolled' : ''}`} style={{ height: headerH, flexWrap: 'wrap', alignContent: 'flex-start' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, height: 'var(--header-h)', width: '100%', minWidth: 0 }}>
          {canGoBack && (
            <button className="icon-btn" onClick={pop} aria-label="Voltar" title="Voltar (Esc)">
              <ChevronLeft size={22} />
            </button>
          )}
          <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            <div className="header-title">{title}</div>
            {subtitle && <div className="header-sub">{subtitle}</div>}
          </div>
          <div className="spacer" />
          {actions}
        </div>
        {headerExtra && (
          <div style={{ width: '100%', display: 'flex', alignItems: 'center', height: 44, paddingBottom: 6 }}>{headerExtra}</div>
        )}
      </header>
      <div className="scroller" ref={ref}>
        <div
          className="column"
          style={{
            paddingTop: `calc(${headerH} + 4px)`,
            maxWidth: wide ? 'none' : undefined
          }}
        >
          {children}
        </div>
      </div>
    </div>
  )
}

export function Spinner() {
  return <div className="spinner" role="status" aria-label="Carregando" />
}

export function EmptyState({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="center-msg">
      {icon}
      <h3>{title}</h3>
      {text && <p style={{ margin: '0 0 16px' }}>{text}</p>}
      {action}
    </div>
  )
}

export function PostSkeleton({ count = 4 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: '48px 1fr', gap: 12, padding: '16px 6px' }}>
          <div className="skeleton" style={{ width: 44, height: 44, borderRadius: '50%' }} />
          <div>
            <div className="skeleton" style={{ width: '40%', height: 14 }} />
            <div className="skeleton" style={{ width: '92%', height: 12, marginTop: 10 }} />
            <div className="skeleton" style={{ width: '70%', height: 12, marginTop: 8 }} />
          </div>
        </div>
      ))}
    </>
  )
}
