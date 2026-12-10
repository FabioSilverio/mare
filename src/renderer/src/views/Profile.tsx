import './profile.css'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { AtSign, CalendarDays, Check, ExternalLink, Layers, Link2, MoreHorizontal, Play, RefreshCw, UserRound } from 'lucide-react'
import type { Author, AuthorFeedFilter, Network, Post, Profile, TimelineItem } from '@/lib/types'
import { errorMessage, openThread, useApp } from '@/lib/store'
import { useAsync, usePaged } from '@/lib/hooks'
import { Page, EmptyState, PostSkeleton } from '@/components/Page'
import { PostCard } from '@/components/PostCard'
import { Avatar } from '@/components/Avatar'
import { DisplayName, RichTextView } from '@/components/RichTextView'
import { NetworkIcon } from '@/components/Icons'
import { AnimatedNumber } from '@/components/AnimatedNumber'
import { Menu, useMenu, type MenuEntry } from '@/components/Menu'

const NETWORK_LABEL: Record<Network, string> = { bluesky: 'Bluesky', mastodon: 'Mastodon' }

const TABS: { id: AuthorFeedFilter; label: string }[] = [
  { id: 'posts', label: 'Posts' },
  { id: 'replies', label: 'Respostas' },
  { id: 'media', label: 'Mídia' }
]

const EMPTY_TEXT: Record<AuthorFeedFilter, string> = {
  posts: 'Nenhum post por aqui ainda.',
  replies: 'Nenhuma resposta por aqui ainda.',
  media: 'Nenhuma mídia por aqui ainda.'
}

const joinedFmt = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' })

/* ================= entry point ================= */

/**
 * Profile screen. With `id` it shows that account; without props it shows the signed-in
 * user's own profile (with a Bluesky / Mastodon switch when both are connected).
 */
export function ProfileView({ network, id, author }: { network?: Network; id?: string; author?: Author }) {
  const bluesky = useApp((s) => s.bluesky)
  const mastodon = useApp((s) => s.mastodon)
  const selectTab = useApp((s) => s.selectTab)
  const reduceMotion = useApp((s) => s.settings.reduceMotion)
  const [pick, setPick] = useState<Network | undefined>()
  const switchId = useId()

  if (id) return <ProfileScreen network={network ?? author?.network ?? 'bluesky'} id={id} author={author} />

  const avail: Network[] = []
  if (bluesky && !bluesky.guest) avail.push('bluesky')
  if (mastodon) avail.push('mastodon')

  if (!avail.length) {
    return (
      <Page title="Perfil">
        <EmptyState
          icon={<UserRound size={42} strokeWidth={1.5} />}
          title="Nenhuma conta conectada"
          text="Conecte uma conta do Bluesky ou do Mastodon para ver o seu perfil."
          action={
            <button className="pill-btn accent" onClick={() => selectTab('settings')}>
              Conectar uma conta
            </button>
          }
        />
      </Page>
    )
  }

  const net = pick && avail.includes(pick) ? pick : avail[0]
  const me = (net === 'bluesky' ? bluesky : mastodon)!.me

  const switcher =
    avail.length > 1 ? (
      <div className="segmented" role="tablist" aria-label="Conta">
        {avail.map((n) => (
          <button key={n} role="tab" aria-selected={n === net} className={n === net ? 'active' : ''} onClick={() => setPick(n)}>
            {n === net && (
              <motion.span
                layoutId={`pf-net-${switchId}`}
                className="seg-bg"
                transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 500, damping: 38 }}
              />
            )}
            <span className="pf-net-seg">
              <NetworkIcon network={n} size={14} style={{ color: n === net ? `var(--${n === 'bluesky' ? 'bsky' : 'masto'})` : undefined }} />
              {NETWORK_LABEL[n]}
            </span>
          </button>
        ))}
      </div>
    ) : undefined

  return <ProfileScreen network={net} id={me.id} author={me} own switcher={switcher} />
}

/* ================= screen ================= */

