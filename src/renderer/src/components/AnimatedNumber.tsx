import { AnimatePresence, motion } from 'motion/react'
import { useRef } from 'react'
import { formatCount } from '@/lib/time'

/**
 * Odometer-style number: each changed digit slides in from the direction of change
 * (up when increasing, down when decreasing).
 */
export function AnimatedNumber({ value, format = formatCount }: { value: number; format?: (n: number) => string }) {
  const prev = useRef(value)
  const dir = value >= prev.current ? 1 : -1
  prev.current = value
  const text = format(value)
  const chars = text.split('')
  return (
    <span className="digits" aria-label={text}>
      {chars.map((ch, i) => {
        // Key by position from the right so units animate independently of length changes.
        const pos = chars.length - i
        return (
          <span key={pos} className="digit-col" style={/\d/.test(ch) ? undefined : { width: 'auto' }}>
            <AnimatePresence initial={false} mode="popLayout" custom={dir}>
              <motion.span
                key={ch}
                custom={dir}
                style={{ display: 'inline-block' }}
                variants={{
                  enter: (d: number) => ({ y: d > 0 ? '100%' : '-100%', opacity: 0 }),
                  center: { y: '0%', opacity: 1 },
                  exit: (d: number) => ({ y: d > 0 ? '-100%' : '100%', opacity: 0 })
                }}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ type: 'spring', stiffness: 520, damping: 38, mass: 0.7 }}
              >
                {ch}
              </motion.span>
            </AnimatePresence>
          </span>
        )
      })}
    </span>
  )
}
