import { motion } from 'motion/react'
import { ArrowDownToLine, Bell, Bookmark, List, MessagesSquare, Newspaper, PenSquare, RotateCcw, Search, Settings, UserRound } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { updateAction, useUpdater } from '@/lib/updater'
import type { ReactNode } from 'react'
import { useApp, type Tab } from '@/lib/store'
import { Avatar } from './Avatar'
import { MareLogo } from './Icons'

const ITEMS: { tab: Tab; label: string; icon: ReactNode; key: string }[] = [
  { tab: 'home', label: 'Timeline', icon: <Newspaper size={22} />, key: '1' },
  { tab: 'notifications', label: 'Notificações', icon: <Bell size={22} />, key: '2' },
  { tab: 'search', label: 'Buscar', icon: <Search size={22} />, key: '3' },
  { tab: 'messages', label: 'Mensagens', icon: <MessagesSquare size={22} />, key: '4' },
  { tab: 'profile', label: 'Perfil', icon: <UserRound size={22} />, key: '5' },
  { tab: 'lists', label: 'Feeds e listas', icon: <List size={22} />, key: '6' },
  { tab: 'saved', label: 'Salvos', icon: <Bookmark size={22} />, key: '7' }
]

export const TAB_SHORTCUTS = Object.fromEntries(ITEMS.map((i) => [i.key, i.tab])) as Record<string, Tab>

export function Sidebar() {
  const tab = useApp((s) => s.tab)
  const selectTab = useApp((s) => s.selectTab)
  const unread = useApp((s) => s.unread)
  const openComposer = useApp((s) => s.openComposer)
  const me = useApp((s) => (s.bluesky && !s.bluesky.guest ? s.bluesky.me : s.mastodon?.me))
  const reduceMotion = useApp((s) => s.settings.reduceMotion)

  const item = (t: Tab, label: string, icon: ReactNode, shortcut?: string, extra?: ReactNode, className = '') => (
    <button
      key={t}
      className={`side-item ${tab === t ? 'active' : ''} ${className}`}
      onClick={() => selectTab(t)}
      title={shortcut ? `${label} (Ctrl+${shortcut})` : label}
      aria-label={label}
      aria-current={tab === t ? 'page' : undefined}
    >
      {tab === t && (
        <motion.span
          layoutId="side-active"
          className="active-bg"
          transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 38 }}
        />
      )}
      <motion.span whileTap={{ scale: 0.86 }} style={{ display: 'grid' }}>
        {icon}
      </motion.span>
      {extra}
    </button>
  )

  return (
    <nav className="sidebar" aria-label="Navegação">
      <MareLogo className="logo" />
      {ITEMS.map((i) =>
        item(
          i.tab,
          i.label,
          i.icon,
          i.key,
          i.tab === 'notifications' && unread.notifications > 0 ? (
            <motion.span
              className="side-badge"
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', duration: 0.3, bounce: 0.25 }}
            >
              {unread.notifications > 99 ? '99+' : unread.notifications}
            </motion.span>
          ) : i.tab === 'messages' && unread.messages > 0 ? (
            <motion.span className="side-dot" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} />
          ) : undefined
        )
      )}
      <motion.button
        className="compose-fab"
        onClick={() => openComposer()}
        title="Novo post (Ctrl+N)"
        aria-label="Novo post"
        whileHover={{ scale: 1.06 }}
        whileTap={{ scale: 0.9 }}
        transition={{ type: 'spring', stiffness: 500, damping: 22 }}
      >
        <PenSquare size={21} />
      </motion.button>
      <div className="grow" />
      <UpdateButton />
      {item('settings', 'Configurações', <Settings size={22} />, ',', undefined, 'side-settings')}
      {me && (
        <div className="side-avatar">
          <Avatar author={me} size={34} onClick={() => selectTab('profile')} />
        </div>
      )}
    </nav>
  )
}

/** Appears only when a new version exists: download → progress ring → restart. */
function UpdateButton() {
  const status = useUpdater((s) => s.status)
  const show = status.state === 'available' || status.state === 'downloading' || status.state === 'ready'
  const pct = status.state === 'downloading' ? status.percent : status.state === 'ready' ? 100 : 0
  const label =
    status.state === 'ready'
      ? `Reiniciar para atualizar (${status.version})`
      : status.state === 'downloading'
        ? `Baixando atualização… ${pct}%`
        : status.state === 'available'
          ? `Baixar atualização ${status.version}`
          : ''
  const r = 21
  const c = 2 * Math.PI * r
  return (
    <AnimatePresence>
      {show && (
        <motion.button
          className={`update-btn ${status.state}`}
          title={label}
          aria-label={label}
          onClick={updateAction}
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.8 }}
          transition={{ type: 'spring', duration: 0.35, bounce: 0.2 }}
        >
          {status.state === 'downloading' && (
            <svg className="update-ring" viewBox="0 0 48 48" aria-hidden>
              <circle cx="24" cy="24" r={r} fill="none" stroke="var(--separator-strong)" strokeWidth="3" />
              <circle
                cx="24"
                cy="24"
                r={r}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray={c}
                strokeDashoffset={c * (1 - pct / 100)}
                transform="rotate(-90 24 24)"
                style={{ transition: 'stroke-dashoffset 300ms var(--ease-out)' }}
              />
            </svg>
          )}
          {status.state === 'ready' ? <RotateCcw size={19} /> : <ArrowDownToLine size={19} />}
        </motion.button>
      )}
    </AnimatePresence>
  )
}