function ProfileScreen({
  network,
  id,
  author,
  own,
  switcher
}: {
  network: Network
  id: string
  author?: Author
  own?: boolean
  switcher?: ReactNode
}) {
  const client = useApp((s) => (network === 'bluesky' ? s.bluesky : s.mastodon))
  const isGuest = useApp((s) => network === 'bluesky' && !!s.bluesky?.guest)
  const reduceMotion = useApp((s) => s.settings.reduceMotion)
  const toast = useApp((s) => s.toast)
  const openComposer = useApp((s) => s.openComposer)
  const menu = useMenu()
  const tabsId = useId()

  const scrollRef = useRef<HTMLDivElement>(null)
  const bannerRef = useRef<HTMLDivElement>(null)
  const nameRef = useRef<HTMLDivElement>(null)
  const [heroGone, setHeroGone] = useState(false)
  const [filter, setFilter] = useState<AuthorFeedFilter>('posts')
  const [followBusy, setFollowBusy] = useState(false)

  const curKey = `${network}:${id}`

  /* ---- profile ---- */
  const { data, setData, error: profileError, reload: reloadProfile } = useAsync(async () => {
    if (!client) throw new Error('Conecte uma conta para ver este perfil.')
    return { k: curKey, p: await client.profile(id) }
  }, [curKey, client])
  // useAsync keeps the previous value while a new one loads: ignore data that belongs to another profile.
  const profile: Profile | undefined = data?.k === curKey ? data.p : undefined
  const shown: Author | undefined = profile ?? author

  /* ---- reset when switching to another profile (own-profile switch reuses this component) ---- */
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = 0
    setHeroGone(false)
    setFilter('posts')
  }, [curKey])

  /* ---- scroll: banner parallax + header title reveal (transform-only, no re-render) ---- */
  const onScroll = useCallback((el: HTMLDivElement) => {
    const y = el.scrollTop
    const banner = bannerRef.current
    if (banner) {
      if (useApp.getState().settings.reduceMotion) banner.style.transform = ''
      else {
        const shift = Math.min(y * 0.35, 60)
        const scale = 1 + Math.min(y, 320) * 0.00035
        banner.style.transform = `translate3d(0, ${shift}px, 0) scale(${scale})`
      }
    }
    const name = nameRef.current
    if (name) setHeroGone(name.getBoundingClientRect().bottom < el.getBoundingClientRect().top + 56)
  }, [])

  /* ---- feed ---- */
  const fetchPage = useMemo(
    () => (client ? (cursor?: string) => client.authorFeed(id, filter, cursor) : null),
    [client, id, filter]
  )
  const feed = usePaged<TimelineItem>(fetchPage, [curKey, filter, client])
  const { items, loading: feedLoading, error: feedError, done, loadMore, reload: reloadFeed } = feed

  const onEnd = useCallback(() => {
    if (!feedLoading && !done && !feedError) void loadMore()
  }, [feedLoading, done, feedError, loadMore])

  // Short content never fires a scroll event: keep filling until the viewport is covered.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || feedLoading || done || feedError || !items.length) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 900) void loadMore()
  }, [items.length, feedLoading, done, feedError, loadMore])

  /* ---- actions ---- */
  const isMe = !!own || !!profile?.isMe
  const canInteract = !isMe && !isGuest && !!client

  async function toggleFollow() {
    if (!profile || !client || followBusy) return
    const before = profile
    const on = !before.viewer.following
    setData({
      k: curKey,
      p: { ...before, viewer: { ...before.viewer, following: on }, followers: Math.max(0, before.followers + (on ? 1 : -1)) }
    })
    setFollowBusy(true)
    try {
      const viewer = await client.follow(before, on)
      setData((d) => (d && d.k === curKey ? { k: curKey, p: { ...d.p, viewer } } : d))
    } catch (err) {
      setData({ k: curKey, p: before })
      toast(errorMessage(err), { tone: 'error' })
    } finally {
      setFollowBusy(false)
    }
  }

  const profileUrl =
    profile?.url ?? shown?.url ?? (shown && network === 'bluesky' ? `https://bsky.app/profile/${shown.handle}` : undefined)

  const menuItems: MenuEntry[] = [
    ...(profileUrl
      ? ([
          {
            label: 'Copiar link do perfil',
            icon: <Link2 size={16} />,
            run: () => {
              void navigator.clipboard.writeText(profileUrl)
              toast('Link copiado', { tone: 'success' })
            }
          },
          { label: 'Abrir no navegador', icon: <ExternalLink size={16} />, run: () => void window.mare.openExternal(profileUrl) }
        ] as MenuEntry[])
      : []),
    ...(shown
      ? ([
          {
            label: 'Copiar usuário',
            icon: <AtSign size={16} />,
            run: () => {
              void navigator.clipboard.writeText(`@${shown.handle}`)
              toast('Usuário copiado', { tone: 'success' })
            }
          }
        ] as MenuEntry[])
      : [])
  ]

  const spring = reduceMotion ? { duration: 0 } : { type: 'spring' as const, stiffness: 500, damping: 36 }
  const name = shown ? shown.displayName || shown.handle : ''

  /* ---- feed body ---- */
  let body: ReactNode
  if (!client) {
    body = <EmptyState title="Conta não conectada" text="Conecte esta conta nos ajustes para ver o perfil." />
  } else if (profileError && !profile && !items.length) {
    body = (
      <EmptyState
        icon={<UserRound size={40} strokeWidth={1.5} />}
        title="Não foi possível carregar o perfil"
        text={profileError}
        action={
          <button
            className="pill-btn"
            onClick={() => {
              void reloadProfile()
              void reloadFeed()
            }}
          >
            <RefreshCw size={16} /> Tentar de novo
          </button>
        }
      />
    )
  } else if (profile?.viewer.blocked) {
    body = <EmptyState title="Perfil bloqueado" text="Você bloqueou esta conta, então os posts ficam ocultos." />
  } else if (!items.length && feedLoading) {
    body = filter === 'media' ? <MediaSkeleton /> : <PostSkeleton count={4} />
  } else if (feedError && !items.length) {
    body = (
      <EmptyState
        title="Não foi possível carregar"
        text={feedError}
        action={
          <button className="pill-btn" onClick={() => void reloadFeed()}>
            <RefreshCw size={16} /> Tentar de novo
          </button>
        }
      />
    )
  } else if (!items.length && done) {
    body = <EmptyState title={EMPTY_TEXT[filter]} />
  } else {
    body = (
      <>
        {filter === 'media' ? (
          <MediaTiles items={items} animate={!reduceMotion} />
        ) : (
          items.map((it, i) => (
            <motion.div
              key={it.key}
              initial={reduceMotion ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ ...spring, delay: i < 10 ? i * 0.03 : 0 }}
            >
              <PostCard item={it} />
              {i < items.length - 1 && <div className="post-sep" />}
            </motion.div>
          ))
        )}
        {feedLoading && (
          <div className="pf-more" role="status" aria-label="Carregando">
            <div className="spinner" />
          </div>
        )}
        {feedError && !feedLoading && (
          <div className="pf-more">
            <button className="pill-btn" onClick={() => void loadMore()}>
              <RefreshCw size={16} /> Tentar de novo
            </button>
          </div>
        )}
      </>
    )
  }

  return (
    <Page
      title={
        <span className={`pf-title ${heroGone ? 'on' : ''}`}>
          {shown ? <DisplayName name={name} emojis={shown.emojis} /> : ''}
        </span>
      }
      subtitle={
        <span className={`pf-title ${heroGone ? 'on' : ''}`}>
          {profile ? `${profile.posts.toLocaleString('pt-BR')} posts` : ' '}
        </span>
      }
      headerExtra={switcher}
      scrollRef={scrollRef}
      onScroll={onScroll}
      onEndReached={onEnd}
    >
      <div className={`pf ${network}`}>
        {/* Hero banner (extends under the translucent header) */}
        <div className="pf-banner">
          <div className="pf-banner-media" ref={bannerRef}>
            {profile?.banner ? (
              <img className="pf-banner-img" src={profile.banner} alt="" decoding="async" />
            ) : (
              <div className="pf-banner-fallback" />
            )}
          </div>
        </div>

        <div className="pf-top">
          {shown ? (
            <div className="pf-avatar">
              <Avatar author={shown} size={88} ring={false} />
            </div>
          ) : (
            <div className="pf-avatar">
              <div className="skeleton" style={{ width: 88, height: 88, borderRadius: '50%' }} />
            </div>
          )}

          <div className="pf-actions">
            {canInteract &&
              (profile ? (
                <FollowButton following={profile.viewer.following} onToggle={toggleFollow} reduceMotion={reduceMotion} />
              ) : (
                <div className="skeleton" style={{ width: 104, height: 38, borderRadius: 19 }} />
              ))}
            {canInteract && shown && (
              <button className="pill-btn" onClick={() => openComposer({ initialText: `@${shown.handle} ` })}>
                <AtSign size={16} /> Mencionar
              </button>
            )}
            {menuItems.length > 0 && (
              <>
                <button className="icon-btn" aria-label="Mais opções" title="Mais opções" onClick={menu.openAt}>
                  <MoreHorizontal size={20} />
                </button>
                <Menu anchor={menu.anchor} items={menuItems} onClose={menu.close} />
              </>
            )}
          </div>
        </div>

        {/* Identity */}
        <div className="pf-name" ref={nameRef}>
          {shown ? <DisplayName name={name} emojis={shown.emojis} /> : <div className="skeleton" style={{ width: 180, height: 24 }} />}
        </div>
        {shown && (
          <div className="pf-handle-row">
            <span className={`pf-handle handle ${network}`}>
              <NetworkIcon network={network} size={14} />@{shown.handle}
            </span>
            {profile?.viewer.followedBy && !isMe && <span className="pf-chip">Segue você</span>}
            {shown.bot && <span className="pf-chip">Bot</span>}
            {profile?.viewer.muted && <span className="pf-chip">Silenciado</span>}
            {profile?.viewer.blocked && <span className="pf-chip warn">Bloqueado</span>}
          </div>
        )}

        {profile ? (
          <>
            {profile.description.length > 0 && (
              <div className="pf-bio">
                <RichTextView text={profile.description} />
              </div>
            )}

            {profile.fields && profile.fields.length > 0 && (
              <dl className="pf-fields">
                {profile.fields.map((f, i) => (
                  <div key={i} className={`pf-field ${f.verified ? 'verified' : ''}`}>
                    <dt title={f.name}>{f.name}</dt>
                    <dd>
                      <span className="pf-field-v">
                        <RichTextView text={f.value} />
                      </span>
                      {f.verified && <Check size={15} strokeWidth={2.6} className="pf-verified" aria-label="Verificado" />}
                    </dd>
                  </div>
                ))}
              </dl>
            )}

            {profile.createdAt && !Number.isNaN(Date.parse(profile.createdAt)) && (
              <div className="pf-meta">
                <span>
                  <CalendarDays size={14} /> Entrou em {joinedFmt.format(new Date(profile.createdAt))}
                </span>
              </div>
            )}

            <div className="pf-stats">
              <Stat value={profile.posts} label="posts" />
              <Stat value={profile.followers} label="seguidores" />
              <Stat value={profile.following} label="seguindo" />
            </div>
          </>
        ) : (
          !profileError && (
            <div className="pf-skel">
              <div className="skeleton" style={{ width: '92%', height: 13 }} />
              <div className="skeleton" style={{ width: '64%', height: 13, marginTop: 9 }} />
              <div className="skeleton" style={{ width: 230, height: 14, marginTop: 18 }} />
            </div>
          )
        )}

        {/* Feed tabs */}
        <div className="pf-tabsbar">
          <div className="segmented pf-tabs" role="tablist" aria-label="Conteúdo do perfil">
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={filter === t.id}
                className={filter === t.id ? 'active' : ''}
                onClick={() => setFilter(t.id)}
              >
                {filter === t.id && <motion.span layoutId={`pf-tab-${tabsId}`} className="seg-bg" transition={spring} />}
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={filter}
            className="pf-feed"
            initial={reduceMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={spring}
          >
            {body}
          </motion.div>
        </AnimatePresence>
      </div>
    </Page>
  )
}

