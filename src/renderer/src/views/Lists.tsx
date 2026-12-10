import { FeedView } from './Timeline'
import './lists.css'
import { motion } from 'motion/react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, ListChecks, RefreshCw } from 'lucide-react'
import type { ListInfo, Network, SocialClient } from '@/lib/types'
import { useApp } from '@/lib/store'
import { useAsync } from '@/lib/hooks'
import { EmptyState, Page } from '@/components/Page'
import { NetworkIcon } from '@/components/Icons'

const NETWORK_LABEL: Record<Network, string> = { bluesky: 'Bluesky', mastodon: 'Mastodon' }

/* ================= lists index ================= */

interface Loaded {
  items: ListInfo[]
  /** Networks whose request failed (partial results are still shown). */
  failed: { network: Network; message: string }[]
}

export function ListsView() {
  const bluesky = useApp((s) => s.bluesky)
  const mastodon = useApp((s) => s.mastodon)
  const selectTab = useApp((s) => s.selectTab)
  const reduceMotion = useApp((s) => s.settings.reduceMotion)

  const clients = useMemo(() => {
    const out: SocialClient[] = []
    if (bluesky && !bluesky.guest) out.push(bluesky)
    if (mastodon) out.push(mastodon)
    return out
  }, [bluesky, mastodon])

  const { data, loading, error, reload } = useAsync<Loaded>(async () => {
    const results = await Promise.allSettled(clients.map((c) => c.lists()))
    const items: ListInfo[] = []
    const failed: Loaded['failed'] = []
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') items.push(...r.value)
      else failed.push({ network: clients[i].network, message: r.reason instanceof Error ? r.reason.message : String(r.reason) })
    })
    // Every request failed: surface it as a real error so the user gets a retry.
    if (clients.length && failed.length === clients.length) throw new Error(failed[0].message)
    return { items, failed }
  }, [clients])

  // Animate rows in on the first successful load only.
  const intro = useRef(true)
  useEffect(() => {
    if (data && !loading) intro.current = false
  }, [data, loading])

  const refreshButton = (
    <button className="icon-btn" aria-label="Atualizar" title="Atualizar" onClick={() => void reload()} disabled={loading}>
      <RefreshCw size={18} className={loading ? 'ls-spin' : undefined} />
    </button>
  )

  if (!clients.length) {
    return (
      <Page title="Listas">
        <EmptyState
          icon={<ListChecks size={42} strokeWidth={1.5} />}
          title="Nenhuma conta conectada"
          text="Conecte uma conta para ver suas listas e feeds."
          action={
            <button className="pill-btn accent" onClick={() => selectTab('settings')}>
              Conectar uma conta
            </button>
          }
        />
      </Page>
    )
  }

  const items = data?.items ?? []
  const feeds = items.filter((l) => l.kind === 'feed')
  const lists = items.filter((l) => l.kind === 'list')

  let body: ReactNode
  if (error && !data) {
    body = (
      <EmptyState
        icon={<ListChecks size={42} strokeWidth={1.5} />}
        title="Não foi possível carregar"
        text={error}
        action={
          <button className="pill-btn" onClick={() => void reload()}>
            <RefreshCw size={16} /> Tentar de novo
          </button>
        }
      />
    )
  } else if (!data) {
    body = <RowSkeletons />
  } else if (!items.length) {
    body = (
      <EmptyState
        icon={<ListChecks size={42} strokeWidth={1.5} />}
        title="Nenhuma lista ou feed"
        text="Crie listas no Mastodon ou fixe feeds no Bluesky e eles aparecem aqui."
      />
    )
  } else {
    let n = 0
    body = (
      <>
        {data.failed.length > 0 && (
          <div className="ls-notice" role="alert">
            <span>
              Não foi possível carregar {data.failed.map((f) => NETWORK_LABEL[f.network]).join(' e ')}.
            </span>
            <button onClick={() => void reload()}>Tentar de novo</button>
          </div>
        )}
        {feeds.length > 0 && (
          <Section title="Feeds">
            {feeds.map((l) => (
              <ListRow key={l.key} list={l} index={n++} animate={intro.current && !reduceMotion} />
            ))}
          </Section>
        )}
        {lists.length > 0 && (
          <Section title="Listas">
            {lists.map((l) => (
              <ListRow key={l.key} list={l} index={n++} animate={intro.current && !reduceMotion} />
            ))}
          </Section>
        )}
      </>
    )
  }

  return (
    <Page title="Listas" subtitle={data ? `${items.length} ${items.length === 1 ? 'item' : 'itens'}` : undefined} actions={refreshButton}>
      {body}
    </Page>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="ls-section">
      <h2 className="ls-section-title">{title}</h2>
      <div className="ls-rows">{children}</div>
    </section>
  )
}

function ListRow({ list, index, animate }: { list: ListInfo; index: number; animate: boolean }) {
  return (
    <motion.button
      className="ls-row"
      onClick={() => useApp.getState().push({ type: 'list', list })}
      initial={animate ? { opacity: 0, y: 10 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 500, damping: 36, delay: Math.min(index, 10) * 0.035 }}
    >
      <ListIcon list={list} />
      <span className="ls-text">
        <span className="ls-name">{list.name}</span>
        {list.description && <span className="ls-desc">{list.description}</span>}
      </span>
      <span className="ls-trail">
        <NetworkIcon network={list.network} size={15} className={`ls-net ${list.network}`} />
        <ChevronRight size={16} className="ls-chevron" />
      </span>
    </motion.button>
  )
}

/** List avatar, or a generated rounded-square with the first letter on a network-tinted background. */
function ListIcon({ list }: { list: ListInfo }) {
  const [failed, setFailed] = useState(false)
  const letter = (list.name || '?').trim().charAt(0).toUpperCase()
  return (
    <span className={`ls-icon ${list.network}`} aria-hidden>
      {list.avatar && !failed ? <img src={list.avatar} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} /> : letter}
    </span>
  )
}

function RowSkeletons() {
  return (
    <div className="ls-section" aria-busy>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="ls-row ls-row-skel">
          <div className="skeleton" style={{ width: 48, height: 48, borderRadius: 14 }} />
          <div>
            <div className="skeleton" style={{ width: `${42 + ((i * 13) % 28)}%`, height: 14 }} />
            <div className="skeleton" style={{ width: `${60 + ((i * 17) % 30)}%`, height: 12, marginTop: 8 }} />
          </div>
        </div>
      ))}
    </div>
  )
}

/* ================= single list / feed timeline ================= */

export function ListFeedView({ list }: { list: ListInfo }) {
  // Same engine as the home timeline: keeps position on refresh, unread counter, restores scroll.
  return <FeedView feed={list} />
}
