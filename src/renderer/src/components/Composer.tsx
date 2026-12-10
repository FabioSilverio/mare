import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AtSign, Film, Hash, ImagePlus, Minus, TriangleAlert, X } from 'lucide-react'
import type { Author, DraftMedia, Network, Post } from '@/lib/types'
import { clientFor, errorMessage, useApp } from '@/lib/store'
import {
  activeMentionQuery,
  firstUrl,
  lengthFor,
  mentionTokenFor,
  textForNetwork,
  type MentionToken
} from '@/lib/compose'
import { Avatar } from './Avatar'
import { DisplayName } from './RichTextView'
import { NetworkIcon } from './Icons'
import { AnimatedNumber } from './AnimatedNumber'
import type { LinkPreview } from '../../../preload/index.d'
import './composer.css'

const DRAFT_KEY = 'mare.draft'
const spring = { type: 'spring' as const, stiffness: 520, damping: 38 }

let mediaSeq = 0

function CharRing({ used, limit, network }: { used: number; limit: number; network: Network }) {
  const left = limit - used
  const ratio = Math.min(1, used / limit)
  const r = 9
  const c = 2 * Math.PI * r
  const color = left < 0 ? 'var(--danger)' : left <= 20 ? '#e8a317' : `var(--${network === 'bluesky' ? 'bsky' : 'masto'})`
  return (
    <span className="char-ring" title={`${left} caracteres restantes`}>
      <svg width="22" height="22" viewBox="0 0 22 22">
        <circle cx="11" cy="11" r={r} fill="none" stroke="var(--separator-strong)" strokeWidth="2.5" />
        <motion.circle
          cx="11"
          cy="11"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={c}
          animate={{ strokeDashoffset: c * (1 - ratio) }}
          transition={spring}
          transform="rotate(-90 11 11)"
        />
      </svg>
      <span className="char-left" style={{ color: left < 0 ? 'var(--danger)' : undefined }}>
        <AnimatedNumber value={left} format={(n) => String(n)} />
      </span>
    </span>
  )
}

function CompactPost({ post, label }: { post: Post; label: string }) {
  return (
    <div className="compose-context">
      <div className="cc-label">{label}</div>
      <div className="cc-row">
        <Avatar author={post.author} size={28} ring={false} />
        <div style={{ minWidth: 0 }}>
          <strong>
            <DisplayName name={post.author.displayName} emojis={post.author.emojis} />
          </strong>{' '}
          <span className={`handle ${post.network}`}>@{post.author.handle}</span>
          <div className="cc-text">{post.plainText || (post.media.length ? '📷 Mídia' : '')}</div>
        </div>
      </div>
    </div>
  )
}

export function Composer() {
  const composer = useApp((s) => s.composer)
  return <AnimatePresence>{composer.open && <ComposerSheet key="sheet" />}</AnimatePresence>
}

