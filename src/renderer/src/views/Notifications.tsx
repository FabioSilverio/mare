import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'motion/react'
import {
  AtSign,
  BarChart3,
  Bell,
  Heart,
  MessageCircle,
  Quote,
  Repeat2,
  RotateCw,
  UserPlus,
  type LucideIcon
} from 'lucide-react'
import type { AppNotification, Author, Network, NotificationKind, Post, SocialClient } from '@/lib/types'
import { errorMessage, openProfile, openThread, useApp } from '@/lib/store'
import { shortAge } from '@/lib/time'
import { Page, EmptyState, PostSkeleton, Spinner } from '@/components/Page'
import { PostCard } from '@/components/PostCard'
import { Avatar } from '@/components/Avatar'
import { DisplayName } from '@/components/RichTextView'
import { NetworkIcon } from '@/components/Icons'
import './notifications.css'

/* ---------------- helpers ---------------- */

const GROUP_WINDOW_MS = 48 * 3600 * 1000
const MAX_STACK = 6
const MENTION_KINDS: NotificationKind[] = ['mention', 'reply', 'quote']

type Filter = 'all' | 'mentions'
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Tudo' },
  { id: 'mentions', label: 'Menções' }
]

/** Connected, non-guest clients. */
function activeClients(): SocialClient[] {
  const s = useApp.getState()
  const list: SocialClient[] = []
  if (s.bluesky && !s.bluesky.guest) list.push(s.bluesky)
  if (s.mastodon) list.push(s.mastodon)
  return list
}

/** Total unread notifications across connected accounts. Errors count as 0. */
export async function fetchUnreadNotificationCount(): Promise<number> {
  const counts = await Promise.all(
    activeClients().map((c) => c.unreadNotificationCount().catch(() => 0))
  )
  return counts.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0)
}

const KIND_META: Record<NotificationKind, { icon: LucideIcon; tone: string }> = {
  like: { icon: Heart, tone: 'var(--like)' },
  repost: { icon: Repeat2, tone: 'var(--repost)' },
  follow: { icon: UserPlus, tone: 'var(--accent)' },
  quote: { icon: Quote, tone: 'var(--accent)' },
  mention: { icon: AtSign, tone: 'var(--accent)' },
  reply: { icon: MessageCircle, tone: 'var(--accent)' },
  poll: { icon: BarChart3, tone: 'var(--accent)' },
  other: { icon: Bell, tone: 'var(--text-2)' }
}

const POST_HEAD: Record<string, string> = {
  reply: 'Respondeu a você',
  mention: 'Mencionou você',
  quote: 'Citou seu post'
}

interface GroupRow {
  type: 'group'
  key: string
  kind: NotificationKind
  items: AppNotification[]
  actors: Author[]
  subject?: Post
  post?: Post
  createdAt: string
  network: Network
}
interface PostRow {
  type: 'post'
  key: string
  n: AppNotification
}
type Row = GroupRow | PostRow

function toGroup(n: AppNotification): GroupRow {
  return {
    type: 'group',
    key: n.key,
    kind: n.kind,
    items: [n],
    actors: [n.actor],
    subject: n.subject,
    post: n.post,
    createdAt: n.createdAt,
    network: n.network
  }
}

/** Collapse like / repost / follow notifications for the same subject within 48h. Input is newest-first. */
function buildRows(list: AppNotification[]): Row[] {
  const rows: Row[] = []
  const open = new Map<string, GroupRow>()
  for (const n of list) {
    if (MENTION_KINDS.includes(n.kind) && n.post) {
      rows.push({ type: 'post', key: n.key, n })
      continue
    }
    if (n.kind === 'like' || n.kind === 'repost' || n.kind === 'follow') {
      const subjectKey = n.kind === 'follow' ? '' : (n.subject?.key ?? n.key)
      const gk = `${n.kind}|${n.network}|${subjectKey}`
      const g = open.get(gk)
      if (g && Date.parse(g.createdAt) - Date.parse(n.createdAt) <= GROUP_WINDOW_MS) {
        g.items.push(n)
        if (!g.actors.some((a) => a.network === n.actor.network && a.id === n.actor.id)) g.actors.push(n.actor)
        continue
      }
      const row = toGroup(n)
      open.set(gk, row)
      rows.push(row)
      continue
    }
    rows.push(toGroup(n))
  }
  return rows
}

