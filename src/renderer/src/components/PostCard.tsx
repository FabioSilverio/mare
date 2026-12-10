import { AnimatePresence, motion } from 'motion/react'
import { memo, useState } from 'react'
import {
  Bookmark,
  BookmarkMinus,
  Copy,
  ExternalLink,
  Heart,
  Link2,
  MessageCircle,
  MoreHorizontal,
  Quote,
  Repeat2,
  Trash2
} from 'lucide-react'
import type { Post, TimelineItem } from '@/lib/types'
import { isQuoteUnavailable } from '@/lib/types'
import {
  clientFor,
  errorMessage,
  toggleBookmark,
  openProfile,
  openThread,
  toggleInteraction,
  useApp,
  usePost
} from '@/lib/store'
import { fullDate, shortAge } from '@/lib/time'
import { Avatar } from './Avatar'
import { DisplayName, RichTextView } from './RichTextView'
import { LinkCardView, MediaView } from './Media'
import { AnimatedNumber } from './AnimatedNumber'
import { Menu, useMenu, type MenuEntry } from './Menu'
import { NetworkIcon } from './Icons'

export type PostVariant = 'timeline' | 'focus' | 'reply'

/* ---------------- actions ---------------- */

const BURST = Array.from({ length: 7 }, (_, i) => (i / 7) * Math.PI * 2)