function ComposerSheet() {
  const { replyTo, quote, initialText } = useApp((s) => s.composer)
  const close = useApp((s) => s.closeComposer)
  const bluesky = useApp((s) => s.bluesky)
  const mastodon = useApp((s) => s.mastodon)
  const defaults = useApp((s) => s.settings.defaultTargets)
  const toast = useApp((s) => s.toast)

  const available = useMemo(() => {
    const n: Network[] = []
    if (bluesky && !bluesky.guest) n.push('bluesky')
    if (mastodon) n.push('mastodon')
    return n
  }, [bluesky, mastodon])

  // Replies can only go to the network of the post being replied to.
  const locked = replyTo ? [replyTo.network] : null
  const [targets, setTargets] = useState<Network[]>(() => {
    if (locked) return locked.filter((n) => available.includes(n))
    const d = defaults.filter((n) => available.includes(n))
    return d.length ? d : available
  })

  const restoreDraft = !replyTo && !quote && !initialText
  const [text, setText] = useState(() => {
    if (initialText) return initialText
    if (restoreDraft) {
      try {
        return localStorage.getItem(DRAFT_KEY) ?? ''
      } catch {
        return ''
      }
    }
    if (replyTo?.network === 'mastodon') {
      // Mastodon convention: address the author (and others mentioned) explicitly.
      const me = clientFor('mastodon')?.me.handle
      const handles = new Set([replyTo.author.handle])
      for (const s of replyTo.text) if (s.t === 'mention' && s.network === 'mastodon') handles.add(s.handle)
      if (me) handles.delete(me)
      return [...handles].map((h) => `@${h} `).join('')
    }
    return ''
  })
  // Text the sheet opened with (e.g. "@author " for Mastodon replies) doesn't count as an edit.
  const startText = useRef(text)
  const [media, setMedia] = useState<DraftMedia[]>([])
  const [cw, setCw] = useState<string | null>(null)
  const [tokens, setTokens] = useState<MentionToken[]>([])
  const [card, setCard] = useState<LinkPreview | null>(null)
  const [dismissedCard, setDismissedCard] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const fileKind = useRef<'image' | 'video' | 'gif'>('image')

  /* ---------- draft persistence ---------- */
  useEffect(() => {
    if (!restoreDraft) return
    try {
      if (text) localStorage.setItem(DRAFT_KEY, text)
      else localStorage.removeItem(DRAFT_KEY)
    } catch {
      /* ignore */
    }
  }, [text, restoreDraft])

  useEffect(() => {
    const el = textRef.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])

  // Auto-grow textarea.
  useEffect(() => {
    const el = textRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 420)}px`
  }, [text])

  /* ---------- link preview ---------- */
  const url = firstUrl(text)
  useEffect(() => {
    if (!url || media.length || quote || url === dismissedCard) {
      setCard(null)
      return
    }
    if (card?.url === url) return
    const t = setTimeout(async () => {
      const preview = await window.mare.linkPreview(url).catch(() => null)
      if (preview && firstUrl(textRef.current?.value ?? '') === url) setCard({ ...preview, url })
    }, 700)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, media.length, quote, dismissedCard])

  /* ---------- mentions autocomplete ---------- */
  const [caret, setCaret] = useState(0)
  const mentionQuery = activeMentionQuery(text, caret)
  const [suggestions, setSuggestions] = useState<Author[]>([])
  const [suggestIdx, setSuggestIdx] = useState(0)
  useEffect(() => {
    if (!mentionQuery || mentionQuery.query.length < 1) {
      setSuggestions([])
      return
    }
    const q = mentionQuery.query
    const t = setTimeout(async () => {
      const results = await Promise.all(
        targets.map((n) =>
          clientFor(n)
            ?.typeahead(q)
            .catch(() => [] as Author[])
        )
      )
      // Interleave networks.
      const lists = results.map((r) => r ?? [])
      const merged: Author[] = []
      for (let i = 0; i < 8; i++) for (const l of lists) if (l[i]) merged.push(l[i])
      setSuggestions(merged.slice(0, 8))
      setSuggestIdx(0)
    }, 180)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mentionQuery?.query, targets.join()])

  const insertMention = (a: Author) => {
    if (!mentionQuery) return
    const tok = mentionTokenFor(a)
    const before = text.slice(0, mentionQuery.start)
    const after = text.slice(caret)
    const next = `${before}${tok.token} ${after.replace(/^\s/, '')}`
    setText(next)
    setTokens((t) => [...t.filter((x) => x.token !== tok.token), tok])
    setSuggestions([])
    const pos = before.length + tok.token.length + 1
    requestAnimationFrame(() => {
      textRef.current?.focus()
      textRef.current?.setSelectionRange(pos, pos)
      setCaret(pos)
    })
  }

  /* ---------- media ---------- */
  const addFiles = useCallback(
    async (files: File[]) => {
      const next = [...media]
      for (const file of files) {
        const kind: DraftMedia['kind'] = file.type === 'image/gif' ? 'gif' : file.type.startsWith('video/') ? 'video' : 'image'
        if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) continue
        if (kind === 'video' || kind === 'gif') {
          if (next.length) {
            toast('Vídeos e GIFs vão sozinhos no post.', { tone: 'error' })
            continue
          }
          if (file.size > 100 * 1024 * 1024) {
            toast('O vídeo passa de 100 MB.', { tone: 'error' })
            continue
          }
        } else if (next.some((m) => m.kind !== 'image') || next.length >= 4) {
          toast('Máximo de 4 imagens por post.', { tone: 'error' })
          continue
        }
        next.push({ id: `m${++mediaSeq}`, file, kind, alt: '', previewUrl: URL.createObjectURL(file) })
      }
      setMedia(next)
    },
    [media, toast]
  )

  // Revoke previews on close: read the latest list through a ref (the cleanup closure would be stale).
  const mediaRef = useRef(media)
  mediaRef.current = media
  useEffect(() => () => mediaRef.current.forEach((m) => URL.revokeObjectURL(m.previewUrl)), [])

  const pick = (kind: 'image' | 'video' | 'gif') => {
    fileKind.current = kind
    const input = fileRef.current!
    input.accept = kind === 'image' ? 'image/png,image/jpeg,image/webp' : kind === 'gif' ? 'image/gif' : 'video/mp4,video/webm,video/quicktime'
    input.multiple = kind === 'image'
    input.click()
  }

  const insertAtCaret = (s: string) => {
    const el = textRef.current
    const pos = el?.selectionStart ?? text.length
    const needsSpace = pos > 0 && !/\s/.test(text[pos - 1])
    const ins = (needsSpace ? ' ' : '') + s
    const next = text.slice(0, pos) + ins + text.slice(pos)
    setText(next)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(pos + ins.length, pos + ins.length)
      setCaret(pos + ins.length)
    })
  }

  /* ---------- validation ---------- */
  // Count what will actually be sent: a cross-network quote becomes a trailing link, and the
  // Mastodon content warning shares the status character budget.
  const lengths = targets.map((n) => {
    let body = textForNetwork(text, n, tokens)
    if (quote && quote.network !== n) body = `${body.trimEnd()}
${quote.url}`
    const extra = n === 'mastodon' && cw ? [...cw].length : 0
    return { n, used: lengthFor(n, body) + extra, limit: clientFor(n)?.charLimit ?? 300 }
  })
  const over = lengths.some((l) => l.used > l.limit)
  const empty = !text.trim() && !media.length
  const canPost = !busy && !empty && !over && targets.length > 0

  const toggleTarget = (n: Network) => {
    if (locked) return
    setTargets((t) => (t.includes(n) ? t.filter((x) => x !== n) : [...t, n]))
  }

  /* ---------- publish ---------- */
  const publish = async () => {
    if (!canPost) return
    setBusy(true)
    const results = await Promise.allSettled(
      targets.map(async (n) => {
        const client = clientFor(n)!
        return client.publish({
          text: textForNetwork(text, n, tokens),
          media,
          replyTo,
          quote,
          linkCard: card ?? undefined,
          contentWarning: n === 'mastodon' && cw ? cw : undefined
        })
      })
    )
    setBusy(false)
    const failed = targets.filter((_, i) => results[i].status === 'rejected')
    const ok = targets.filter((_, i) => results[i].status === 'fulfilled')
    const label = (n: Network) => (n === 'bluesky' ? 'Bluesky' : 'Mastodon')
    if (ok.length) {
      useApp.getState().bumpPublish()
      if (replyTo) useApp.getState().patchPost(replyTo.key, { replyCount: replyTo.replyCount + 1 })
    }
    if (!failed.length) {
      if (restoreDraft)
        try {
          localStorage.removeItem(DRAFT_KEY)
        } catch {
          /* ignore */
        }
      toast(`Publicado no ${ok.map(label).join(' e ')}`, { tone: 'success' })
      close()
      return
    }
    const err = (results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason
    toast(`Falhou no ${failed.map(label).join(' e ')}: ${errorMessage(err)}`, { tone: 'error' })
    // Keep the composer open only for the networks that failed.
    if (ok.length && !locked) setTargets(failed)
  }

  /* ---------- keyboard ---------- */
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (suggestions.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setSuggestIdx((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length)
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        insertMention(suggestions[suggestIdx])
        return
      }
      if (e.key === 'Escape') {
        e.stopPropagation()
        setSuggestions([])
        return
      }
    }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      void publish()
    }
  }

  // New posts keep a draft, but replies, quotes and attachments would be lost: confirm first.
  const requestClose = useCallback(() => {
    const loses = (!restoreDraft && text.trim() !== startText.current.trim()) || media.length > 0
    if (loses && !confirm('Descartar este post?')) return
    close()
  }, [restoreDraft, text, media.length, close])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !suggestions.length) requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose, suggestions.length])

  const noAccount = available.length === 0

  return (
    <motion.div
      className="composer-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onMouseDown={(e) => e.target === e.currentTarget && requestClose()}
    >
      <motion.div
        className={`composer ${dragging ? 'dragging' : ''}`}
        role="dialog"
        aria-label={replyTo ? 'Responder' : 'Novo post'}
        initial={{ opacity: 0, y: 48, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 36, scale: 0.98, transition: { duration: 0.18 } }}
        transition={{ type: 'spring', stiffness: 420, damping: 34 }}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          void addFiles([...e.dataTransfer.files])
        }}
      >
        <div className="composer-head">
          <button className="icon-btn glass" onClick={requestClose} aria-label="Fechar (Esc)">
            <X size={20} />
          </button>
          <div className="composer-title">{replyTo ? 'Responder' : quote ? 'Citar post' : 'Novo post'}</div>
          <motion.button
            className="pill-btn accent"
            disabled={!canPost}
            onClick={() => void publish()}
            whileTap={{ scale: 0.95 }}
            title="Publicar (Ctrl+Enter)"
          >
            {busy ? <span className="btn-spinner" /> : 'Publicar'}
          </motion.button>
        </div>

        {noAccount ? (
          <div className="center-msg">Conecte uma conta em Configurações para publicar.</div>
        ) : (
          <>
            <div className="targets">
              {available.map((n) => {
                const on = targets.includes(n)
                const l = lengths.find((x) => x.n === n)
                const me = clientFor(n)!.me
                return (
                  <motion.button
                    key={n}
                    layout
                    className={`target ${n} ${on ? 'on' : ''}`}
                    onClick={() => toggleTarget(n)}
                    disabled={!!locked && !on}
                    title={`${on ? 'Remover' : 'Publicar também no'} ${n === 'bluesky' ? 'Bluesky' : 'Mastodon'} (@${me.handle})`}
                    transition={spring}
                  >
                    <NetworkIcon network={n} size={16} />
                    <AnimatePresence initial={false} mode="popLayout">
                      {on && l ? (
                        <motion.span key="count" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -6 }}>
                          <CharRing used={l.used} limit={l.limit} network={n} />
                        </motion.span>
                      ) : (
                        <motion.span key="off" className="target-off" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                          {n === 'bluesky' ? 'Bluesky' : 'Mastodon'}
                        </motion.span>
                      )}
                    </AnimatePresence>
                  </motion.button>
                )
              })}
            </div>

            <div className="composer-body">
              {replyTo && <CompactPost post={replyTo} label="Respondendo a" />}

              <AnimatePresence initial={false}>
                {cw !== null && (
                  <motion.input
                    className="cw-input"
                    placeholder="Aviso de conteúdo (Mastodon)"
                    value={cw}
                    onChange={(e) => setCw(e.target.value)}
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 40, opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                  />
                )}
              </AnimatePresence>

              <div className="textarea-wrap">
                <textarea
                  ref={textRef}
                  className="compose-text"
                  value={text}
                  placeholder={replyTo ? 'Escreva sua resposta…' : 'O que está rolando?'}
                  spellCheck
                  onChange={(e) => {
                    setText(e.target.value)
                    setCaret(e.target.selectionStart)
                  }}
                  onSelect={(e) => setCaret((e.target as HTMLTextAreaElement).selectionStart)}
                  onKeyDown={onKeyDown}
                  onPaste={(e) => {
                    const files = [...e.clipboardData.files]
                    if (files.length) {
                      e.preventDefault()
                      void addFiles(files)
                    }
                  }}
                />
                <AnimatePresence>
                  {suggestions.length > 0 && (
                    <motion.div
                      className="suggestions"
                      initial={{ opacity: 0, y: -4, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -4, scale: 0.98 }}
                      transition={spring}
                    >
                      {suggestions.map((a, i) => (
                        <button
                          key={`${a.network}:${a.id}`}
                          className={i === suggestIdx ? 'active' : ''}
                          onMouseDown={(e) => {
                            e.preventDefault()
                            insertMention(a)
                          }}
                          onMouseEnter={() => setSuggestIdx(i)}
                        >
                          <Avatar author={a} size={28} />
                          <span className="sg-names">
                            <strong>
                              <DisplayName name={a.displayName} emojis={a.emojis} />
                            </strong>
                            <span className={`handle ${a.network}`}>@{a.handle}</span>
                          </span>
                          <NetworkIcon network={a.network} size={14} style={{ color: `var(--${a.network === 'bluesky' ? 'bsky' : 'masto'})` }} />
                        </button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <AnimatePresence initial={false}>
                {media.map((m) => (
                  <motion.div
                    key={m.id}
                    className="attachment"
                    layout
                    initial={{ opacity: 0, scale: 0.9, height: 0 }}
                    animate={{ opacity: 1, scale: 1, height: 'auto' }}
                    exit={{ opacity: 0, scale: 0.9, height: 0 }}
                    transition={spring}
                  >
                    <div className="att-thumb">
                      {m.kind === 'video' ? <video src={m.previewUrl} muted /> : <img src={m.previewUrl} alt="" />}
                      <button
                        className="att-remove"
                        aria-label="Remover anexo"
                        onClick={() => {
                          URL.revokeObjectURL(m.previewUrl)
                          setMedia((list) => list.filter((x) => x.id !== m.id))
                        }}
                      >
                        <Minus size={14} strokeWidth={3} />
                      </button>
                      {m.kind !== 'image' && <span className="att-kind">{m.kind === 'gif' ? 'GIF' : 'VÍDEO'}</span>}
                    </div>
                    <textarea
                      className="alt-input"
                      placeholder="Descreva a imagem para quem usa leitor de tela…"
                      value={m.alt}
                      maxLength={1500}
                      rows={2}
                      onChange={(e) => {
                        const alt = e.target.value
                        setMedia((list) => list.map((x) => (x.id === m.id ? { ...x, alt } : x)))
                      }}
                    />
                  </motion.div>
                ))}
              </AnimatePresence>

              <AnimatePresence>
                {card && !media.length && (
                  <motion.div
                    className="card-preview"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    transition={spring}
                  >
                    {card.image && <img src={card.image} alt="" />}
                    <div className="cp-body">
                      <div className="cp-domain">{new URL(card.url).hostname.replace(/^www\./, '')}</div>
                      <div className="cp-title">{card.title}</div>
                    </div>
                    <button
                      className="icon-btn"
                      aria-label="Remover prévia do link"
                      onClick={() => {
                        setDismissedCard(card.url)
                        setCard(null)
                      }}
                    >
                      <X size={16} />
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>

              {quote && <CompactPost post={quote} label="Citando" />}
            </div>

            <div className="composer-tools">
              <button title="Imagem" aria-label="Adicionar imagem" onClick={() => pick('image')} disabled={media.some((m) => m.kind !== 'image') || media.length >= 4}>
                <ImagePlus size={21} />
              </button>
              <button title="Vídeo" aria-label="Adicionar vídeo" onClick={() => pick('video')} disabled={media.length > 0}>
                <Film size={21} />
              </button>
              <button title="GIF" aria-label="Adicionar GIF" className="gif-btn" onClick={() => pick('gif')} disabled={media.length > 0}>
                GIF
              </button>
              <button title="Mencionar" aria-label="Mencionar" onClick={() => insertAtCaret('@')}>
                <AtSign size={20} />
              </button>
              <button title="Hashtag" aria-label="Hashtag" onClick={() => insertAtCaret('#')}>
                <Hash size={20} />
              </button>
              {targets.includes('mastodon') && (
                <button
                  title="Aviso de conteúdo (Mastodon)"
                  aria-label="Aviso de conteúdo"
                  className={cw !== null ? 'on' : ''}
                  onClick={() => setCw((v) => (v === null ? '' : null))}
                >
                  <TriangleAlert size={19} />
                </button>
              )}
              <div style={{ flex: 1 }} />
              <span className="tools-hint">Ctrl+Enter para publicar</span>
            </div>
          </>
        )}
        <input
          ref={fileRef}
          type="file"
          hidden
          onChange={(e) => {
            void addFiles([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
      </motion.div>
    </motion.div>
  )
}
