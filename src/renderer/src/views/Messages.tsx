import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ArrowUp, ChevronLeft, Info, MessageCircle, RotateCw } from 'lucide-react'
import { Page, EmptyState, Spinner } from '@/components/Page'
import { Avatar } from '@/components/Avatar'
import { NetworkIcon } from '@/components/Icons'
import { RichTextView, DisplayName } from '@/components/RichTextView'
import { clientFor, errorMessage, openProfile, useApp } from '@/lib/store'
import { shortAge } from '@/lib/time'
import type { Author, Conversation, Message, Network, RichText } from '@/lib/types'
import './messages.css'

const SPRING = { type: 'spring', stiffness: 500, damping: 36 } as const
const READ_EVENT = 'mare:convo-read'

function useMotionMode() {
  const reduce = useApp((s) => s.settings.reduceMotion)
  return reduce ? 'always' : 'user'
}

function conversationName(c: Conversation): string {
  const names = c.members.map((m) => m.displayName || m.handle).filter(Boolean)
  return names.length ? names.join(', ') : 'Conversa'
}

function ts(iso: string | undefined): number {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isNaN(t) ? 0 : t
}

/** Bluesky chat answers with 401/403 or a "bad token scope" error when the app password has no DM access. */
function isDmAccessError(err: unknown): boolean {
  const e = err as { status?: number; error?: string; message?: string } | null
  if (!e) return false
  if (e.status === 401 || e.status === 403) return true
  const text = `${e.error ?? ''} ${e.message ?? ''}`.toLowerCase()
  return /scope|token|auth|permission|privileg|not allowed|forbidden|unauthori[sz]ed/.test(text)
}

/* ====================================================================== */
/*  Conversation list                                                      */
/* ====================================================================== */

