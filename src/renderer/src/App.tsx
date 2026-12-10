import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { useApp, type Route, type Tab } from '@/lib/store'
import { bootstrapAccounts, enterGuestMode } from '@/lib/accounts'
import { flushNow } from '@/lib/sync'
import { startUpdater } from '@/lib/updater'
import { Sidebar, TAB_SHORTCUTS } from '@/components/Sidebar'
import { Composer } from '@/components/Composer'
import { Lightbox, Toasts } from '@/components/Overlays'
import { MareLogo } from '@/components/Icons'
import { TimelineView } from '@/views/Timeline'
import { ThreadView } from '@/views/Thread'
import { NotificationsView, fetchUnreadNotificationCount } from '@/views/Notifications'
import { SearchView } from '@/views/Search'
import { ProfileView } from '@/views/Profile'
import { ListsView, ListFeedView } from '@/views/Lists'
import { MessagesView, ConversationView } from '@/views/Messages'
import { SettingsView } from '@/views/Settings'
import { SavedView } from '@/views/Saved'
import { Onboarding } from '@/views/Onboarding'

const TAB_ORDER: Tab[] = ['home', 'notifications', 'search', 'messages', 'profile', 'lists', 'saved', 'settings']

function RootView({ tab }: { tab: Tab }) {
  switch (tab) {
    case 'home':
      return <TimelineView />
    case 'notifications':
      return <NotificationsView />
    case 'search':
      return <SearchView />
    case 'messages':
      return <MessagesView />
    case 'profile':
      return <ProfileView />
    case 'lists':
      return <ListsView />
    case 'saved':
      return <SavedView />
    case 'settings':
      return <SettingsView />
  }
}

function RouteView({ route, tab }: { route: Route; tab: Tab }) {
  switch (route.type) {
    case 'root':
      return <RootView tab={tab} />
    case 'thread':
      return <ThreadView network={route.network} postId={route.postId} post={route.post} />
    case 'profile':
      return <ProfileView network={route.network} id={route.id} author={route.author} />
    case 'list':
      return <ListFeedView list={route.list} />
    case 'conversation':
      return <ConversationView conversation={route.conversation} />
    case 'search':
      return <SearchView initialQuery={route.query} />
  }
}

/**
 * One tab's navigation stack. Every page stays mounted (so scroll positions survive);
 * pages under the top slide slightly left and hide, the top one springs in from the right.
 */
function TabStack({ tab, active }: { tab: Tab; active: boolean }) {
  const stack = useApp((s) => s.stacks[tab])
  const reduceMotion = useApp((s) => s.settings.reduceMotion)
  // Push/pop: a short, bounce-free spring on transform strings (composited, smooth while the new page loads).
  const spring = reduceMotion ? { duration: 0 } : { type: 'spring' as const, duration: 0.3, bounce: 0 }
  return (
    <motion.div
      className="stack"
      initial={false}
      // Tab switches happen many times a day (and via Ctrl+1..6): a quick fade only, no movement.
      animate={active ? { opacity: 1, visibility: 'visible' } : { opacity: 0, transitionEnd: { visibility: 'hidden' } }}
      transition={reduceMotion ? { duration: 0 } : { duration: active ? 0.14 : 0.08, ease: [0.23, 1, 0.32, 1] }}
      style={{ pointerEvents: active ? 'auto' : 'none', zIndex: active ? 2 : 1 }}
      inert={!active}
    >
      <AnimatePresence initial={false}>
        {stack.map((route, i) => {
          const isTop = i === stack.length - 1
          const key = i === 0 ? 'root' : `${i}:${routeKey(route)}`
          return (
            <motion.div
              key={key}
              className="page-host"
              style={{ position: 'absolute', inset: 0, zIndex: i }}
              initial={i === 0 ? false : { transform: 'translateX(48px)', opacity: 0 }}
              animate={
                isTop
                  ? { transform: 'translateX(0px)', opacity: 1, visibility: 'visible' }
                  : { transform: 'translateX(-24px)', opacity: 0, transitionEnd: { visibility: 'hidden' } }
              }
              // Going back is a system response: it snaps out faster than the push came in.
              exit={{
                transform: 'translateX(48px)',
                opacity: 0,
                transition: reduceMotion ? { duration: 0 } : { duration: 0.18, ease: [0.23, 1, 0.32, 1] }
              }}
              transition={spring}
              inert={!isTop}
            >
              <RouteView route={route} tab={tab} />
            </motion.div>
          )
        })}
      </AnimatePresence>
    </motion.div>
  )
}

function routeKey(r: Route): string {
  switch (r.type) {
    case 'thread':
      return `t:${r.network}:${r.postId}`
    case 'profile':
      return `p:${r.network}:${r.id}`
    case 'list':
      return `l:${r.list.key}`
    case 'conversation':
      return `c:${r.conversation.key}`
    case 'search':
      return `s:${r.query}`
    default:
      return 'root'
  }
}

