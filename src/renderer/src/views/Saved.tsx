import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useMemo, useRef } from 'react'
import { Bookmark, RotateCw } from 'lucide-react'
import { EmptyState, Page, PostSkeleton } from '@/components/Page'
import { PostCard } from '@/components/PostCard'
import { useApp } from '@/lib/store'
import { FeedController } from '@/lib/timeline'
import type { Network } from '@/lib/types'

/** Saved posts from every connected account, newest save first (Bluesky) / newest post (Mastodon). */
export function SavedView() {
  const bluesky = useApp((s) => (s.bluesky && !s.bluesky.guest ? s.bluesky : null))
  const mastodon = useApp((s) => s.mastodon)
  const patches = useApp((s) => s.postPatches)
  const reduceMotion = useApp((s) => s.settings.reduceMotion)
  const visible = useApp((s) => s.tab === 'saved')
  const scrollRef = useRef<HTMLDivElement>(null)

  const networks = useMemo(() => {
    const n: Network[] = []
    if (bluesky) n.push('bluesky')
    if (mastodon) n.push('mastodon')
    return n
  }, [bluesky, mastodon])

  const controller = useMemo(
    () =>
      new FeedController('saved', networks, (net, cursor) => {
        const c = net === 'bluesky' ? bluesky : mastodon
        return c ? c.bookmarks(cursor) : Promise.resolve({ items: [] })
      }),
    [networks, bluesky, mastodon]
  )
  const state = controller.store()

  useEffect(() => {
    void controller.init()
  }, [controller])

  // Saving happens elsewhere in the app: pick up new saves whenever the tab is opened.
  useEffect(() => {
    if (visible) void controller.refresh()
  }, [visible, controller])

  // Unsaved during this session: leave the list right away.
  const items = state.items.filter((i) => patches[i.post.key]?.viewer?.bookmarked !== false)

  let body
  if (!networks.length) {
    body = (
      <EmptyState
        title="Conecte uma conta"
        text="Os posts que você salvar no Bluesky e no Mastodon aparecem aqui."
        action={
          <button className="pill-btn accent" onClick={() => useApp.getState().selectTab('settings')}>
            Abrir configurações
          </button>
        }
      />
    )
  } else if (state.refreshing && !state.items.length) {
    body = <PostSkeleton count={5} />
  } else if (!items.length) {
    body = (
      <EmptyState
        icon={<Bookmark size={34} strokeWidth={1.6} />}
        title={state.error ? 'Não foi possível carregar' : 'Nenhum post salvo'}
        text={state.error ?? 'Use “Salvar post” no menu ⋯ de qualquer post (ou a tecla S na timeline).'}
      />
    )
  } else {
    body = (
      <AnimatePresence initial={false}>
        {items.map((item) => (
          <motion.div
            key={item.key}
            layout={!reduceMotion}
            exit={{ opacity: 0, transition: { duration: 0.15 } }}
          >
            <PostCard item={item} />
            <div className="post-sep" />
          </motion.div>
        ))}
      </AnimatePresence>
    )
  }

  return (
    <Page
      title="Salvos"
      scrollRef={scrollRef}
      onEndReached={() => void controller.loadOlder()}
      actions={
        <button className="icon-btn glass" title="Atualizar" aria-label="Atualizar" onClick={() => void controller.refresh()}>
          <motion.span
            animate={{ rotate: state.refreshing ? 360 : 0 }}
            transition={state.refreshing ? { repeat: Infinity, duration: 0.9, ease: 'linear' } : { duration: 0.3 }}
            style={{ display: 'grid' }}
          >
            <RotateCw size={18} />
          </motion.span>
        </button>
      }
    >
      {body}
      {state.loadingOlder && items.length > 0 && <PostSkeleton count={2} />}
    </Page>
  )
}
