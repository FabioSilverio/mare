import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Reply } from 'lucide-react'
import { Page, PostSkeleton, EmptyState } from '@/components/Page'
import { PostCard } from '@/components/PostCard'
import { clientFor, openThread, useApp } from '@/lib/store'
import { useAsync } from '@/lib/hooks'
import type { Network, Post, ThreadData, ThreadNode } from '@/lib/types'
import './thread.css'

const INITIAL_DEPTH = 2

/** Follow the author's own reply chain under `node` (a "self-thread"). */
function selfChain(focus: Post, replies: ThreadNode[]): { chain: ThreadNode[]; rest: ThreadNode[] } {
  const chain: ThreadNode[] = []
  let rest = replies
  let current = replies
  for (;;) {
    const next = current.find((r) => r.post.author.id === focus.author.id)
    if (!next) break
    chain.push(next)
    if (chain.length === 1) rest = replies.filter((r) => r !== next)
    else rest = [...rest, ...current.filter((r) => r !== next)]
    current = next.replies
  }
  if (chain.length) rest = [...rest, ...current]
  return { chain, rest }
}

export function ThreadView({ network, postId, post }: { network: Network; postId: string; post?: Post }) {
  const client = clientFor(network)
  const { data, loading, error, reload } = useAsync<ThreadData>(async () => {
    if (!client) throw new Error('Conta não conectada.')
    return client.thread(postId)
  }, [client, postId])
  const publishTick = useApp((s) => s.publishTick)
  const openComposer = useApp((s) => s.openComposer)
  const scrollRef = useRef<HTMLDivElement>(null)
  const focusRef = useRef<HTMLDivElement>(null)
  const positioned = useRef(false)

  useEffect(() => {
    if (publishTick) void reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publishTick])

  // Keep the focused post where the user expects it once ancestors load above it.
  useLayoutEffect(() => {
    if (!data || positioned.current || !focusRef.current || !scrollRef.current) return
    positioned.current = true
    if (data.ancestors.length) {
      const top = focusRef.current.offsetTop - 64
      scrollRef.current.scrollTop = top
    }
  }, [data])

  const focus = data?.focus ?? post
  const { chain, rest } = useMemo(
    () => (data ? selfChain(data.focus, data.replies) : { chain: [], rest: [] }),
    [data]
  )
  const total = chain.length + 1

  return (
    <Page
      title="Post"
      subtitle={focus ? `${focus.network === 'bluesky' ? 'Bluesky' : 'Mastodon'}` : undefined}
      scrollRef={scrollRef}
      className="thread-page"
    >
      {data && data.ancestors.length > 0 && (
        <div className="ancestors">
          {data.ancestors.map((a) => (
            <div key={a.key} className="ancestor">
              <PostCard post={a} variant="reply" avatarSize={36} />
            </div>
          ))}
        </div>
      )}

      {focus && (
        <motion.div
          ref={focusRef}
          className="thread-card focus-card"
          layout="position"
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 36 }}
        >
          <PostCard post={focus} variant="focus" badge={chain.length ? `1/${total}` : undefined} />
        </motion.div>
      )}

      {chain.map((node, i) => (
        <motion.div
          key={node.post.key}
          className="thread-card chain-card"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 420, damping: 36, delay: 0.04 * (i + 1) }}
        >
          <PostCard post={node.post} variant="focus" badge={`${i + 2}/${total}`} />
        </motion.div>
      ))}

      {loading && !data && <PostSkeleton count={3} />}
      {error && !data && (
        <EmptyState
          title="Não foi possível abrir o post"
          text={error}
          action={
            <button className="pill-btn accent" onClick={() => void reload()}>
              Tentar de novo
            </button>
          }
        />
      )}

      {data && (
        <div className="replies-area">
          {rest.length === 0 && (
            <div className="no-replies">Nenhuma resposta ainda. Que tal começar a conversa?</div>
          )}
          {rest.map((node, i) => (
            <motion.div
              key={node.post.key}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', stiffness: 380, damping: 34, delay: Math.min(i, 8) * 0.03 }}
            >
              <div className="thread-card reply-card">
                <PostCard post={node.post} variant="reply" />
              </div>
              {node.replies.length > 0 && <Branch nodes={node.replies} depth={1} />}
              {node.hiddenReplies && !node.replies.length ? (
                <button className="more-replies" onClick={() => openThread(node.post)}>
                  Ver {node.hiddenReplies} {node.hiddenReplies === 1 ? 'resposta' : 'respostas'}
                </button>
              ) : null}
            </motion.div>
          ))}
        </div>
      )}

      {focus && (
        <motion.button
          className="reply-fab"
          aria-label="Responder"
          title="Responder (R)"
          initial={{ scale: 0.85, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          whileTap={{ scale: 0.94 }}
          transition={{ type: 'spring', duration: 0.35, bounce: 0.2, delay: 0.12 }}
          onClick={() => openComposer({ replyTo: chain.length ? chain[chain.length - 1].post : focus })}
        >
          <Reply size={24} />
        </motion.button>
      )}
      <ThreadKeys anchorRef={focusRef} onReply={() => focus && openComposer({ replyTo: focus })} />
    </Page>
  )
}

function ThreadKeys({ onReply, anchorRef }: { onReply: () => void; anchorRef: React.RefObject<HTMLDivElement | null> }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Every pushed page stays mounted; only the visible (non-inert) thread reacts.
      if (!anchorRef.current || anchorRef.current.closest('[inert]')) return
      const t = e.target as HTMLElement
      if (t.closest('input, textarea') || e.ctrlKey || e.altKey || useApp.getState().composer.open) return
      if (e.key === 'r') {
        e.preventDefault()
        onReply()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onReply, anchorRef])
  return null
}

/** Nested replies drawn on the tinted area with curved connectors. */
function Branch({ nodes, depth }: { nodes: ThreadNode[]; depth: number }) {
  const [expanded, setExpanded] = useState(depth < INITIAL_DEPTH)
  const count = countAll(nodes)
  return (
    <div className="branch">
      <AnimatePresence initial={false}>
        {expanded ? (
          <motion.div
            key="open"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 34 }}
            style={{ overflow: 'hidden' }}
          >
            {nodes.map((n, i) => (
              <div key={n.post.key} className={`branch-node ${i === nodes.length - 1 ? 'last' : ''}`}>
                <span className="connector" aria-hidden />
                <PostCard post={n.post} variant="reply" avatarSize={36} />
                {n.replies.length > 0 && <Branch nodes={n.replies} depth={depth + 1} />}
                {n.hiddenReplies && !n.replies.length ? (
                  <button className="more-replies nested" onClick={() => openThread(n.post)}>
                    Continuar a conversa ({n.hiddenReplies})
                  </button>
                ) : null}
              </div>
            ))}
          </motion.div>
        ) : (
          <motion.button
            key="closed"
            className="more-replies nested"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setExpanded(true)}
          >
            <ChevronDown size={15} /> Mostrar {count} {count === 1 ? 'resposta' : 'respostas'}
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  )
}

function countAll(nodes: ThreadNode[]): number {
  return nodes.reduce((n, x) => n + 1 + countAll(x.replies), 0)
}