/* ================= pieces ================= */

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <span className="pf-stat">
      <b className="pf-num">
        <AnimatedNumber value={value} />
      </b>
      {label}
    </span>
  )
}

function FollowButton({ following, onToggle, reduceMotion }: { following: boolean; onToggle: () => void; reduceMotion: boolean }) {
  const [hover, setHover] = useState(false)
  const label = following ? (hover ? 'Deixar de seguir' : 'Seguindo') : 'Seguir'
  const state = !following ? 'accent' : hover ? 'unfollow' : 'following'
  return (
    <motion.button
      layout={!reduceMotion}
      className={`pill-btn pf-follow ${state}`}
      style={{ borderRadius: 19 }}
      transition={{ type: 'spring', stiffness: 500, damping: 36 }}
      onClick={onToggle}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onBlur={() => setHover(false)}
      whileTap={reduceMotion ? undefined : { scale: 0.96 }}
      aria-pressed={following}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={label}
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: reduceMotion ? 0 : 0.16 }}
        >
          {label}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  )
}

function MediaSkeleton() {
  return (
    <div className="pf-media">
      {Array.from({ length: 9 }, (_, i) => (
        <div key={i} className="skeleton pf-tile" />
      ))}
    </div>
  )
}

/** 3-column grid: one tile per post (first media), badge when the post has more. */
function MediaTiles({ items, animate }: { items: TimelineItem[]; animate: boolean }) {
  const tiles = useMemo(() => {
    const seen = new Set<string>()
    const out: { post: Post; index: number }[] = []
    for (const it of items) {
      const post = it.post
      if (!post.media.length || seen.has(post.key)) continue
      seen.add(post.key)
      out.push({ post, index: out.length })
    }
    return out
  }, [items])

  return (
    <div className="pf-media">
      {tiles.map(({ post, index }) => {
        const m = post.media[0]
        const thumb = m.kind === 'image' ? m.thumb : m.thumb
        const hidden = !!post.sensitive
        return (
          <motion.button
            key={post.key}
            className={`pf-tile ${hidden ? 'blur' : ''}`}
            aria-label={m.alt || `Mídia de ${post.author.displayName}`}
            onClick={() => openThread(post)}
            initial={animate ? { opacity: 0, scale: 0.94 } : false}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: 'spring', stiffness: 500, damping: 36, delay: index < 18 ? (index % 3) * 0.04 + Math.floor(index / 3) * 0.02 : 0 }}
          >
            {thumb ? <img src={thumb} alt="" loading="lazy" decoding="async" /> : <div className="pf-tile-empty" />}
            {m.kind === 'video' && (
              <span className="pf-tile-badge left">
                <Play size={14} fill="currentColor" />
              </span>
            )}
            {post.media.length > 1 && (
              <span className="pf-tile-badge">
                <Layers size={14} />
              </span>
            )}
          </motion.button>
        )
      })}
    </div>
  )
}