function useTheme() {
  const theme = useApp((s) => s.settings.theme)
  const scale = useApp((s) => s.settings.textScale)
  const first = useRef(true)
  useEffect(() => {
    const root = document.documentElement
    const apply = () => {
      if (theme === 'system') root.removeAttribute('data-theme')
      else root.setAttribute('data-theme', theme)
    }
    void window.mare.setChromeTheme(theme)
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown }
    if (!first.current && doc.startViewTransition && !useApp.getState().settings.reduceMotion) doc.startViewTransition(apply)
    else apply()
    first.current = false
  }, [theme])
  useEffect(() => {
    document.documentElement.style.setProperty('--scale', String(scale))
  }, [scale])
  useEffect(() => {
    document.documentElement.classList.toggle('no-mica', !window.mare.mica)
  }, [])
}

function useGlobalKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useApp.getState()
      const inField = (e.target as HTMLElement).closest('input, textarea, [contenteditable]')
      if (e.ctrlKey && !e.shiftKey && !e.altKey) {
        if (e.key === 'n' || e.key === 'N') {
          e.preventDefault()
          s.openComposer()
          return
        }
        if (TAB_SHORTCUTS[e.key]) {
          e.preventDefault()
          s.selectTab(TAB_SHORTCUTS[e.key])
          return
        }
        if (e.key === ',') {
          e.preventDefault()
          s.selectTab('settings')
          return
        }
      }
      if (inField || s.composer.open || s.lightbox) return
      if (e.key === 'n' && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        s.openComposer()
      } else if (e.key === 'Escape' || (e.key === 'Backspace' && !e.ctrlKey) || (e.altKey && e.key === 'ArrowLeft')) {
        if (s.stacks[s.tab].length > 1) {
          e.preventDefault()
          s.pop()
        }
      } else if (e.key === '/') {
        e.preventDefault()
        s.selectTab('search')
      }
    }
    // Mouse "back" button.
    const onMouse = (e: MouseEvent) => {
      if (e.button === 3) useApp.getState().pop()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mouseup', onMouse)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mouseup', onMouse)
    }
  }, [])
}

/** Poll unread notifications; show a desktop notification when the count grows while unfocused. */
function useUnreadPolling(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    let last = -1
    const tick = async () => {
      const n = await fetchUnreadNotificationCount().catch(() => 0)
      const s = useApp.getState()
      s.setUnread({ notifications: s.tab === 'notifications' ? 0 : n })
      if (last >= 0 && n > last && !document.hasFocus() && s.settings.desktopNotifications && 'Notification' in window) {
        const diff = n - last
        const notif = new Notification('Maré', {
          body: diff === 1 ? 'Você tem 1 notificação nova' : `Você tem ${diff} notificações novas`,
          silent: false
        })
        notif.onclick = () => {
          window.focus()
          useApp.getState().selectTab('notifications')
        }
      }
      last = n
    }
    void tick()
    const id = setInterval(() => void tick(), 60_000)
    return () => clearInterval(id)
  }, [enabled])
}

/** Scripted screenshot hooks: ?guest=1&tab=search&theme=dark&shot=1 */
function applyDevQuery() {
  const q = new URLSearchParams(location.search)
  if (!q.size) return
  const s = useApp.getState()
  if (q.get('shot')) document.documentElement.classList.add('no-mica')
  if (q.get('guest') && !s.bluesky && !s.mastodon) enterGuestMode()
  const theme = q.get('theme')
  if (theme === 'dark' || theme === 'light') s.updateSettings({ theme })
  const tab = q.get('tab') as Tab | null
  if (tab && TAB_ORDER.includes(tab)) s.selectTab(tab)
  if (q.get('compose')) s.openComposer()
  const thread = q.get('thread')
  if (thread) s.push({ type: 'thread', network: 'bluesky', postId: thread })
}

export function App() {
  const ready = useApp((s) => s.ready)
  const hasClient = useApp((s) => !!s.bluesky || !!s.mastodon)
  const signedIn = useApp((s) => (!!s.bluesky && !s.bluesky.guest) || !!s.mastodon)
  const tab = useApp((s) => s.tab)
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set(['home']))

  useTheme()
  useGlobalKeys()
  useUnreadPolling(ready && signedIn)

  useEffect(() => {
    void bootstrapAccounts().then(() => applyDevQuery())
    startUpdater()
    const onHide = () => document.visibilityState === 'hidden' && flushNow()
    window.addEventListener('beforeunload', flushNow)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('beforeunload', flushNow)
      document.removeEventListener('visibilitychange', onHide)
    }
  }, [])

  useEffect(() => {
    setVisited((v) => (v.has(tab) ? v : new Set([...v, tab])))
    if (tab === 'notifications') useApp.getState().setUnread({ notifications: 0 })
  }, [tab])

  if (!ready) {
    return (
      <div className="splash drag">
        <motion.div
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 300, damping: 20 }}
        >
          <MareLogo size={72} />
        </motion.div>
      </div>
    )
  }

  if (!hasClient) return (
    <>
      <Onboarding />
      <Toasts />
    </>
  )

  return (
    <div className="app">
      <Sidebar />
      <main className="main">
        {TAB_ORDER.filter((t) => visited.has(t)).map((t) => (
          <TabStack key={t} tab={t} active={t === tab} />
        ))}
      </main>
      <Composer />
      <Lightbox />
      <Toasts />
    </div>
  )
}
