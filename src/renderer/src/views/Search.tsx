import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Clock, Search as SearchIcon, X } from 'lucide-react'
import type { Author, Network, Page as PageData, Post, SocialClient } from '@/lib/types'
import { errorMessage, openProfile, useApp } from '@/lib/store'
import { Page, EmptyState, PostSkeleton, Spinner } from '@/components/Page'
import { PostCard } from '@/components/PostCard'
import { Avatar } from '@/components/Avatar'
import { DisplayName } from '@/components/RichTextView'
import { NetworkIcon } from '@/components/Icons'
import './search.css'

/* ---------------- recent searches ---------------- */

const RECENT_KEY = 'mare.recentSearches'
const RECENT_MAX = 10

function loadRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : []
  } catch {
    return []
  }
}

function storeRecent(list: string[]): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list))
  } catch {
    /* storage unavailable */
  }
}

/* ---------------- multi-network paged search ---------------- */

interface MultiOpts<T> {
  clients: SocialClient[]
  query: string
  enabled: boolean
  fetchPage: (client: SocialClient, query: string, cursor?: string) => Promise<PageData<T>>
  combine: (lists: T[][]) => T[]
  idOf: (item: T) => string
}

/** Pages through one search source per network and exposes a combined list. */
function useMultiSearch<T>(opts: MultiOpts<T>) {
  const { clients, query, enabled } = opts
  const optsRef = useRef(opts)
  optsRef.current = opts

  const [byNet, setByNet] = useState<Partial<Record<Network, T[]>>>({})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [done, setDone] = useState(false)

  const sources = useRef(new Map<Network, { cursor?: string; done: boolean }>())
  const gen = useRef(0)
  const busy = useRef(false)
  const loadedKey = useRef<string | null>(null)
  const scopeKey = clients.map((c) => c.network).join(',')

  const run = useCallback(async (reset: boolean) => {
    const { clients: cs, query: q, fetchPage } = optsRef.current
    if (reset) {
      gen.current++
      busy.current = false
      sources.current = new Map(cs.map((c) => [c.network, { done: false }]))
      setByNet({})
      setDone(false)
      setError(undefined)
    }
    if (busy.current || !q) return
    const pending = cs.filter((c) => !sources.current.get(c.network)?.done)
    if (!pending.length) {
      setDone(true)
      return
    }
    busy.current = true
    setLoading(true)
    const g = gen.current
    const results = await Promise.allSettled(
      pending.map((c) => fetchPage(c, q, sources.current.get(c.network)?.cursor))
    )
    if (g !== gen.current) return

    const failures: string[] = []
    let gotAny = false
    results.forEach((r, i) => {
      const net = pending[i].network
      const src = sources.current.get(net)!
      if (r.status === 'fulfilled') {
        src.cursor = r.value.cursor
        src.done = !r.value.cursor || r.value.items.length === 0
        if (r.value.items.length) gotAny = true
        setByNet((prev) => ({ ...prev, [net]: [...(prev[net] ?? []), ...r.value.items] }))
      } else {
        src.done = true
        failures.push(errorMessage(r.reason))
      }
    })
    if (failures.length === results.length && !gotAny) setError(failures[0])
    setDone([...sources.current.values()].every((s) => s.done))
    busy.current = false
    setLoading(false)
  }, [])

  useEffect(() => {
    if (!query) {
      loadedKey.current = null
      gen.current++
      busy.current = false
      setByNet({})
      setLoading(false)
      setDone(false)
      setError(undefined)
      return
    }
    if (!enabled) return
    const key = `${query}|${scopeKey}`
    if (loadedKey.current === key) return
    loadedKey.current = key
    void run(true)
  }, [enabled, query, scopeKey, run])

  const items = useMemo(() => {
    const seen = new Set<string>()
    const lists = clients.map((c) =>
      (byNet[c.network] ?? []).filter((it) => {
        const id = `${c.network}:${optsRef.current.idOf(it)}`
        if (seen.has(id)) return false
        seen.add(id)
        return true
      })
    )
    return optsRef.current.combine(lists)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byNet, scopeKey])

  const loadMore = useCallback(() => void run(false), [run])
  const reload = useCallback(() => {
    loadedKey.current = `${optsRef.current.query}|${scopeKey}`
    void run(true)
  }, [run, scopeKey])

  return { items, loading, error, done, loadMore, reload }
}

const byDateDesc = (lists: Post[][]): Post[] =>
  lists.flat().sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))

/** Round-robin so both networks stay visible at the top. */
function interleave<T>(lists: T[][]): T[] {
  const out: T[] = []
  const max = Math.max(0, ...lists.map((l) => l.length))
  for (let i = 0; i < max; i++) for (const l of lists) if (i < l.length) out.push(l[i])
  return out
}

/* ---------------- pieces ---------------- */

type Tab = 'posts' | 'people'
type Scope = 'all' | Network