export function MessagesView() {
  const bluesky = useApp((s) => s.bluesky)
  const mastodon = useApp((s) => s.mastodon)
  const push = useApp((s) => s.push)
  const setUnread = useApp((s) => s.setUnread)
  const mode = useMotionMode()

  const blueskyClient = bluesky && !bluesky.guest ? bluesky : null

  const [byNet, setByNet] = useState<Partial<Record<Network, Conversation[]>>>({})
  const [errors, setErrors] = useState<Partial<Record<Network, { message: string; dmAccess: boolean }>>>({})
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [readKeys, setReadKeys] = useState<Set<string>>(new Set())
  const busy = useRef(false)
  const firstPaint = useRef(true)

  const load = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    setLoading(true)
    const nets: { network: Network; client: NonNullable<ReturnType<typeof clientFor>> }[] = []
    if (blueskyClient) nets.push({ network: 'bluesky', client: blueskyClient })
    if (mastodon) nets.push({ network: 'mastodon', client: mastodon })
    const results = await Promise.allSettled(nets.map((n) => n.client.conversations()))
    setByNet((prev) => {
      const next: Partial<Record<Network, Conversation[]>> = {}
      nets.forEach((n, i) => {
        const r = results[i]
        next[n.network] = r.status === 'fulfilled' ? r.value.items : (prev[n.network] ?? [])
      })
      return next
    })
    setErrors(() => {
      const next: Partial<Record<Network, { message: string; dmAccess: boolean }>> = {}
      nets.forEach((n, i) => {
        const r = results[i]
        if (r.status === 'rejected')
          next[n.network] = { message: errorMessage(r.reason), dmAccess: n.network === 'bluesky' && isDmAccessError(r.reason) }
      })
      return next
    })
    if (results.some((r) => r.status === 'fulfilled')) setReadKeys(new Set())
    setLoaded(true)
    setLoading(false)
    busy.current = false
  }, [blueskyClient, mastodon])

  useEffect(() => {
    if (!blueskyClient && !mastodon) {
      setByNet({})
      setErrors({})
      setLoaded(true)
      setLoading(false)
      return
    }
    void load()
    const id = setInterval(() => {
      if (!document.hidden) void load()
    }, 20000)
    return () => clearInterval(id)
  }, [load, blueskyClient, mastodon])

  // A conversation opened in ConversationView tells us it has been read.
  useEffect(() => {
    const onRead = (e: Event) => {
      const key = (e as CustomEvent<string>).detail
      setReadKeys((prev) => new Set(prev).add(key))
    }
    window.addEventListener(READ_EVENT, onRead)
    return () => window.removeEventListener(READ_EVENT, onRead)
  }, [])

  const conversations = useMemo(() => {
    const all = [...(byNet.bluesky ?? []), ...(byNet.mastodon ?? [])].map((c) =>
      readKeys.has(c.key) ? { ...c, unread: 0 } : c
    )
    return all.sort((a, b) => ts(b.lastMessage?.createdAt) - ts(a.lastMessage?.createdAt))
  }, [byNet, readKeys])

  const totalUnread = useMemo(() => conversations.reduce((n, c) => n + c.unread, 0), [conversations])
  useEffect(() => {
    if (loaded) setUnread({ messages: totalUnread })
  }, [loaded, totalUnread, setUnread])

  useEffect(() => {
    if (loaded) firstPaint.current = false
  }, [loaded])

  const notices = (['bluesky', 'mastodon'] as Network[]).filter((n) => errors[n])
  const noAccount = !blueskyClient && !mastodon

  return (
    <MotionConfig reducedMotion={mode}>
      <Page
        title="Mensagens"
        actions={
          !noAccount && (
            <button className="icon-btn" onClick={() => void load()} aria-label="Atualizar" title="Atualizar">
              <motion.span
                style={{ display: 'grid' }}
                animate={loading ? { rotate: 360 } : { rotate: 0 }}
                transition={loading ? { repeat: Infinity, ease: 'linear', duration: 0.9 } : SPRING}
              >
                <RotateCw size={18} />
              </motion.span>
            </button>
          )
        }
      >
        <AnimatePresence initial={false}>
          {notices.map((net) => {
            const err = errors[net]!
            return (
              <motion.div
                key={net}
                className={`notice ${err.dmAccess ? '' : 'error'}`}
                initial={{ opacity: 0, y: -8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={SPRING}
              >
                {err.dmAccess ? <Info size={18} /> : <AlertCircle size={18} />}
                <div>
                  {err.dmAccess ? (
                    <>
                      <b>Sem acesso às mensagens diretas do Bluesky</b>
                      Sua senha de app não tem permissão para mensagens. Crie uma nova senha de app em{' '}
                      <button className="link" style={{ marginTop: 0 }} onClick={() => void window.mare.openExternal('https://bsky.app/settings/app-passwords')}>
                        bsky.app/settings/app-passwords
                      </button>{' '}
                      marcando <b style={{ display: 'inline' }}>“Permitir acesso às mensagens diretas”</b>, depois desconecte e entre de novo em
                      Configurações.
                    </>
                  ) : (
                    <>
                      <b>Não foi possível carregar as mensagens do {net === 'bluesky' ? 'Bluesky' : 'Mastodon'}</b>
                      {err.message}
                      <div>
                        <button className="link" onClick={() => void load()}>
                          Tentar de novo
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </motion.div>
            )
          })}
        </AnimatePresence>

        {noAccount ? (
          <EmptyState
            icon={<MessageCircle size={40} strokeWidth={1.5} />}
            title="Entre para ver suas mensagens"
            text="Conecte uma conta em Configurações para conversar por mensagem direta."
          />
        ) : !loaded ? (
          <div className="convo-list">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="convo-row" style={{ pointerEvents: 'none' }}>
                <div className="skeleton" style={{ width: 52, height: 52, borderRadius: '50%' }} />
                <div>
                  <div className="skeleton" style={{ width: '34%', height: 14 }} />
                  <div className="skeleton" style={{ width: '70%', height: 12, marginTop: 9 }} />
                </div>
                <div className="skeleton" style={{ width: 28, height: 12 }} />
              </div>
            ))}
          </div>
        ) : conversations.length === 0 ? (
          notices.length === 0 && (
            <EmptyState
              icon={<MessageCircle size={40} strokeWidth={1.5} />}
              title="Nenhuma conversa ainda"
              text="Quando você trocar mensagens diretas, elas aparecem aqui."
            />
          )
        ) : (
          <div className="convo-list">
            {conversations.map((c, i) => (
              <ConversationRow
                key={c.key}
                conversation={c}
                index={firstPaint.current ? Math.min(i, 10) : 0}
                onOpen={() => push({ type: 'conversation', conversation: c })}
              />
            ))}
          </div>
        )}
        {loading && !loaded && <Spinner />}
      </Page>
    </MotionConfig>
  )
}