function LikeButton({ post }: { post: Post }) {
  const [burstKey, setBurstKey] = useState(0)
  const liked = post.viewer.liked
  return (
    <button
      className={`action ${liked ? 'liked' : ''}`}
      aria-label={liked ? 'Descurtir' : 'Curtir'}
      aria-pressed={liked}
      onClick={(e) => {
        e.stopPropagation()
        if (!liked) setBurstKey((k) => k + 1)
        void toggleInteraction(post, 'like')
      }}
    >
      <span className="action-icon">
        <motion.span
          key={liked ? 'on' : 'off'}
          initial={liked ? { scale: 0.7 } : { scale: 1 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', duration: 0.35, bounce: 0.4 }}
          style={{ display: 'grid' }}
        >
          <Heart size={18} fill={liked ? 'currentColor' : 'none'} strokeWidth={liked ? 0 : 1.8} />
        </motion.span>
        <AnimatePresence>
          {burstKey > 0 && liked && (
            <motion.svg key={burstKey} className="burst" viewBox="-20 -20 40 40" initial="a" animate="b" exit={{ opacity: 0 }}>
              {BURST.map((angle, i) => (
                <motion.circle
                  key={i}
                  r={1.8}
                  fill={i % 2 ? 'var(--like)' : 'var(--accent)'}
                  variants={{
                    a: { cx: 0, cy: 0, opacity: 1, scale: 1 },
                    b: { cx: Math.cos(angle) * 16, cy: Math.sin(angle) * 16, opacity: 0, scale: 0.4 }
                  }}
                  transition={{ duration: 0.55, ease: [0.2, 0.8, 0.3, 1] }}
                />
              ))}
            </motion.svg>
          )}
        </AnimatePresence>
      </span>
      <span className="count">
        <AnimatedNumber value={post.likeCount} />
      </span>
    </button>
  )
}

function RepostButton({ post }: { post: Post }) {
  const menu = useMenu()
  const openComposer = useApp((s) => s.openComposer)
  const reposted = post.viewer.reposted
  const items: MenuEntry[] = [
    {
      label: reposted ? 'Desfazer repost' : 'Repostar',
      icon: <Repeat2 size={16} />,
      run: () => void toggleInteraction(post, 'repost')
    },
    { label: 'Citar', icon: <Quote size={16} />, run: () => openComposer({ quote: post }) }
  ]
  return (
    <>
      <button
        className={`action ${reposted ? 'reposted' : ''}`}
        aria-label="Repostar ou citar"
        onClick={menu.openAt}
      >
        <motion.span
          className="action-icon"
          animate={{ rotate: reposted ? 180 : 0 }}
          transition={{ type: 'spring', stiffness: 300, damping: 18 }}
        >
          <Repeat2 size={18} strokeWidth={reposted ? 2.4 : 1.8} />
        </motion.span>
        <span className="count">
          <AnimatedNumber value={post.repostCount} />
        </span>
      </button>
      <Menu anchor={menu.anchor} items={items} onClose={menu.close} />
    </>
  )
}

export function postMenuItems(post: Post): MenuEntry[] {
  const { toast, markDeleted } = useApp.getState()
  const client = clientFor(post.network)
  const items: MenuEntry[] = [
    ...(client && !('guest' in client && client.guest)
      ? [
          {
            label: post.viewer.bookmarked ? 'Remover dos salvos' : 'Salvar post',
            icon: post.viewer.bookmarked ? <BookmarkMinus size={16} /> : <Bookmark size={16} />,
            run: () => void toggleBookmark(post)
          },
          'separator' as const
        ]
      : []),
    {
      label: 'Copiar link',
      icon: <Link2 size={16} />,
      run: () => {
        void navigator.clipboard.writeText(post.url)
        toast('Link copiado')
      }
    },
    {
      label: 'Copiar texto',
      icon: <Copy size={16} />,
      run: () => {
        void navigator.clipboard.writeText(post.plainText)
        toast('Texto copiado')
      }
    },
    {
      label: 'Abrir no navegador',
      icon: <ExternalLink size={16} />,
      run: () => void window.mare.openExternal(post.url)
    }
  ]
  if (client && client.me.id === post.author.id) {
    items.push('separator', {
      label: 'Apagar post',
      icon: <Trash2 size={16} />,
      danger: true,
      run: async () => {
        if (!confirm('Apagar este post? Isso não pode ser desfeito.')) return
        try {
          await client.deletePost(post)
          markDeleted(post.key)
          toast('Post apagado')
        } catch (err) {
          toast(errorMessage(err), { tone: 'error' })
        }
      }
    })
  }
  return items
}

export function PostActions({ post, wide }: { post: Post; wide?: boolean }) {
  const openComposer = useApp((s) => s.openComposer)
  const menu = useMenu()
  return (
    <div className={`actions ${wide ? 'wide' : ''}`}>
      <button
        className="action"
        aria-label="Responder"
        onClick={(e) => {
          e.stopPropagation()
          openComposer({ replyTo: post })
        }}
      >
        <MessageCircle size={18} strokeWidth={1.8} />
        <span className="count">
          <AnimatedNumber value={post.replyCount} />
        </span>
      </button>
      <RepostButton post={post} />
      <LikeButton post={post} />
      <button className="action" aria-label="Mais opções" onClick={menu.openAt}>
        <MoreHorizontal size={18} />
      </button>
      <Menu anchor={menu.anchor} items={postMenuItems(post)} onClose={menu.close} />
    </div>
  )
}

/* ---------------- pieces ---------------- */

export function AuthorLine({ post, time = true }: { post: Post; time?: boolean }) {
  const a = post.author
  return (
    <div className="post-head">
      <div className="post-names">
        <span
          className="post-name"
          onClick={(e) => {
            e.stopPropagation()
            openProfile(a)
          }}
        >
          <DisplayName name={a.displayName} emojis={a.emojis} />
        </span>
        <span
          className={`post-handle ${a.network}`}
          onClick={(e) => {
            e.stopPropagation()
            openProfile(a)
          }}
        >
          {a.network === 'bluesky' ? a.handle.replace(/\.bsky\.social$/, '') : '@' + a.handle}
        </span>
      </div>
      {time && (
        <span className="post-time" title={fullDate(post.createdAt)}>
          {shortAge(post.createdAt)}
        </span>
      )}
    </div>
  )
}

function SensitiveText({ post, children }: { post: Post; children: React.ReactNode }) {
  const [open, setOpen] = useState(false)
  if (!post.sensitive || post.sensitive.mediaOnly) return <>{children}</>
  return (
    <>
      <div className="cw" onClick={(e) => e.stopPropagation()}>
        <span>⚠ {post.sensitive.warning ?? 'Aviso de conteúdo'}</span>
        <button onClick={() => setOpen((o) => !o)}>{open ? 'Ocultar' : 'Mostrar'}</button>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 36 }}
            style={{ overflow: 'hidden' }}
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

export function QuoteView({ quote }: { quote: NonNullable<Post['quote']> }) {
  if (isQuoteUnavailable(quote)) return <div className="quote-unavailable">{quote.reason}</div>
  return (
    <div
      className="quote"
      onClick={(e) => {
        e.stopPropagation()
        openThread(quote)
      }}
    >
      <div className="post-head" style={{ gap: 8 }}>
        <Avatar author={quote.author} size={20} ring={false} />
        <AuthorLine post={quote} />
      </div>
      {quote.plainText && <RichTextView className="post-text" text={quote.text} />}
      <PostEmbeds post={quote} layoutPrefix={`q-${quote.key}`} nested />
    </div>
  )
}

export function PostEmbeds({ post, layoutPrefix, nested }: { post: Post; layoutPrefix: string; nested?: boolean }) {
  return (
    <>
      {post.media.length > 0 && (
        <MediaView
          media={post.media}
          layoutPrefix={layoutPrefix}
          sensitive={post.sensitive?.mediaOnly ? post.sensitive.warning ?? 'Conteúdo sensível' : undefined}
        />
      )}
      {post.card && !post.media.length && <LinkCardView card={post.card} compact={nested} />}
      {post.quote && !nested && <QuoteView quote={post.quote} />}
    </>
  )
}

function ParentPreview({ parent }: { parent: Post }) {
  return (
    <div
      className="parent-preview"
      onClick={(e) => {
        e.stopPropagation()
        openThread(parent)
      }}
    >
      <Avatar author={parent.author} size={22} ring={false} />
      <div style={{ minWidth: 0 }}>
        <strong style={{ color: 'var(--text)' }}>
          <DisplayName name={parent.author.displayName} emojis={parent.author.emojis} />
        </strong>
        <div className="pp-text">{parent.plainText || (parent.media.length ? '📷 Mídia' : '')}</div>
      </div>
    </div>
  )
}

/* ---------------- card ---------------- */

interface PostCardProps {
  item?: TimelineItem
  post?: Post
  variant?: PostVariant
  showParent?: boolean
  focused?: boolean
  /** Badge like "1/3" for self-threads. */
  badge?: string
  avatarSize?: number
  onOpen?: () => void
}

export const PostCard = memo(function PostCard({
  item,
  post: rawPost,
  variant = 'timeline',
  showParent = true,
  focused,
  badge,
  avatarSize,
  onOpen
}: PostCardProps) {
  const base = (item?.post ?? rawPost)!
  const post = usePost(base)
  const deleted = useApp((s) => !!s.deleted[base.key])
  if (deleted) return null

  const isFocus = variant === 'focus'
  const open = onOpen ?? (() => openThread(post))
  const layoutPrefix = `${item?.key ?? post.key}-${variant}`

  return (
    <article
      className={`post ${isFocus ? 'focus' : 'clickable'} ${focused ? 'keyboard-focus' : ''}`}
      data-key={item?.key ?? post.key}
      onClick={isFocus ? undefined : open}
      onAuxClick={(e) => e.button === 1 && void window.mare.openExternal(post.url)}
    >
      {item?.repostedBy && (
        <div className="post-context">
          <Repeat2 size={14} />
          <button
            onClick={(e) => {
              e.stopPropagation()
              openProfile(item.repostedBy!)
            }}
          >
            <DisplayName name={item.repostedBy.displayName} emojis={item.repostedBy.emojis} /> repostou
          </button>
        </div>
      )}
      {showParent && item?.parent && <ParentPreview parent={item.parent} />}
      <div className="post-gutter">
        <Avatar
          author={post.author}
          size={avatarSize ?? (isFocus ? 52 : 44)}
          onClick={(e) => {
            e.stopPropagation()
            openProfile(post.author)
          }}
        />
      </div>
      <div className="post-body">
        {isFocus ? (
          <div className="focus-head">
            <div style={{ minWidth: 0, flex: 1 }}>
              <div
                className="post-name"
                style={{ fontSize: 'var(--fs-focus)' }}
                onClick={() => openProfile(post.author)}
              >
                <DisplayName name={post.author.displayName} emojis={post.author.emojis} />
              </div>
              <div className={`post-handle ${post.network}`} onClick={() => openProfile(post.author)}>
                {post.network === 'mastodon' ? '@' : ''}
                {post.author.handle}
              </div>
            </div>
            {badge && <span className="thread-badge">{badge}</span>}
            <NetworkIcon network={post.network} size={16} style={{ color: `var(--${post.network === 'bluesky' ? 'bsky' : 'masto'})` }} />
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <AuthorLine post={post} />
            </div>
            {badge && <span className="thread-badge">{badge}</span>}
          </div>
        )}
        {!isFocus && !item?.parent && post.reply?.parentAuthorHandle && variant === 'timeline' && (
          <div className="reply-hint">Respondendo a @{post.reply.parentAuthorHandle}</div>
        )}
        <SensitiveText post={post}>
          {post.plainText && (
            <RichTextView
              className="post-text"
              text={post.text}
            />
          )}
          <PostEmbeds post={post} layoutPrefix={layoutPrefix} />
        </SensitiveText>
        {isFocus && (
          <div className="focus-meta">
            {fullDate(post.createdAt)}
            {post.via ? ` · via ${post.via}` : ''}
          </div>
        )}
        <PostActions post={post} wide={isFocus} />
      </div>
    </article>
  )
})
