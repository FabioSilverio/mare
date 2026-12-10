import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ListFilter, Newspaper, Pin, PinOff, RotateCw } from 'lucide-react'
import { Page, PostSkeleton, EmptyState } from '@/components/Page'
import { PostCard } from '@/components/PostCard'
import { AnimatedNumber } from '@/components/AnimatedNumber'
import { Menu, useMenu, type MenuEntry } from '@/components/Menu'
import { BlueskyIcon, MastodonIcon, NetworkIcon } from '@/components/Icons'
import { openThread, toggleBookmark, toggleInteraction, useApp } from '@/lib/store'
import { FeedController, homeFetcher } from '@/lib/timeline'
import type { ListInfo, Network, ReadPosition, TimelineItem } from '@/lib/types'
import { pullPosition, pushPosition, readLocal } from '@/lib/sync'
import { shortAge } from '@/lib/time'
import './timeline.css'

interface Filter {
  networks: Network[] | 'all'
  reposts: boolean
  replies: boolean
}

const FILTER_KEY = 'mare.timelineFilter'

function loadFilter(): Filter {
  try {
    return { networks: 'all', reposts: true, replies: true, ...JSON.parse(localStorage.getItem(FILTER_KEY) ?? '{}') }
  } catch {
    return { networks: 'all', reposts: true, replies: true }
  }
}

function applyFilter(items: TimelineItem[], f: Filter): TimelineItem[] {
  return items.filter((i) => {
    if (f.networks !== 'all' && !f.networks.includes(i.post.network)) return false
    if (!f.reposts && i.repostedBy) return false
    if (!f.replies && i.post.reply && !i.repostedBy) return false
    return true
  })
}

/* ---------- per-feed reading position (lists/feeds: local only; home: synced) ---------- */

type LocalPos = Pick<ReadPosition, 'postKey' | 'sortAt'>

function readFeedPos(key: string): LocalPos | null {
  try {
    return JSON.parse(localStorage.getItem(`mare.feedPos:${key}`) ?? 'null')
  } catch {
    return null
  }
}

function writeFeedPos(key: string, p: LocalPos) {
  try {
    localStorage.setItem(`mare.feedPos:${key}`, JSON.stringify(p))
  } catch {
    /* ignore */
  }
}

export function isPinned(list: ListInfo): boolean {
  return useApp.getState().settings.pinnedFeeds.some((l) => l.key === list.key)
}

export function togglePin(list: ListInfo): void {
  const { settings, updateSettings, toast } = useApp.getState()
  if (settings.pinnedFeeds.some((l) => l.key === list.key)) {
    updateSettings({
      pinnedFeeds: settings.pinnedFeeds.filter((l) => l.key !== list.key),
      homeFeed: settings.homeFeed === list.key ? 'home' : settings.homeFeed
    })
    toast(`"${list.name}" saiu da página inicial`)
  } else {
    updateSettings({ pinnedFeeds: [...settings.pinnedFeeds, list] })
    toast(`"${list.name}" fixada na página inicial`)
  }
}

/** Distance from the scroller's visible top (below the header) to the element's top. */
function offsetInView(scroller: HTMLElement, el: HTMLElement, headerH: number) {
  return el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - headerH
}

/**
 * A merged, position-keeping feed. `feed="home"` is the unified Bluesky+Mastodon timeline (its
 * reading position syncs across devices); a ListInfo shows one list / custom feed (position kept
 * locally). `switcher` renders the pinned-feeds row in the header.
 */