function ConversationRow({ conversation: c, index, onOpen }: { conversation: Conversation; index: number; onOpen: () => void }) {
  const group = c.members.length > 1
  const name = conversationName(c)
  const last = c.lastMessage
  return (
    <motion.button
      layout="position"
      className={`convo-row ${c.unread > 0 ? 'unread' : ''}`}
      onClick={onOpen}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING, delay: index * 0.03 }}
      whileTap={{ scale: 0.985 }}
    >
      <div className={`convo-avatars ${group ? 'stack' : ''}`}>
        {group ? (
          <>
            <Avatar author={c.members[0]} size={34} ring={false} />
            <Avatar author={c.members[1]} size={34} ring={false} />
          </>
        ) : c.members[0] ? (
          <Avatar author={c.members[0]} size={52} />
        ) : (
          <div className="skeleton" style={{ width: 52, height: 52, borderRadius: '50%' }} />
        )}
      </div>
      <div className="convo-main">
        <div className="convo-top">
          <span className="convo-name">{group ? name : <DisplayName name={c.members[0]?.displayName || c.members[0]?.handle || name} emojis={c.members[0]?.emojis} />}</span>
          <span className={`convo-net ${c.network}`}>
            <NetworkIcon network={c.network} size={13} />
          </span>
        </div>
        <div className="convo-preview">{last ? `${last.fromMe ? 'Você: ' : ''}${last.text.replace(/\s+/g, ' ')}` : 'Sem mensagens'}</div>
      </div>
      <div className="convo-side">
        <span className="convo-time">{last ? shortAge(last.createdAt) : ''}</span>
        <AnimatePresence>
          {c.unread > 0 && (
            <motion.span
              className="convo-badge"
              initial={{ scale: 0.4, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.4, opacity: 0 }}
              transition={SPRING}
            >
              {c.unread > 99 ? '99+' : c.unread}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
    </motion.button>
  )
}

/* ====================================================================== */
/*  Conversation                                                           */
/* ====================================================================== */

interface Pending {
  tempId: string
  text: string
  status: 'sending' | 'failed'
  createdAt: string
}

interface ViewMsg {
  /** Stable React key (pending bubbles keep theirs once the server message replaces them). */
  key: string
  text: RichText
  createdAt: string
  fromMe: boolean
  sender?: Author
  pending?: Pending
}

type Block =
  | { type: 'day'; key: string; label: string }
  | { type: 'group'; key: string; fromMe: boolean; sender?: Author; items: ViewMsg[] }

const dayFmt = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
const dayYearFmt = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })
const timeFmt = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' })

function dayKey(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function dayLabel(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const that = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((today - that) / 86400000)
  if (diff === 0) return 'Hoje'
  if (diff === 1) return 'Ontem'
  const s = d.getFullYear() === now.getFullYear() ? dayFmt.format(d) : dayYearFmt.format(d)
  return s.charAt(0).toUpperCase() + s.slice(1)
}

function buildBlocks(msgs: ViewMsg[]): Block[] {
  const blocks: Block[] = []
  let prev: ViewMsg | undefined
  for (const m of msgs) {
    const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt)
    if (newDay) blocks.push({ type: 'day', key: `day:${dayKey(m.createdAt)}`, label: dayLabel(m.createdAt) })
    const lastBlock = blocks[blocks.length - 1]
    const sameSender = prev && (m.fromMe ? prev.fromMe : !prev.fromMe && prev.sender?.id === m.sender?.id)
    const closeInTime = prev && ts(m.createdAt) - ts(prev.createdAt) < 8 * 60 * 1000
    if (!newDay && sameSender && closeInTime && lastBlock.type === 'group') {
      lastBlock.items.push(m)
    } else {
      blocks.push({ type: 'group', key: `g:${m.key}`, fromMe: m.fromMe, sender: m.sender, items: [m] })
    }
    prev = m
  }
  return blocks
}

function mergeMessages(prev: Message[], incoming: Message[]): Message[] {
  const known = new Set(prev.map((m) => m.id))
  if (incoming.every((m) => known.has(m.id))) return prev
  const map = new Map(prev.map((m) => [m.id, m]))
  for (const m of incoming) map.set(m.id, m)
  return [...map.values()].sort((a, b) => ts(a.createdAt) - ts(b.createdAt))
}