function ActorsLabel({ actors }: { actors: Author[] }) {
  const first = (
    <strong>
      <DisplayName name={actors[0].displayName} emojis={actors[0].emojis} />
    </strong>
  )
  if (actors.length === 1) return first
  if (actors.length === 2) {
    return (
      <>
        {first} e{' '}
        <strong>
          <DisplayName name={actors[1].displayName} emojis={actors[1].emojis} />
        </strong>
      </>
    )
  }
  return (
    <>
      {first} e mais {actors.length - 1}
    </>
  )
}

function groupVerb(kind: NotificationKind, plural: boolean): string {
  switch (kind) {
    case 'like':
      return plural ? 'curtiram seu post' : 'curtiu seu post'
    case 'repost':
      return plural ? 'repostaram seu post' : 'repostou seu post'
    case 'follow':
      return plural ? 'começaram a seguir você' : 'começou a seguir você'
    case 'quote':
      return plural ? 'citaram seu post' : 'citou seu post'
    case 'poll':
      return 'encerrou uma enquete em que você votou'
    default:
      return plural ? 'interagiram com você' : 'interagiu com você'
  }
}

/* ---------------- rows ---------------- */

function NotifGroupRow({ row, unread, reduce }: { row: GroupRow; unread: boolean; reduce: boolean }) {
  const meta = KIND_META[row.kind]
  const Icon = meta.icon
  const shown = row.actors.slice(0, MAX_STACK)
  const extra = row.actors.length - shown.length
  const preview = row.subject ?? row.post
  const previewText = preview ? preview.plainText.trim() || (preview.media.length ? 'Mídia' : '') : ''

  const open = () => {
    if (row.kind === 'follow') return openProfile(row.actors[0])
    const target = row.subject ?? row.post
    if (target) return openThread(target)
    openProfile(row.actors[0])
  }

  return (
    <div
      className={`notif-row ${unread ? 'unread' : ''}`}
      role="button"
      tabIndex={0}
      onClick={open}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          open()
        }
      }}
    >
      <span className="notif-icon" style={{ ['--tone' as string]: meta.tone }}>
        <Icon size={20} fill={row.kind === 'like' ? 'currentColor' : 'none'} strokeWidth={row.kind === 'like' ? 0 : 2} />
      </span>
      <div className="notif-body">
        <div className="notif-stack">
          {shown.map((a, i) => (
            <motion.span
              key={`${a.network}:${a.id}`}
              className="notif-stack-item"
              initial={reduce ? false : { scale: 0.5, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 520, damping: 32, delay: reduce ? 0 : i * 0.04 }}
              style={{ zIndex: MAX_STACK - i }}
            >
              <Avatar
                author={a}
                size={row.actors.length === 1 ? 36 : 32}
                ring={false}
                onClick={(e) => {
                  e.stopPropagation()
                  openProfile(a)
                }}
              />
            </motion.span>
          ))}
          {extra > 0 && <span className="notif-stack-more">+{extra}</span>}
        </div>
        <div className="notif-text">
          {row.kind === 'poll' && !row.actors.length ? null : <ActorsLabel actors={row.actors} />}{' '}
          {groupVerb(row.kind, row.actors.length > 1)}
          <span className={`notif-net ${row.network}`}>
            <NetworkIcon network={row.network} size={12} />
          </span>
          <span className="notif-time">{shortAge(row.createdAt)}</span>
        </div>
        {previewText && <div className="notif-quote">{previewText}</div>}
      </div>
    </div>
  )
}

function NotifPostRow({ n, unread }: { n: AppNotification; unread: boolean }) {
  const meta = KIND_META[n.kind]
  const Icon = meta.icon
  return (
    <div className={`notif-post ${unread ? 'unread' : ''}`}>
      <div className="notif-post-head">
        <span className="ico" style={{ color: meta.tone }}>
          <Icon size={15} />
        </span>
        {POST_HEAD[n.kind] ?? 'Interagiu com você'}
      </div>
      <PostCard post={n.post!} />
    </div>
  )
}