const TABS: { id: Tab; label: string }[] = [
  { id: 'posts', label: 'Posts' },
  { id: 'people', label: 'Pessoas' }
]

function PersonRow({ author }: { author: Author }) {
  const open = () => openProfile(author)
  return (
    <div
      className="person-row"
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
      <Avatar author={author} size={46} />
      <div className="person-main">
        <div className="person-name">
          <DisplayName name={author.displayName || author.handle} emojis={author.emojis} />
        </div>
        <div className={`person-handle ${author.network}`}>
          {author.network === 'bluesky' ? author.handle.replace(/\.bsky\.social$/, '') : '@' + author.handle}
        </div>
      </div>
      <span className={`person-net ${author.network}`} title={author.network === 'bluesky' ? 'Bluesky' : 'Mastodon'}>
        <NetworkIcon network={author.network} size={14} />
      </span>
    </div>
  )
}

/* ---------------- view ---------------- */

export function SearchView({ initialQuery }: { initialQuery?: string }) {
  const bluesky = useApp((s) => s.bluesky)
  const mastodon = useApp((s) => s.mastodon)
  const reduce = useApp((s) => s.settings.reduceMotion)
  const selectTab = useApp((s) => s.selectTab)

  const [input, setInput] = useState(initialQuery ?? '')
  const [query, setQuery] = useState((initialQuery ?? '').trim())
  const [tab, setTab] = useState<Tab>('posts')
  const [scope, setScope] = useState<Scope>('all')
  const [recent, setRecent] = useState<string[]>(loadRecent)
  const inputRef = useRef<HTMLInputElement>(null)

  // Both networks can search (the Bluesky guest client included).
  const available = useMemo(() => {
    const list: SocialClient[] = []
    if (bluesky) list.push(bluesky)
    if (mastodon) list.push(mastodon)
    return list
  }, [bluesky, mastodon])
  const both = available.length > 1
  const effectiveScope: Scope = both ? scope : (available[0]?.network ?? 'all')
  const clients = useMemo(
    () => (effectiveScope === 'all' ? available : available.filter((c) => c.network === effectiveScope)),
    [available, effectiveScope]
  )

  /* input handling */

  useEffect(() => {
    if (initialQuery === undefined) return
    setInput(initialQuery)
    setQuery(initialQuery.trim())
  }, [initialQuery])

  useEffect(() => {
    const q = input.trim()
    if (q === query) return
    const t = setTimeout(() => setQuery(q), 350)
    return () => clearTimeout(t)
  }, [input, query])

  useEffect(() => {
    inputRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      // Every visited tab stays mounted; only react when this page is the visible one.
      if (!inputRef.current || inputRef.current.closest('[inert]')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault()
        inputRef.current?.focus()
        inputRef.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const remember = useCallback((q: string) => {
    const term = q.trim()
    if (!term) return
    setRecent((prev) => {
      const next = [term, ...prev.filter((x) => x.toLowerCase() !== term.toLowerCase())].slice(0, RECENT_MAX)
      storeRecent(next)
      return next
    })
  }, [])

  const runNow = useCallback(
    (q: string) => {
      const term = q.trim()
      setInput(q)
      setQuery(term)
      remember(term)
    },
    [remember]
  )

  const clearRecent = () => {
    setRecent([])
    storeRecent([])
  }

  /* searches */

  const posts = useMultiSearch<Post>({
    clients,
    query,
    enabled: tab === 'posts',
    fetchPage: (c, q, cursor) => c.searchPosts(q, cursor),
    combine: byDateDesc,
    idOf: (p) => p.id
  })
  const people = useMultiSearch<Author>({
    clients,
    query,
    enabled: tab === 'people',
    fetchPage: (c, q, cursor) => c.searchPeople(q, cursor),
    combine: interleave,
    idOf: (a) => a.id
  })
  const active = tab === 'posts' ? posts : people

  // Remember queries that actually returned something (covers debounced typing).
  const savedFor = useRef('')
  useEffect(() => {
    if (query && active.items.length > 0 && savedFor.current !== query) {
      savedFor.current = query
      remember(query)
    }
  }, [query, active.items.length, remember])

  const pending = input.trim() !== query
  const spring = reduce ? { duration: 0 } : { type: 'spring' as const, stiffness: 520, damping: 38 }

  /* render */

  const field = (
    <div className="search-field">
      <span className="lead">
        <SearchIcon size={18} />
      </span>
      <input
        ref={inputRef}
        autoFocus
        type="text"
        value={input}
        placeholder="Buscar posts, pessoas e #hashtags"
        aria-label="Buscar"
        spellCheck={false}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') runNow(input)
          else if (e.key === 'Escape' && input) {
            e.stopPropagation()
            setInput('')
          }
        }}
      />
      {input && (
        <button
          className="clear"
          aria-label="Limpar busca"
          onClick={() => {
            setInput('')
            inputRef.current?.focus()
          }}
        >
          <X size={14} />
        </button>
      )}
    </div>
  )

  const tabs = (
    <div className="segmented" role="tablist" aria-label="Tipo de resultado">
      {TABS.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={tab === t.id}
          className={tab === t.id ? 'active' : ''}
          onClick={() => setTab(t.id)}
        >
          {tab === t.id && <motion.span layoutId="search-tab-bg" className="seg-bg" transition={spring} />}
          {t.label}
        </button>
      ))}
    </div>
  )

  const scopeChips = both ? (
    <div className="search-scope" role="group" aria-label="Rede">
      {(
        [
          { id: 'all', label: 'Todas' },
          { id: 'bluesky', label: 'Bluesky' },
          { id: 'mastodon', label: 'Mastodon' }
        ] as { id: Scope; label: string }[]
      ).map((c) => (
        <button
          key={c.id}
          className={`search-chip ${c.id !== 'all' ? c.id : ''} ${effectiveScope === c.id ? 'active' : ''}`}
          aria-pressed={effectiveScope === c.id}
          onClick={() => setScope(c.id)}
        >
          {effectiveScope === c.id && <motion.span layoutId="search-scope-bg" className="chip-bg" transition={spring} />}
          {c.id !== 'all' && <NetworkIcon network={c.id} size={13} />}
          {c.label}
        </button>
      ))}
    </div>
  ) : null

  let body: React.ReactNode
  if (!available.length) {
    body = (
      <EmptyState
        icon={<SearchIcon size={36} />}
        title="Nenhuma conta conectada"
        text="Conecte uma conta ou entre como visitante para buscar."
        action={
          <button className="pill-btn accent" onClick={() => selectTab('settings')}>
            Conectar uma conta
          </button>
        }
      />
    )
  } else if (!query && !input.trim()) {
    body = recent.length ? (
      <>
        <div className="search-recent-head">
          <span>Buscas recentes</span>
          <button onClick={clearRecent}>Limpar</button>
        </div>
        <div className="search-recent">
          <AnimatePresence initial={false}>
            {recent.map((q, i) => (
              <motion.button
                key={q}
                layout={!reduce}
                initial={reduce ? false : { opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92 }}
                transition={{ type: 'spring', stiffness: 500, damping: 34, delay: reduce ? 0 : i * 0.02 }}
                onClick={() => runNow(q)}
              >
                <Clock size={14} />
                <span>{q}</span>
              </motion.button>
            ))}
          </AnimatePresence>
        </div>
      </>
    ) : (
      <EmptyState
        icon={<SearchIcon size={36} />}
        title="Busque no Bluesky e no Mastodon"
        text="Procure posts, pessoas ou #hashtags. Suas buscas recentes aparecem aqui."
      />
    )
  } else if (active.error && !active.items.length) {
    body = (
      <EmptyState
        icon={<SearchIcon size={36} />}
        title="A busca falhou"
        text={active.error}
        action={
          <button className="pill-btn accent" onClick={active.reload}>
            Tentar de novo
          </button>
        }
      />
    )
  } else if (!active.items.length && (active.loading || pending)) {
    body = tab === 'posts' ? <PostSkeleton count={4} /> : <Spinner />
  } else if (!active.items.length) {
    body = (
      <EmptyState
        icon={<SearchIcon size={36} />}
        title="Nada encontrado"
        text={`Sem ${tab === 'posts' ? 'posts' : 'pessoas'} para “${query}”. Tente outros termos ou outra rede.`}
      />
    )
  } else {
    body = (
      <>
        {tab === 'posts'
          ? posts.items.map((p, i) => (
              <motion.div
                key={p.key}
                initial={reduce ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ type: 'spring', stiffness: 460, damping: 34, delay: reduce ? 0 : Math.min(i, 8) * 0.025 }}
              >
                <PostCard post={p} />
                {i < posts.items.length - 1 && <div className="post-sep" />}
              </motion.div>
            ))
          : people.items.map((a, i) => (
              <motion.div
                key={`${a.network}:${a.id}`}
                initial={reduce ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ type: 'spring', stiffness: 460, damping: 34, delay: reduce ? 0 : Math.min(i, 10) * 0.02 }}
              >
                <PersonRow author={a} />
                {i < people.items.length - 1 && <div className="person-sep" />}
              </motion.div>
            ))}
        {active.loading && <Spinner />}
      </>
    )
  }

  return (
    <Page
      title="Buscar"
      actions={available.length ? tabs : undefined}
      headerExtra={field}
      onEndReached={query && available.length ? active.loadMore : undefined}
    >
      {scopeChips}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={`${tab}-${!query && !input.trim() ? 'idle' : 'results'}`}
          initial={reduce ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={reduce ? undefined : { opacity: 0 }}
          transition={{ duration: 0.12 }}
        >
          {body}
        </motion.div>
      </AnimatePresence>
    </Page>
  )
}
