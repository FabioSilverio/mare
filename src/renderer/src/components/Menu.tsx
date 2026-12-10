import { AnimatePresence, motion } from 'motion/react'
import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

export interface MenuItem {
  label: string
  icon?: ReactNode
  danger?: boolean
  run: () => void
}

export type MenuEntry = MenuItem | 'separator'

/**
 * Popover menu anchored to a point. Springs out from the anchor corner, closes on
 * outside click / Escape / scroll.
 */
export function Menu({
  anchor,
  items,
  onClose
}: {
  anchor: { x: number; y: number } | null
  items: MenuEntry[]
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; originX: number; originY: number } | null>(null)

  useLayoutEffect(() => {
    if (!anchor) return setPos(null)
    const w = ref.current?.offsetWidth ?? 220
    const h = ref.current?.offsetHeight ?? 200
    const left = Math.min(anchor.x, window.innerWidth - w - 10)
    const flipUp = anchor.y + h > window.innerHeight - 10
    const top = flipUp ? Math.max(10, anchor.y - h) : anchor.y
    setPos({ left, top, originX: anchor.x > left + w / 2 ? 1 : 0, originY: flipUp ? 1 : 0 })
  }, [anchor])

  useEffect(() => {
    if (!anchor) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // Capture phase + stop: Escape closes the menu without also navigating back.
      e.stopImmediatePropagation()
      e.preventDefault()
      onClose()
    }
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onScroll = () => onClose()
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('wheel', onScroll, { passive: true })
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('wheel', onScroll)
      window.removeEventListener('blur', onClose)
    }
  }, [anchor, onClose])

  return createPortal(
    <AnimatePresence>
      {anchor && (
        <motion.div
          ref={ref}
          className="menu"
          role="menu"
          style={{
            left: pos?.left ?? anchor.x,
            top: pos?.top ?? anchor.y,
            transformOrigin: `${pos?.originX ? 'right' : 'left'} ${pos?.originY ? 'bottom' : 'top'}`,
            visibility: pos ? 'visible' : 'hidden'
          }}
          initial={{ opacity: 0, scale: 0.92, y: -4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.12 } }}
          transition={{ type: 'spring', stiffness: 600, damping: 36 }}
          onClick={(e) => e.stopPropagation()}
        >
          {items.map((it, i) =>
            it === 'separator' ? (
              <hr key={i} />
            ) : (
              <button
                key={i}
                role="menuitem"
                className={it.danger ? 'danger' : undefined}
                onClick={() => {
                  onClose()
                  it.run()
                }}
              >
                {it.icon}
                {it.label}
              </button>
            )
          )}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  )
}

/** Hook helper: `const menu = useMenu(); <button onClick={menu.openAt}>` */
export function useMenu() {
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null)
  return {
    anchor,
    openAt: (e: React.MouseEvent) => {
      e.stopPropagation()
      e.preventDefault()
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
      setAnchor(e.type === 'contextmenu' ? { x: e.clientX, y: e.clientY } : { x: r.left, y: r.bottom + 6 })
    },
    close: () => setAnchor(null)
  }
}
