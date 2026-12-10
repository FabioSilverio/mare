import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { BlueskyIcon, MareLogo, MastodonIcon } from '@/components/Icons'
import { enterGuestMode } from '@/lib/accounts'
import { useApp } from '@/lib/store'
import type { Network } from '@/lib/types'
import { BlueskyLoginForm, MastodonLoginForm } from './Settings'
import './onboarding.css'

const SPRING = { type: 'spring', stiffness: 450, damping: 36 } as const

const CARDS: { network: Network; title: string; text: string }[] = [
  { network: 'bluesky', title: 'Bluesky', text: 'Entre com seu handle e uma senha de app' },
  { network: 'mastodon', title: 'Mastodon', text: 'Entre pela sua instância' }
]

/** Full-window welcome screen shown while no account is connected. */
export function Onboarding() {
  const reduce = useApp((s) => s.settings.reduceMotion)
  const [open, setOpen] = useState<Network | null>(null)

  return (
    <MotionConfig reducedMotion={reduce ? 'always' : 'user'}>
      <div className="onb">
        <div className="onb-bg" />
        {/* Window drag area; the right side stays free for the window controls. */}
        <div className="onb-drag drag" />

        <div className="onb-inner">
          <motion.div
            className="onb-logo"
            initial={{ opacity: 0, scale: 0.6, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 260, damping: 20 }}
          >
            {!reduce &&
              [0, 1].map((i) => (
                <motion.span
                  key={i}
                  className="ring"
                  animate={{ scale: [1, 1.7], opacity: [0.35, 0] }}
                  transition={{ duration: 3.2, repeat: Infinity, ease: 'easeOut', delay: i * 1.6 }}
                />
              ))}
            <motion.div
              animate={reduce ? undefined : { y: [0, -8, 0], rotate: [-2.5, 2.5, -2.5] }}
              transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
              style={{ display: 'grid' }}
            >
              <MareLogo size={96} />
            </motion.div>
          </motion.div>

          <motion.h1
            className="onb-title"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...SPRING, delay: 0.1 }}
          >
            Bem-vindo à Maré
          </motion.h1>
          <motion.p
            className="onb-sub"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...SPRING, delay: 0.16 }}
          >
            Bluesky e Mastodon numa timeline só.
          </motion.p>

          <div className="onb-cards">
            {CARDS.map((c, i) => {
              const isOpen = open === c.network
              const Icon = c.network === 'bluesky' ? BlueskyIcon : MastodonIcon
              return (
                <motion.div
                  key={c.network}
                  layout
                  className={`onb-card ${c.network} ${isOpen ? 'open' : ''}`}
                  style={{ borderRadius: 22 }}
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...SPRING, delay: 0.22 + i * 0.07 }}
                >
                  <motion.button
                    layout="position"
                    className="onb-card-head"
                    onClick={() => setOpen(isOpen ? null : c.network)}
                    aria-expanded={isOpen}
                    whileTap={{ scale: 0.99 }}
                  >
                    <span className="onb-icon">
                      <Icon size={24} />
                    </span>
                    <span className="onb-card-text">
                      <b>{c.title}</b>
                      <span>{c.text}</span>
                    </span>
                    <motion.span className="onb-chevron" animate={{ rotate: isOpen ? 90 : 0 }} transition={SPRING}>
                      <ChevronRight size={20} />
                    </motion.span>
                  </motion.button>
                  <AnimatePresence initial={false}>
                    {isOpen && (
                      <motion.div
                        className="onb-form"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={SPRING}
                        style={{ overflow: 'hidden' }}
                      >
                        {c.network === 'bluesky' ? <BlueskyLoginForm /> : <MastodonLoginForm />}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.div>
              )
            })}
          </div>

          <motion.button
            layout="position"
            className="onb-guest"
            onClick={enterGuestMode}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.5 }}
          >
            Explorar sem conta
          </motion.button>
        </div>
      </div>
    </MotionConfig>
  )
}