export function ConversationView({ conversation }: { conversation: Conversation }) {
  const pop = useApp((s) => s.pop)
  const toast = useApp((s) => s.toast)
  const mode = useMotionMode()
  const reduce = mode === 'always'
  const client = clientFor(conversation.network)

  const [messages, setMessages] = useState<Message[]>([])
  const [pending, setPending] = useState<Pending[]>([])
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [loadError, setLoadError] = useState<string | undefined>()
  const [text, setText] = useState('')
  const [sendTick, setSendTick] = useState(0)

  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const cursor = useRef<string | undefined>(undefined)
  const olderBusy = useRef(false)
  const pollBusy = useRef(false)
  const stick = useRef(true)
  const needsInitialScroll = useRef(true)
  const anchor = useRef<{ height: number; top: number } | null>(null)
  const knownKeys = useRef<Set<string>>(new Set())
  const alias = useRef<Map<string, string>>(new Map())
  const lastOwnPush = useRef(0)
  const messagesRef = useRef<Message[]>([])
  messagesRef.current = messages

  const keyOf = useCallback((m: Message) => alias.current.get(m.id) ?? m.key, [])

  const markRead = useCallback(() => {
    if (!client) return
    client.markConversationRead(conversation.id).catch(() => {})
    window.dispatchEvent(new CustomEvent(READ_EVENT, { detail: conversation.key }))
  }, [client, conversation.id, conversation.key])

  /* ---- initial load ---- */
  const loadInitial = useCallback(async () => {
    if (!client) {
      setLoading(false)
      setLoadError('Conta não conectada.')
      return
    }
    setLoading(true)
    setLoadError(undefined)
    try {
      const page = await client.messages(conversation.id)
      cursor.current = page.cursor
      page.items.forEach((m) => knownKeys.current.add(m.key))
      setMessages(page.items)
      markRead()
    } catch (err) {
      setLoadError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }, [client, conversation.id, markRead])

  useEffect(() => {
    needsInitialScroll.current = true
    void loadInitial()
  }, [loadInitial])

  /* ---- older messages ---- */
  const loadOlder = useCallback(async () => {
    if (!client || !cursor.current || olderBusy.current) return
    olderBusy.current = true
    setLoadingOlder(true)
    try {
      const page = await client.messages(conversation.id, cursor.current)
      cursor.current = page.cursor
      page.items.forEach((m) => knownKeys.current.add(m.key))
      const el = scrollRef.current
      if (el) anchor.current = { height: el.scrollHeight, top: el.scrollTop }
      setMessages((prev) => mergeMessages(prev, page.items))
    } catch (err) {
      toast(errorMessage(err), { tone: 'error' })
    } finally {
      olderBusy.current = false
      setLoadingOlder(false)
    }
  }, [client, conversation.id, toast])

  /* ---- polling for new messages ---- */
  useEffect(() => {
    if (!client) return
    const id = setInterval(async () => {
      if (document.hidden || pollBusy.current || loading) return
      pollBusy.current = true
      try {
        const page = await client.messages(conversation.id)
        const have = new Set(messagesRef.current.map((m) => m.id))
        const fresh = page.items.filter((m) => !have.has(m.id))
        if (fresh.length) {
          setMessages((prev) => mergeMessages(prev, fresh))
          if (fresh.some((m) => !m.fromMe)) markRead()
        }
      } catch {
        /* transient: try again on the next tick */
      } finally {
        pollBusy.current = false
      }
    }, 10000)
    return () => clearInterval(id)
  }, [client, conversation.id, loading, markRead])

  /* ---- view model ---- */
  const viewMsgs: ViewMsg[] = useMemo(() => {
    const list: ViewMsg[] = messages.map((m) => ({
      key: keyOf(m),
      text: m.text,
      createdAt: m.createdAt,
      fromMe: m.fromMe,
      sender: m.sender
    }))
    for (const p of pending) {
      list.push({
        key: `pending:${p.tempId}`,
        text: [{ t: 'text', text: p.text }],
        createdAt: p.createdAt,
        fromMe: true,
        pending: p
      })
    }
    return list
  }, [messages, pending, keyOf])

  const blocks = useMemo(() => buildBlocks(viewMsgs), [viewMsgs])

  // Remember which bubbles have been on screen so only new ones spring in.
  useEffect(() => {
    viewMsgs.forEach((m) => knownKeys.current.add(m.key))
  }, [viewMsgs])

  /* ---- scroll management ---- */
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (anchor.current) {
      el.scrollTop = anchor.current.top + (el.scrollHeight - anchor.current.height)
      anchor.current = null
      return
    }
    if (needsInitialScroll.current) {
      if (loading) return
      el.scrollTop = el.scrollHeight
      needsInitialScroll.current = false
      stick.current = true
      return
    }
    if (stick.current || Date.now() - lastOwnPush.current < 400) {
      el.scrollTo({ top: el.scrollHeight, behavior: reduce ? 'auto' : 'smooth' })
    }
  }, [viewMsgs.length, loading, reduce])

  // Keep the bottom pinned when the composer grows/shrinks or the window is resized.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const onScroll = () => {
    const el = scrollRef.current
    if (!el) return
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
    if (el.scrollTop < 160 && cursor.current && !olderBusy.current) void loadOlder()
  }

  // Short history that doesn't fill the viewport: keep paging back.
  useEffect(() => {
    const el = scrollRef.current
    if (!loading && el && cursor.current && el.scrollHeight <= el.clientHeight && !olderBusy.current) void loadOlder()
  }, [loading, messages.length, loadOlder])

  /* ---- sending ---- */
  const deliver = useCallback(
    async (tempId: string, body: string) => {
      if (!client) return
      try {
        const msg = await client.sendMessage(conversation.id, body)
        alias.current.set(msg.id, `pending:${tempId}`)
        knownKeys.current.add(`pending:${tempId}`)
        setMessages((prev) => mergeMessages(prev, [msg]))
        setPending((prev) => prev.filter((p) => p.tempId !== tempId))
      } catch (err) {
        setPending((prev) => prev.map((p) => (p.tempId === tempId ? { ...p, status: 'failed' } : p)))
        toast(errorMessage(err), { tone: 'error' })
      }
    },
    [client, conversation.id, toast]
  )

  const send = () => {
    const body = text.trim()
    if (!body) return
    const tempId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    setPending((prev) => [...prev, { tempId, text: body, status: 'sending', createdAt: new Date().toISOString() }])
    setText('')
    setSendTick((n) => n + 1)
    lastOwnPush.current = Date.now()
    stick.current = true
    if (inputRef.current) inputRef.current.style.height = 'auto'
    void deliver(tempId, body)
  }

  const retry = (p: Pending) => {
    setPending((prev) => prev.map((x) => (x.tempId === p.tempId ? { ...x, status: 'sending' } : x)))
    void deliver(p.tempId, p.text)
  }
  const discard = (p: Pending) => setPending((prev) => prev.filter((x) => x.tempId !== p.tempId))

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      send()
    }
  }

  const onInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value)
    const el = e.target
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`
  }

  const ready = text.trim().length > 0
  const group = conversation.members.length > 1
  const first = conversation.members[0]
  const title = conversationName(conversation)
  const limit = conversation.network === 'bluesky' ? 1000 : client?.charLimit

  return (
    <MotionConfig reducedMotion={mode}>
      <div className="page chat-page">
        <header className="header scrolled">
          <button className="icon-btn" onClick={pop} aria-label="Voltar" title="Voltar (Esc)">
            <ChevronLeft size={22} />
          </button>
          <div className="chat-title">
            {group ? (
              <div className="convo-avatars stack" style={{ width: 40, height: 40 }}>
                <Avatar author={conversation.members[0]} size={26} ring={false} />
                <Avatar author={conversation.members[1]} size={26} ring={false} />
              </div>
            ) : first ? (
              <Avatar author={first} size={36} onClick={() => openProfile(first)} />
            ) : null}
            <div className="chat-title-text">
              <span className="chat-title-name">{group ? title : <DisplayName name={first?.displayName || first?.handle || title} emojis={first?.emojis} />}</span>
              <span className={`chat-title-sub ${conversation.network}`}>
                {group ? `${conversation.members.length} participantes` : first?.handle}
              </span>
            </div>
          </div>
          <div className="spacer" />
        </header>

        <div className="chat-scroll" ref={scrollRef} onScroll={onScroll}>
          <div className="chat-col">
            <div className="chat-loading-older">{loadingOlder && <div className="spinner" />}</div>

            {loading ? (
              <Spinner />
            ) : loadError ? (
              <EmptyState
                icon={<AlertCircle size={36} strokeWidth={1.5} />}
                title="Não foi possível abrir a conversa"
                text={loadError}
                action={
                  <button className="pill-btn accent" onClick={() => void loadInitial()}>
                    Tentar de novo
                  </button>
                }
              />
            ) : viewMsgs.length === 0 ? (
              <div className="chat-empty">Nenhuma mensagem ainda. Diga olá!</div>
            ) : (
              blocks.map((b) =>
                b.type === 'day' ? (
                  <div key={b.key} className="chat-day">
                    {b.label}
                  </div>
                ) : (
                  <MessageGroup
                    key={b.key}
                    block={b}
                    showName={group}
                    known={knownKeys.current}
                    onRetry={retry}
                    onDiscard={discard}
                  />
                )
              )
            )}
          </div>
        </div>

        <div className="composer-bar">
          <div className="composer-inner">
            <textarea
              ref={inputRef}
              className="composer-input"
              rows={1}
              value={text}
              onChange={onInput}
              onKeyDown={onKeyDown}
              placeholder="Escreva uma mensagem…"
              maxLength={limit}
              aria-label="Mensagem"
              autoFocus
            />
            <motion.button
              className={`send-btn ${ready ? 'ready' : ''}`}
              onClick={send}
              disabled={!ready}
              aria-label="Enviar"
              title="Enviar (Enter)"
              animate={{ scale: ready ? 1 : 0.88 }}
              whileTap={ready ? { scale: 0.85 } : undefined}
              transition={SPRING}
            >
              <motion.span
                key={sendTick}
                style={{ display: 'grid' }}
                initial={sendTick ? { y: 16, opacity: 0 } : false}
                animate={{ y: 0, opacity: 1 }}
                transition={SPRING}
              >
                <ArrowUp size={20} strokeWidth={2.4} />
              </motion.span>
            </motion.button>
          </div>
          {conversation.network === 'mastodon' && (
            <div className="composer-hint">No Mastodon, mensagens diretas são publicações com visibilidade direta.</div>
          )}
        </div>
      </div>
    </MotionConfig>
  )
}

function MessageGroup({
  block,
  showName,
  known,
  onRetry,
  onDiscard
}: {
  block: Extract<Block, { type: 'group' }>
  showName: boolean
  known: Set<string>
  onRetry: (p: Pending) => void
  onDiscard: (p: Pending) => void
}) {
  const { items, fromMe, sender } = block
  return (
    <div className="msg-group">
      {!fromMe && showName && sender && (
        <div className="msg-name">
          <DisplayName name={sender.displayName || sender.handle} emojis={sender.emojis} />
        </div>
      )}
      {items.map((m, i) => {
        const isFirst = i === 0
        const isLast = i === items.length - 1
        const pos = `${isFirst ? 'first-in-group' : ''} ${isLast ? 'last-in-group' : ''} ${!isFirst && !isLast ? 'mid' : ''}`
        const fresh = !known.has(m.key)
        const p = m.pending
        return (
          <div key={m.key} className={`msg-row ${fromMe ? 'mine' : 'theirs'}`}>
            {!fromMe && (
              <div className="msg-avatar-slot">{isLast && sender && <Avatar author={sender} size={30} ring={false} onClick={() => openProfile(sender)} />}</div>
            )}
            <div className="msg-col">
              <motion.div
                className="bubble-wrap"
                initial={fresh ? { opacity: 0, y: 22, scale: 0.92 } : false}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={SPRING}
                style={{ transformOrigin: fromMe ? 'bottom right' : 'bottom left' }}
              >
                <div
                  className={`bubble ${fromMe ? 'mine' : 'theirs'} ${pos} ${p?.status === 'sending' ? 'pending' : ''} ${p?.status === 'failed' ? 'failed' : ''} selectable`}
                >
                  <RichTextView text={m.text} />
                </div>
                {!p && <span className="msg-meta">{timeFmt.format(new Date(m.createdAt))}</span>}
              </motion.div>
              <AnimatePresence initial={false}>
                {p?.status === 'failed' && (
                  <motion.div
                    className="msg-state error"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={SPRING}
                  >
                    <AlertCircle size={13} /> Falha ao enviar ·{' '}
                    <button onClick={() => onRetry(p)}>Tentar de novo</button> ·{' '}
                    <button style={{ color: 'var(--text-3)' }} onClick={() => onDiscard(p)}>
                      Descartar
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        )
      })}
    </div>
  )
}