export function FeedView({ feed = 'home', switcher }: { feed?: 'home' | ListInfo; switcher?: ReactNode }) {
  const bluesky = useApp((s) => s.bluesky)
  const mastodon = useApp((s) => s.mastodon)
  const publishTick = useApp((s) => s.publishTick)
  const reduceMotion = useApp((s) => s.settings.reduceMotion)
  const pinned = useApp((s) => feed !== 'home' && s.settings.pinnedFeeds.some((l) => l.key === feed.key))
  const toast = useApp((s) => s.toast)
  const isHome = feed === 'home'
  const feedKey = isHome ? 'home' : `list:${feed.key}`

  const networks = useMemo(() => {
    const n: Network[] = []
    if (isHome) {
      if (bluesky) n.push('bluesky')
      if (mastodon) n.push('mastodon')
    } else if (feed.network === 'bluesky' ? bluesky : mastodon) n.push(feed.network)
    return n
  }, [isHome, feed, bluesky, mastodon])

  const controller = useMemo(
    () =>
      new FeedController(
        feedKey,
        networks,
        isHome
          ? homeFetcher({ bluesky, mastodon })
          : (net, cursor) => {
              const c = net === 'bluesky' ? bluesky : mastodon
              return c ? c.listTimeline(feed as ListInfo, cursor) : Promise.resolve({ items: [] })
            }
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [feedKey, networks, bluesky, mastodon]
  )

  /** Visible = not inside an inert (hidden) tab, stack page or pinned-feed slot. */
  const isVisible = () => !!scrollRef.current && !scrollRef.current.closest('[inert]')
  const loadPos = async (): Promise<LocalPos | null> => {
    if (!isHome) return readFeedPos(feedKey)
    const pulled = await pullPosition().catch(() => null)
    return pulled?.position ?? readLocal()
  }
  const state = controller.store()
  const [filter, setFilter] = useState<Filter>(loadFilter)
  const items = useMemo(() => applyFilter(state.items, filter), [state.items, filter])

  const scrollRef = useRef<HTMLDivElement>(null)
  const [unread, setUnread] = useState(0)
  /** Keyboard focus tracks an item key, so it stays on the same post when new ones are prepended. */
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const focusIdx = focusKey ? items.findIndex((i) => i.key === focusKey) : -1
  const restored = useRef(false)
  const userScrolled = useRef(false)
  const pinTop = useRef(false)
  const lastToasted = useRef('')
  const anchor = useRef<{ key: string; offset: number } | null>(null)
  const itemsRef = useRef(items)
  itemsRef.current = items
  /** Header height varies (the pinned-feeds row adds a line), so measure it. */
  const hh = () => (scrollRef.current?.parentElement?.querySelector<HTMLElement>('.header')?.offsetHeight ?? 56)

  /* ---------- initial load + restore reading position ---------- */
  /** Set while older pages load to reach the saved position (the list is hidden meanwhile). */
  const [restoring, setRestoring] = useState<LocalPos | null>(null)
  /** Bumped when loading is done; the layout effect below then scrolls, after React rendered the items. */
  const [restoreTick, setRestoreTick] = useState(0)
  const pendingScroll = useRef<{ pos: LocalPos | null; reached: boolean } | null>(null)

  useEffect(() => {
    let cancelled = false
    restored.current = false
    void (async () => {
      await controller.init()
      const pos = await loadPos()
      let reached = true
      if (pos) {
        const { items } = controller.store.getState()
        const far = !items.length || items[items.length - 1].sortAt > pos.sortAt
        if (far && !cancelled) setRestoring(pos)
        reached = await controller.loadUntil(pos.sortAt)
      }
      if (cancelled) return
      pendingScroll.current = { pos, reached }
      setRestoring(null)
      setRestoreTick((t) => t + 1)
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller])

  useLayoutEffect(() => {
    const p = pendingScroll.current
    if (!p) return
    pendingScroll.current = null
    if (p.pos) scrollToPosition(p.pos.postKey, p.pos.sortAt, false)
    restored.current = true
    recompute(false)
    if (p.pos && !p.reached) {
      const pos = p.pos
      toast(`Não deu para voltar até onde você parou (${shortAge(pos.sortAt)} atrás)`, {
        action: {
          label: 'Continuar buscando',
          run: async () => {
            setRestoring(pos)
            const ok = await controller.loadUntil(pos.sortAt, 120)
            pendingScroll.current = { pos, reached: ok }
            restored.current = false
            setRestoring(null)
            setRestoreTick((t) => t + 1)
          }
        }
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restoreTick])

  /** `key` is a TimelineItem key; falls back to the first entry at or before `sortAt`. */
  const scrollToPosition = useCallback((key: string, sortAt: string, smooth: boolean) => {
    const scroller = scrollRef.current
    if (!scroller) return
    const list = itemsRef.current
    const target = list.find((i) => i.key === key) ?? list.find((i) => i.sortAt <= sortAt)
    if (!target) return
    const el = scroller.querySelector<HTMLElement>(`[data-item="${CSS.escape(target.key)}"]`)
    if (!el) return
    scroller.scrollTo({
      top: scroller.scrollTop + offsetInView(scroller, el, hh()) - 4,
      behavior: smooth ? 'smooth' : 'auto'
    })
  }, [])

  /* ---------- keep the visible post fixed when items are prepended ---------- */
  const captureAnchor = useCallback(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    const els = scroller.querySelectorAll<HTMLElement>('[data-item]')
    for (const el of els) {
      const off = offsetInView(scroller, el, hh())
      if (off + el.offsetHeight > 0) {
        anchor.current = { key: el.dataset.item!, offset: off }
        return
      }
    }
  }, [])

  useLayoutEffect(() => {
    const scroller = scrollRef.current
    const a = anchor.current
    if (!scroller || !a || !restored.current) return
    if (pinTop.current) {
      // Nothing read yet and sitting at the top: show the new posts instead of holding position.
      pinTop.current = false
      scroller.scrollTop = 0
      return
    }
    const el = scroller.querySelector<HTMLElement>(`[data-item="${CSS.escape(a.key)}"]`)
    if (!el) return
    const delta = offsetInView(scroller, el, hh()) - a.offset
    if (Math.abs(delta) > 1) scroller.scrollTop += delta
  }, [items])

  /* ---------- unread counter + position push ---------- */
  const recompute = useCallback(
    (fromUser: boolean) => {
      const scroller = scrollRef.current
      if (!scroller) return
      captureAnchor()
      const a = anchor.current
      const list = itemsRef.current
      if (!a) return setUnread(0)
      let idx = list.findIndex((i) => i.key === a.key)
      if (idx < 0) idx = 0
      // At the very top everything is read.
      if (scroller.scrollTop < 8) idx = 0
      setUnread(idx)
      // Only real reading moves the synced position (not refreshes or re-renders).
      if (fromUser && restored.current && userScrolled.current) {
        const top = list[idx]
        if (top && !isHome) writeFeedPos(feedKey, { postKey: top.key, sortAt: top.sortAt })
        else if (top) {
          // Mastodon markers store home-timeline entry ids: a boost's own id, i.e. the item key.
          const masto = list.slice(idx).find((i) => i.post.network === 'mastodon')
          pushPosition({
            postKey: top.key,
            sortAt: top.sortAt,
            mastodonId: masto ? masto.key.replace(/^mastodon:/, '') : undefined
          })
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [captureAnchor, isHome, feedKey]
  )
  const onScroll = useCallback(() => recompute(true), [recompute])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const mark = () => (userScrolled.current = true)
    el.addEventListener('wheel', mark, { passive: true })
    el.addEventListener('keydown', mark)
    el.addEventListener('pointerdown', mark)
    return () => {
      el.removeEventListener('wheel', mark)
      el.removeEventListener('keydown', mark)
      el.removeEventListener('pointerdown', mark)
    }
  }, [])

  useEffect(() => {
    recompute(false)
  }, [items, recompute])

  /* ---------- refresh: timer, focus, after publishing ---------- */
  const refresh = useCallback(async () => {
    // Not while the saved position is being restored: the jump must land first.
    if (!restored.current) return
    captureAnchor()
    const atTop = (scrollRef.current?.scrollTop ?? 0) < 8
    pinTop.current = atTop && !userScrolled.current
    await controller.refresh()
  }, [captureAnchor, controller])

  useEffect(() => {
    const id = setInterval(() => void refresh(), 90_000)
    return () => clearInterval(id)
  }, [refresh])

  useEffect(() => {
    if (publishTick) void refresh()
  }, [publishTick, refresh])

  // When the window regains focus, refresh and check if another device moved ahead.
  useEffect(() => {
    const onFocus = async () => {
      void refresh()
      if (!isHome || !isVisible()) return
      const local = readLocal()
      const pulled = await pullPosition().catch(() => null)
      if (!pulled || pulled.source === 'local') return
      const p = pulled.position
      if (local && p.postKey === local.postKey) return
      if (local && p.updatedAt <= local.updatedAt) return
      // Offer each remote position once, not on every focus.
      if (lastToasted.current === p.updatedAt) return
      lastToasted.current = p.updatedAt
      toast(`Você leu até ${shortAge(p.sortAt)} atrás ${p.device ? `no ${p.device}` : 'em outro dispositivo'}`, {
        action: {
          label: 'Ir',
          run: async () => {
            await controller.loadUntil(p.sortAt)
            requestAnimationFrame(() => scrollToPosition(p.postKey, p.sortAt, true))
          }
        }
      })
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [controller, refresh, scrollToPosition, toast])

  /* ---------- keyboard: j/k/l/t/r/q/enter/. ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isVisible()) return
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return
      if (useApp.getState().composer.open || useApp.getState().lightbox) return
      // Let focused buttons/links handle their own Enter/Space.
      if ((e.key === 'Enter' || e.key === ' ') && t.closest('button, a, select')) return
      const list = items
      if (e.key === 'j' || e.key === 'k') {
        if (!list.length) return
        e.preventDefault()
        userScrolled.current = true
        const base = focusIdx < 0 ? unread : focusIdx
        const next = Math.max(0, Math.min(list.length - 1, base + (e.key === 'j' ? 1 : -1)))
        setFocusKey(list[next].key)
        const el = scrollRef.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(list[next].key)}"]`)
        // Keyboard navigation is used hundreds of times: jump instantly, never animate.
        el?.scrollIntoView({ block: 'start' })
        recompute(true)
        if (next >= list.length - 4) void controller.loadOlder()
      } else if (focusIdx >= 0 && list[focusIdx]) {
        const post = list[focusIdx].post
        if (e.key === 'l') void toggleInteraction(post, 'like')
        else if (e.key === 't') void toggleInteraction(post, 'repost')
        else if (e.key === 's') void toggleBookmark(post)
        else if (e.key === 'r') useApp.getState().openComposer({ replyTo: post })
        else if (e.key === 'q') useApp.getState().openComposer({ quote: post })
        else if (e.key === 'Enter' || e.key === 'o') openThread(post)
        else if (e.key === '.') void refresh()
        else return
        e.preventDefault()
      } else if (e.key === '.') {
        void refresh()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, focusIdx, unread, controller, refresh, recompute])

  /* ---------- filter menu ---------- */
  const menu = useMenu()
  const setF = (patch: Partial<Filter>) => {
    const f = { ...filter, ...patch }
    setFilter(f)
    try {
      localStorage.setItem(FILTER_KEY, JSON.stringify(f))
    } catch {
      /* ignore */
    }
  }
  const mark = (on: boolean) => (on ? <Check size={16} /> : <span style={{ width: 16 }} />)
  const filterItems: MenuEntry[] = [
    { label: 'Todas as redes', icon: mark(filter.networks === 'all'), run: () => setF({ networks: 'all' }) },
    ...(isHome && bluesky
      ? [{ label: 'Só Bluesky', icon: <BlueskyIcon size={16} style={{ color: 'var(--bsky)' }} />, run: () => setF({ networks: ['bluesky'] }) }]
      : []),
    ...(isHome && mastodon
      ? [{ label: 'Só Mastodon', icon: <MastodonIcon size={16} style={{ color: 'var(--masto)' }} />, run: () => setF({ networks: ['mastodon'] }) }]
      : []),
    'separator',
    { label: 'Mostrar reposts', icon: mark(filter.reposts), run: () => setF({ reposts: !filter.reposts }) },
    { label: 'Mostrar respostas', icon: mark(filter.replies), run: () => setF({ replies: !filter.replies }) }
  ]
  const filtered = filter.networks !== 'all' || !filter.reposts || !filter.replies

  const guest = isHome && bluesky?.guest
  const firstLoad = state.refreshing && !state.items.length

  return (
    <Page
      title={isHome ? 'Timeline' : feed.name}
      subtitle={
        guest ? (
          'Descobrir · Bluesky'
        ) : !isHome ? (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <NetworkIcon network={feed.network} size={12} style={{ color: `var(--${feed.network === 'bluesky' ? 'bsky' : 'masto'})` }} />
            {feed.network === 'bluesky' ? 'Bluesky' : 'Mastodon'} · {feed.kind === 'feed' ? 'Feed' : 'Lista'}
          </span>
        ) : undefined
      }
      headerExtra={switcher}
      scrollRef={scrollRef}
      onScroll={onScroll}
      onEndReached={() => void controller.loadOlder()}
      actions={
        <>
          <AnimatePresence>
            {unread > 0 && (
              <motion.button
                key="pill"
                className="unread-pill"
                title="Voltar ao topo"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.12 } }}
                transition={{ type: 'spring', duration: 0.3, bounce: 0.15 }}
                onClick={() => {
                  scrollRef.current?.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' })
                  setFocusKey(null)
                }}
              >
                <AnimatedNumber value={unread} format={(n) => String(n)} />
              </motion.button>
            )}
          </AnimatePresence>
          {!isHome && (
            <button
              className="icon-btn glass"
              title={pinned ? 'Desafixar da página inicial' : 'Fixar na página inicial'}
              aria-label={pinned ? 'Desafixar da página inicial' : 'Fixar na página inicial'}
              aria-pressed={pinned}
              onClick={() => togglePin(feed)}
              style={pinned ? { color: 'var(--accent)' } : undefined}
            >
              {pinned ? <PinOff size={18} /> : <Pin size={18} />}
            </button>
          )}
          <button className="icon-btn glass" title="Atualizar (.)" aria-label="Atualizar" onClick={() => void refresh()}>
            <motion.span
              animate={{ rotate: state.refreshing ? 360 : 0 }}
              transition={state.refreshing ? { repeat: Infinity, duration: 0.9, ease: 'linear' } : { duration: 0.3 }}
              style={{ display: 'grid' }}
            >
              <RotateCw size={18} />
            </motion.span>
          </button>
          <button
            className="icon-btn glass"
            title="Filtrar"
            aria-label="Filtrar timeline"
            onClick={menu.openAt}
            style={filtered ? { color: 'var(--accent)', background: 'var(--accent-soft)' } : undefined}
          >
            <ListFilter size={19} />
          </button>
          <Menu anchor={menu.anchor} items={filterItems} onClose={menu.close} />
        </>
      }
    >
      {guest && (
        <div className="guest-banner">
          Você está vendo o feed Descobrir do Bluesky sem conta.
          <button onClick={() => useApp.getState().selectTab('settings')}>Entrar</button>
        </div>
      )}
      {firstLoad && !restoring && <PostSkeleton count={6} />}
      {restoring && (
        <>
          <div className="restore-note" role="status">
            Voltando para onde você parou · {shortAge(restoring.sortAt)} atrás
          </div>
          <PostSkeleton count={5} />
        </>
      )}
      {!restoring && !firstLoad && !items.length && !state.loadingOlder && (
        <EmptyState
          title={state.error ? 'Não foi possível carregar' : 'Nada por aqui ainda'}
          text={state.error ?? (isHome ? 'Siga algumas pessoas para encher sua timeline.' : 'Quando houver posts aqui, eles aparecem nesta tela.')}
          action={
            <button className="pill-btn accent" onClick={() => void refresh()}>
              Tentar de novo
            </button>
          }
        />
      )}
      <div className="timeline-list">
        {!restoring && items.map((item, i) => (
          <TimelineRow
            key={item.key}
            item={item}
            index={i}
            fresh={state.freshKeys.has(item.key)}
            focused={i === focusIdx}
            animateIn={!restored.current && i < 10 && !reduceMotion}
          />
        ))}
      </div>
      {!restoring && state.loadingOlder && items.length > 0 && <PostSkeleton count={2} />}
      {!restoring && !state.loadingOlder && items.length > 0 && state.sources.every((s) => s.exhausted) && (
        <div className="end-of-feed">Você chegou ao fim. 🌊</div>
      )}
    </Page>
  )
}

function TimelineRow({
  item,
  index,
  fresh,
  focused,
  animateIn
}: {
  item: TimelineItem
  index: number
  fresh: boolean
  focused: boolean
  animateIn: boolean
}) {
  return (
    <motion.div
      data-item={item.key}
      className={fresh ? 'fresh-item' : undefined}
      initial={animateIn ? { opacity: 0, y: 14 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 380, damping: 34, delay: animateIn ? index * 0.035 : 0 }}
    >
      <PostCard item={item} focused={focused} />
      <div className="post-sep" />
    </motion.div>
  )
}

/* ================= Home: unified timeline + pinned lists/feeds ================= */

export function TimelineView() {
  const pinned = useApp((s) => s.settings.pinnedFeeds)
  const homeFeed = useApp((s) => s.settings.homeFeed)
  const updateSettings = useApp((s) => s.updateSettings)
  const bluesky = useApp((s) => s.bluesky)
  const mastodon = useApp((s) => s.mastodon)
  const reduceMotion = useApp((s) => s.settings.reduceMotion)

  // Only feeds whose account is connected (guest mode can't read lists).
  const available = pinned.filter((l) => (l.network === 'bluesky' ? bluesky && !bluesky.guest : mastodon))
  const current = available.some((l) => l.key === homeFeed) ? homeFeed : 'home'
  const [visited, setVisited] = useState<Set<string>>(() => new Set([current]))
  useEffect(() => {
    setVisited((v) => (v.has(current) ? v : new Set([...v, current])))
  }, [current])

  const menu = useMenu()
  const [menuFor, setMenuFor] = useState<ListInfo | null>(null)

  const switcherRow = available.length ? (
    <div className="feed-switcher" role="tablist" aria-label="Feeds fixados">
      {[{ key: 'home', name: 'Timeline' } as const, ...available].map((f) => {
        const active = f.key === current
        const list = f.key === 'home' ? null : (f as ListInfo)
        return (
          <button
            key={f.key}
            role="tab"
            aria-selected={active}
            className={`feed-pill ${active ? 'active' : ''}`}
            onClick={() => updateSettings({ homeFeed: f.key })}
            onContextMenu={(e) => {
              if (!list) return
              setMenuFor(list)
              menu.openAt(e)
            }}
            title={list ? `${list.name} · clique com o botão direito para desafixar` : 'Timeline'}
          >
            {active && (
              <motion.span
                layoutId="feed-pill-bg"
                className="feed-pill-bg"
                transition={reduceMotion ? { duration: 0 } : { type: 'spring', duration: 0.3, bounce: 0.15 }}
              />
            )}
            {list ? (
              list.avatar ? (
                <img className="feed-pill-avatar" src={list.avatar} alt="" />
              ) : (
                <NetworkIcon network={list.network} size={13} className={`feed-pill-net ${list.network}`} />
              )
            ) : (
              <Newspaper size={14} />
            )}
            <span>{f.name}</span>
          </button>
        )
      })}
    </div>
  ) : null
  // Each feed's header only reserves the row; the real switcher is drawn once on top so the
  // highlight can slide between feeds.
  const switcher = switcherRow ? <div className="feed-switcher-spacer" /> : undefined

  const slots: ('home' | ListInfo)[] = ['home', ...available]
  return (
    <>
      {slots
        .filter((f) => visited.has(f === 'home' ? 'home' : f.key))
        .map((f) => {
          const key = f === 'home' ? 'home' : f.key
          const active = key === current
          return (
            // Every visited feed stays mounted (hidden) so switching back keeps its scroll.
            <div key={key} className="feed-slot" style={{ visibility: active ? 'visible' : 'hidden' }} inert={!active}>
              <FeedView feed={f} switcher={switcher} />
            </div>
          )
        })}
      {switcherRow && <div className="feed-switcher-layer">{switcherRow}</div>}
      <Menu
        anchor={menu.anchor}
        onClose={menu.close}
        items={menuFor ? [{ label: 'Desafixar da página inicial', icon: <PinOff size={16} />, run: () => togglePin(menuFor) }] : []}
      />
    </>
  )
}