/* ---------------- view ---------------- */

export function NotificationsView() {
  const bluesky = useApp((s) => s.bluesky)
  const mastodon = useApp((s) => s.mastodon)
  const reduce = useApp((s) => s.settings.reduceMotion)
  const selectTab = useApp((s) => s.selectTab)

  const clients = useMemo(() => {
    const list: SocialClient[] = []
    if (bluesky && !bluesky.guest) list.push(bluesky)
    if (mastodon) list.push(mastodon)
    return list
  }, [bluesky, mastodon])
  const clientsRef = useRef(clients)
  clientsRef.current = clients

  const [filter, setFilter] = useState<Filter>('all')
  const [items, setItems] = useState<AppNotification[]>([])
  const [loading, setLoading] = useState(false)
  const [initial, setInitial] = useState(true)
  const [error, setError] = useState<string | undefined>()
  const [done, setDone] = useState(false)
  /** Keys of unread notifications currently highlighted (fades away after ~2s on screen). */
  const [highlight, setHighlight] = useState<Set<string>>(() => new Set())

  const sources = useRef(new Map<Network, { client: SocialClient; cursor?: string; done: boolean }>())
  const gen = useRef(0)
  const busy = useRef(false)

  const load = useCallback(async (reset: boolean) => {
    if (reset) {
      gen.current++
      busy.current = false
      sources.current = new Map(clientsRef.current.map((c) => [c.network, { client: c, done: false }]))
      setDone(false)
      setError(undefined)
    }
    if (busy.current) return
    const pending = [...sources.current.values()].filter((s) => !s.done)
    if (!pending.length) {
      setDone(true)
      setInitial(false)
      return
    }
    busy.current = true
    setLoading(true)
    const g = gen.current
    const results = await Promise.allSettled(pending.map((s) => s.client.notifications(s.cursor)))
    if (g !== gen.current) return

    const fresh: AppNotification[] = []
    const failures: string[] = []
    results.forEach((r, i) => {
      const src = pending[i]
      if (r.status === 'fulfilled') {
        src.cursor = r.value.cursor
        src.done = !r.value.cursor || r.value.items.length === 0
        fresh.push(...r.value.items)
      } else {
        failures.push(errorMessage(r.reason))
        // Don't hammer a failing source while scrolling; a manual refresh retries it.
        src.done = true
      }
    })

    setItems((prev) => {
      const base = reset ? [] : prev
      const seen = new Set(base.map((n) => n.key))
      const merged = [...base, ...fresh.filter((n) => !seen.has(n.key))]
      return merged.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    })
    const unreadKeys = fresh.filter((n) => !n.read).map((n) => n.key)
    if (unreadKeys.length) setHighlight((prev) => new Set([...prev, ...unreadKeys]))

    if (failures.length === results.length) setError(failures[0])
    else if (failures.length) useApp.getState().toast('Não foi possível carregar parte das notificações.', { tone: 'error' })
    setDone([...sources.current.values()].every((s) => s.done))
    setInitial(false)
    busy.current = false
    setLoading(false)
  }, [])

  // (Re)load when the connected accounts change.
  useEffect(() => {
    if (!clients.length) {
      gen.current++
      busy.current = false
      setItems([])
      setLoading(false)
      setInitial(false)
      return
    }
    setInitial(true)
    void load(true)
  }, [clients, load])

  // Mark as seen on mount and whenever newer items arrive.
  const newestKey = items[0]?.key
  useEffect(() => {
    if (!newestKey) return
    for (const c of clientsRef.current) void c.markNotificationsSeen().catch(() => undefined)
    useApp.getState().setUnread({ notifications: 0 })
  }, [newestKey])

  // Fade the unread tint ~2s after the batch became visible.
  useEffect(() => {
    if (!highlight.size) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const arm = () => {
      timer = setTimeout(() => setHighlight(new Set()), 2000)
    }
    const onVis = () => {
      if (document.hidden) clearTimeout(timer)
      else {
        clearTimeout(timer)
        arm()
      }
    }
    if (!document.hidden) arm()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [highlight])

  const visible = useMemo(
    () => (filter === 'mentions' ? items.filter((n) => MENTION_KINDS.includes(n.kind)) : items),
    [items, filter]
  )
  const rows = useMemo(() => buildRows(visible), [visible])

  // The mentions filter can leave the list too short to scroll; keep pulling pages (bounded).
  const autoFill = useRef(0)
  useEffect(() => {
    autoFill.current = 0
  }, [filter, clients])
  useEffect(() => {
    if (filter !== 'mentions' || loading || done || initial || error) return
    if (rows.length < 8 && autoFill.current < 6) {
      autoFill.current++
      void load(false)
    }
  }, [filter, rows.length, loading, done, initial, error, load])

  const loadMore = useCallback(() => void load(false), [load])
  const refresh = useCallback(() => {
    setItems([])
    setHighlight(new Set())
    setInitial(true)
    void load(true)
  }, [load])

  const spring = reduce ? { duration: 0 } : { type: 'spring' as const, stiffness: 520, damping: 38 }

  const actions = clients.length ? (
    <>
      <div className="segmented" role="tablist" aria-label="Filtrar notificações">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            role="tab"
            aria-selected={filter === f.id}
            className={filter === f.id ? 'active' : ''}
            onClick={() => setFilter(f.id)}
          >
            {filter === f.id && <motion.span layoutId="notif-filter-bg" className="seg-bg" transition={spring} />}
            {f.label}
          </button>
        ))}
      </div>
      <button className="icon-btn" onClick={refresh} disabled={loading} aria-label="Atualizar" title="Atualizar">
        <RotateCw size={18} className={loading ? 'notif-spin' : undefined} />
      </button>
    </>
  ) : undefined

  let body: React.ReactNode
  if (!clients.length) {
    body = (
      <EmptyState
        icon={<Bell size={36} />}
        title="Nenhuma conta conectada"
        text="Conecte uma conta do Bluesky ou do Mastodon para ver suas notificações."
        action={
          <button className="pill-btn accent" onClick={() => selectTab('settings')}>
            Conectar uma conta
          </button>
        }
      />
    )
  } else if (initial && !items.length && !error) {
    body = <PostSkeleton count={5} />
  } else if (error && !items.length) {
    body = (
      <EmptyState
        icon={<Bell size={36} />}
        title="Não foi possível carregar"
        text={error}
        action={
          <button className="pill-btn accent" onClick={refresh}>
            Tentar de novo
          </button>
        }
      />
    )
  } else if (!rows.length && !loading) {
    body = (
      <EmptyState
        icon={<Bell size={36} />}
        title={filter === 'mentions' ? 'Nenhuma menção por aqui' : 'Tudo tranquilo por aqui'}
        text={
          filter === 'mentions'
            ? 'Quando alguém responder, citar ou mencionar você, aparece aqui.'
            : 'Curtidas, reposts, seguidores e menções vão aparecer nesta tela.'
        }
      />
    )
  } else {
    body = (
      <>
        {rows.map((row, i) => {
          const unread =
            row.type === 'post' ? highlight.has(row.n.key) : row.items.some((n) => highlight.has(n.key))
          return (
            <motion.div
              key={row.key}
              initial={reduce ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 460, damping: 34, delay: reduce ? 0 : Math.min(i, 8) * 0.025 }}
            >
              {row.type === 'post' ? (
                <NotifPostRow n={row.n} unread={unread} />
              ) : (
                <NotifGroupRow row={row} unread={unread} reduce={reduce} />
              )}
              {i < rows.length - 1 && <div className="post-sep" />}
            </motion.div>
          )
        })}
        {loading && <Spinner />}
        {done && rows.length > 0 && (
          <div className="center-msg" style={{ padding: '28px 24px' }}>
            Você chegou ao fim.
          </div>
        )}
      </>
    )
  }

  return (
    <Page title="Notificações" actions={actions} onEndReached={clients.length ? loadMore : undefined}>
      {body}
    </Page>
  )
}
