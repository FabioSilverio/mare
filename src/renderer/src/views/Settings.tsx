import { updateAction, useUpdater } from '@/lib/updater'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { AlertCircle, Check, ChevronDown, Eye, EyeOff, X } from 'lucide-react'
import { Page } from '@/components/Page'
import { Avatar } from '@/components/Avatar'
import { BlueskyIcon, MareLogo, MastodonIcon } from '@/components/Icons'
import { DisplayName } from '@/components/RichTextView'
import { errorMessage, useApp, type ThemeMode } from '@/lib/store'
import { connectBluesky, connectMastodon, disconnect } from '@/lib/accounts'
import { readLocal, testSyncServer } from '@/lib/sync'
import { relative } from '@/lib/time'
import type { Network, ReadPosition } from '@/lib/types'
import './settings.css'

const SPRING = { type: 'spring', stiffness: 500, damping: 36 } as const
const APP_PASSWORDS_URL = 'https://bsky.app/settings/app-passwords'

/* ====================================================================== */
/*  Building blocks                                                        */
/* ====================================================================== */

/** Animated iOS-style switch. */
export function Toggle({
  checked,
  onChange,
  label,
  disabled
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  disabled?: boolean
}) {
  const [pressed, setPressed] = useState(false)
  const release = () => setPressed(false)
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
      onPointerDown={() => setPressed(true)}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
    >
      <motion.span
        className="thumb"
        initial={false}
        animate={{ x: checked ? (pressed ? 14 : 20) : 0, width: pressed ? 28 : 22 }}
        transition={{ type: 'spring', stiffness: 600, damping: 34 }}
      />
    </button>
  )
}

function Section({ title, delay = 0, children }: { title: string; delay?: number; children: ReactNode }) {
  return (
    <motion.section
      className="set-section"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING, delay }}
    >
      <h2 className="set-title">{title}</h2>
      {children}
    </motion.section>
  )
}

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-label">
        <b>{label}</b>
        {hint && <span>{hint}</span>}
      </div>
      {children}
    </div>
  )
}

function FormError({ message }: { message?: string }) {
  return (
    <AnimatePresence initial={false}>
      {message && (
        <motion.div
          className="form-error"
          role="alert"
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          exit={{ opacity: 0, height: 0 }}
          transition={SPRING}
        >
          <AlertCircle size={16} />
          <span>{message}</span>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/* ====================================================================== */
/*  Login forms (reused by onboarding)                                     */
/* ====================================================================== */

function friendlyLoginError(err: unknown): string {
  const raw = errorMessage(err)
  if (/invalid identifier or password|authentication|AuthenticationRequired/i.test(raw))
    return 'Usuário ou senha de app incorretos. Use uma senha de app, não a senha da sua conta.'
  if (/rate.?limit|too many/i.test(raw)) return 'Muitas tentativas. Espere um pouco e tente de novo.'
  if (/fetch|network|failed to load/i.test(raw)) return 'Sem conexão com o servidor. Verifique sua internet.'
  return raw
}

export function BlueskyLoginForm({ onDone }: { onDone?: () => void }) {
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || !identifier.trim() || !password.trim()) return
    setBusy(true)
    setError(undefined)
    try {
      await connectBluesky(identifier.trim().replace(/^@/, ''), password.trim())
      setPassword('')
      onDone?.()
    } catch (err) {
      setError(friendlyLoginError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="login-form" onSubmit={submit}>
      <input
        className="text-input"
        placeholder="Handle ou e-mail (ex.: voce.bsky.social)"
        value={identifier}
        onChange={(e) => setIdentifier(e.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoComplete="username"
        aria-label="Handle ou e-mail do Bluesky"
        disabled={busy}
      />
      <div className="field has-action">
        <input
          className="text-input"
          type={show ? 'text' : 'password'}
          placeholder="Senha de app (xxxx-xxxx-xxxx-xxxx)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          spellCheck={false}
          aria-label="Senha de app do Bluesky"
          disabled={busy}
        />
        <button type="button" className="field-action" onClick={() => setShow((v) => !v)} aria-label={show ? 'Ocultar senha' : 'Mostrar senha'}>
          {show ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
      <p className="form-help">
        Use uma <b>senha de app</b>, nunca a senha da sua conta. Crie uma em{' '}
        <button type="button" className="inline" onClick={() => void window.mare.openExternal(APP_PASSWORDS_URL)}>
          bsky.app/settings/app-passwords
        </button>
        . Para usar as mensagens diretas, marque <b>“Permitir acesso às mensagens diretas”</b> ao criá-la.
      </p>
      <FormError message={error} />
      <div className="form-actions">
        <button className="pill-btn bsky" type="submit" disabled={busy || !identifier.trim() || !password.trim()}>
          {busy && <span className="btn-spin" />}
          {busy ? 'Entrando…' : 'Entrar no Bluesky'}
        </button>
      </div>
    </form>
  )
}

export function MastodonLoginForm({ onDone }: { onDone?: () => void }) {
  const [instance, setInstance] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const host = instance.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '')
    if (busy || !host) return
    setBusy(true)
    setError(undefined)
    try {
      await connectMastodon(host)
      onDone?.()
    } catch (err) {
      setError(friendlyLoginError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="login-form" onSubmit={submit}>
      <input
        className="text-input"
        placeholder="mastodon.social"
        value={instance}
        onChange={(e) => setInstance(e.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-label="Instância do Mastodon"
        disabled={busy}
      />
      <p className="form-help">Digite o endereço da sua instância. Uma janela vai abrir para você autorizar o acesso do Maré à sua conta.</p>
      <AnimatePresence initial={false}>
        {busy && (
          <motion.div
            className="form-progress"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={SPRING}
          >
            <span className="btn-spin" /> Aguardando a autorização na janela aberta…
          </motion.div>
        )}
      </AnimatePresence>
      <FormError message={error} />
      <div className="form-actions">
        <button className="pill-btn masto" type="submit" disabled={busy || !instance.trim()}>
          {busy && <span className="btn-spin" />}
          {busy ? 'Conectando…' : 'Entrar'}
        </button>
      </div>
    </form>
  )
}

/* ====================================================================== */
/*  Accounts                                                               */
/* ====================================================================== */

const NET_NAME: Record<Network, string> = { bluesky: 'Bluesky', mastodon: 'Mastodon' }

function AccountCard({ network }: { network: Network }) {
  const client = useApp((s) => (network === 'bluesky' ? s.bluesky : s.mastodon))
  const toast = useApp((s) => s.toast)
  const guest = useApp((s) => network === 'bluesky' && !!s.bluesky?.guest)
  const connected = !!client && !guest
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const Icon = network === 'bluesky' ? BlueskyIcon : MastodonIcon

  useEffect(() => {
    if (!connected) setConfirming(false)
  }, [connected])

  const doDisconnect = async () => {
    setBusy(true)
    try {
      await disconnect(network)
      toast(`Conta do ${NET_NAME[network]} desconectada.`, { tone: 'success' })
    } catch (err) {
      toast(errorMessage(err), { tone: 'error' })
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  return (
    <motion.div layout="size" className="set-card" transition={SPRING} style={{ overflow: 'hidden' }}>
      {connected && client ? (
        <div className="acc-head">
          <Avatar author={client.me} size={44} />
          <div className="acc-info">
            <div className="acc-name">
              <DisplayName name={client.me.displayName || client.me.handle} emojis={client.me.emojis} />
            </div>
            <div className={`acc-handle ${network}`}>{client.me.handle}</div>
          </div>
          <AnimatePresence mode="wait" initial={false}>
            {confirming ? (
              <motion.div
                key="confirm"
                className="acc-confirm"
                initial={{ opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 10 }}
                transition={SPRING}
              >
                <span>Desconectar?</span>
                <button className="pill-btn sm" onClick={() => setConfirming(false)} disabled={busy}>
                  Cancelar
                </button>
                <button className="pill-btn sm fill-danger" onClick={() => void doDisconnect()} disabled={busy}>
                  {busy && <span className="btn-spin" />} Desconectar
                </button>
              </motion.div>
            ) : (
              <motion.button
                key="ask"
                className="pill-btn sm danger"
                onClick={() => setConfirming(true)}
                initial={{ opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -10 }}
                transition={SPRING}
              >
                Desconectar
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      ) : (
        <div style={{ padding: '14px 0 16px' }}>
          <div className="acc-head" style={{ paddingTop: 0 }}>
            <div className={`acc-net ${network}`}>
              <Icon size={22} />
            </div>
            <div className="acc-info">
              <div className="acc-name">{NET_NAME[network]}</div>
              <div className="acc-sub">{guest ? 'Modo visitante (somente leitura)' : 'Não conectado'}</div>
            </div>
          </div>
          {network === 'bluesky' ? <BlueskyLoginForm /> : <MastodonLoginForm />}
        </div>
      )}
    </motion.div>
  )
}

/* ====================================================================== */
/*  Sections                                                               */
/* ====================================================================== */

const THEMES: { id: ThemeMode; label: string }[] = [
  { id: 'system', label: 'Sistema' },
  { id: 'light', label: 'Claro' },
  { id: 'dark', label: 'Escuro' }
]

function AppearanceSection() {
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.updateSettings)
  const pct = ((settings.textScale - 0.9) / (1.25 - 0.9)) * 100

  return (
    <div className="set-card">
      <div className="set-row">
        <div className="set-label">
          <b>Tema</b>
        </div>
        <div className="segmented" role="radiogroup" aria-label="Tema">
          {THEMES.map((t) => (
            <button
              key={t.id}
              role="radio"
              aria-checked={settings.theme === t.id}
              className={settings.theme === t.id ? 'active' : ''}
              onClick={() => update({ theme: t.id })}
            >
              {settings.theme === t.id && <motion.span layoutId="theme-seg" className="seg-bg" transition={SPRING} />}
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="set-row col">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div className="set-label">
            <b>Tamanho do texto</b>
            <span>{Math.round(settings.textScale * 100)}%</span>
          </div>
          {settings.textScale !== 1 && (
            <button className="pill-btn sm" onClick={() => update({ textScale: 1 })}>
              Restaurar
            </button>
          )}
        </div>
        <div>
          <input
            className="range"
            type="range"
            min={0.9}
            max={1.25}
            step={0.05}
            value={settings.textScale}
            onChange={(e) => update({ textScale: Math.round(parseFloat(e.target.value) * 100) / 100 })}
            style={{ ['--pct' as string]: `${pct}%` }}
            aria-label="Tamanho do texto"
          />
          <div className="scale-ends">
            <span style={{ fontSize: 12 }}>A</span>
            <span style={{ fontSize: 20 }}>A</span>
          </div>
        </div>
        <div className="scale-preview" style={{ fontSize: `${15 * settings.textScale}px` }}>
          A maré sobe e desce, e a conversa continua. Esta é uma prévia do tamanho do texto.
        </div>
      </div>

      <Row label="Reduzir animações" hint="Diminui movimentos e transições na interface.">
        <Toggle checked={settings.reduceMotion} onChange={(v) => update({ reduceMotion: v })} label="Reduzir animações" />
      </Row>
      <Row label="Reproduzir vídeos automaticamente" hint="Vídeos e GIFs começam a tocar sem som ao aparecer na tela.">
        <Toggle checked={settings.autoplayVideos} onChange={(v) => update({ autoplayVideos: v })} label="Reproduzir vídeos automaticamente" />
      </Row>
    </div>
  )
}

type TestState = { phase: 'idle' } | { phase: 'testing' } | { phase: 'ok' } | { phase: 'fail'; message: string }

function SyncSection() {
  const settings = useApp((s) => s.settings)
  const update = useApp((s) => s.updateSettings)
  const bluesky = useApp((s) => s.bluesky)
  const mastodon = useApp((s) => s.mastodon)
  const [test, setTest] = useState<TestState>({ phase: 'idle' })
  const [saved, setSaved] = useState<ReadPosition | null>(() => readLocal())
  const [help, setHelp] = useState(false)

  const canTest = !!bluesky && !bluesky.guest
  const url = settings.syncServerUrl.trim()

  useEffect(() => {
    const id = setInterval(() => setSaved(readLocal()), 5000)
    return () => clearInterval(id)
  }, [])

  const runTest = async () => {
    if (!url) return
    setTest({ phase: 'testing' })
    try {
      const ok = await testSyncServer(url)
      setTest(ok ? { phase: 'ok' } : { phase: 'fail', message: canTest ? 'O serviço não respondeu como esperado.' : 'Conecte o Bluesky para testar.' })
    } catch (err) {
      setTest({ phase: 'fail', message: errorMessage(err) })
    }
  }

  return (
    <div className="set-card">
      <div className="set-row col">
        <p className="set-note">
          Sua posição de leitura da timeline é sincronizada entre dispositivos, então você continua de onde parou. Contas do{' '}
          <b style={{ color: 'var(--masto)' }}>Mastodon</b> sincronizam automaticamente pela API de marcadores do Mastodon
          {mastodon ? ' (ativo).' : '.'} Para o <b style={{ color: 'var(--bsky)' }}>Bluesky</b>, informe o endereço do serviço de
          sincronização do Maré.
        </p>
      </div>

      <div className="set-row col">
        <div className="set-label">
          <b>Serviço de sincronização (Bluesky)</b>
        </div>
        <div className="sync-test">
          <input
            className="text-input"
            placeholder="https://seu-projeto.vercel.app"
            value={settings.syncServerUrl}
            onChange={(e) => {
              update({ syncServerUrl: e.target.value })
              setTest({ phase: 'idle' })
            }}
            spellCheck={false}
            autoCapitalize="none"
            aria-label="Endereço do serviço de sincronização"
          />
          <button className="pill-btn" onClick={() => void runTest()} disabled={!url || test.phase === 'testing'}>
            {test.phase === 'testing' && <span className="btn-spin" />}
            Testar
          </button>
        </div>
        <AnimatePresence initial={false} mode="wait">
          {test.phase !== 'idle' && (
            <motion.div
              key={test.phase}
              className={`sync-status ${test.phase}`}
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={SPRING}
            >
              {test.phase === 'testing' && (
                <>
                  <span className="btn-spin" /> Testando conexão…
                </>
              )}
              {test.phase === 'ok' && (
                <>
                  <motion.span className="sync-badge" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ ...SPRING, delay: 0.05 }}>
                    <Check size={13} strokeWidth={3} />
                  </motion.span>
                  Conectado! O serviço está funcionando.
                </>
              )}
              {test.phase === 'fail' && (
                <>
                  <motion.span className="sync-badge" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ ...SPRING, delay: 0.05 }}>
                    <X size={13} strokeWidth={3} />
                  </motion.span>
                  {test.message}
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
        <p className="set-hint">
          A pasta <code>sync-server</code> do projeto contém o serviço, pronto para publicar na Vercel.{' '}
          <button className="disclosure" onClick={() => setHelp((v) => !v)} aria-expanded={help}>
            Como publicar
            <motion.span style={{ display: 'grid' }} animate={{ rotate: help ? 180 : 0 }} transition={SPRING}>
              <ChevronDown size={15} />
            </motion.span>
          </button>
        </p>
        <AnimatePresence initial={false}>
          {help && (
            <motion.ol
              className="set-steps"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={SPRING}
              style={{ overflow: 'hidden' }}
            >
              <li>
                Na pasta <code>sync-server</code>, rode <code>npm install</code> e depois <code>vercel deploy --prod</code>.
              </li>
              <li>No painel da Vercel, adicione o <b>Upstash Redis</b> pelo Marketplace (Storage).</li>
              <li>Cole aqui a URL do projeto (ex.: <code>https://seu-projeto.vercel.app</code>) e toque em Testar.</li>
            </motion.ol>
          )}
        </AnimatePresence>
      </div>

      <Row label="Nome deste dispositivo" hint="Aparece ao ver de onde veio a última posição salva.">
        <input
          className="text-input"
          style={{ width: 210 }}
          value={settings.deviceName}
          onChange={(e) => update({ deviceName: e.target.value })}
          maxLength={40}
          aria-label="Nome do dispositivo"
        />
      </Row>

      <Row
        label="Última posição salva"
        hint={saved ? `${relative(saved.updatedAt)}${saved.device ? ` · ${saved.device}` : ''}` : 'Nenhuma posição salva ainda.'}
      />
    </div>
  )
}

function NotificationsSection() {
  const enabled = useApp((s) => s.settings.desktopNotifications)
  const update = useApp((s) => s.updateSettings)
  return (
    <div className="set-card">
      <Row label="Notificações na área de trabalho" hint="Avisa sobre menções, respostas e novas mensagens enquanto o Maré estiver aberto.">
        <Toggle checked={enabled} onChange={(v) => update({ desktopNotifications: v })} label="Notificações na área de trabalho" />
      </Row>
    </div>
  )
}

function AboutSection() {
  const status = useUpdater((s) => s.status)
  const current = useUpdater((s) => s.current)
  const line =
    status.state === 'checking'
      ? 'Procurando atualizações…'
      : status.state === 'none'
        ? 'Você está na versão mais recente.'
        : status.state === 'available'
          ? `Versão ${status.version} disponível.`
          : status.state === 'downloading'
            ? `Baixando a versão ${status.version}… ${status.percent}%`
            : status.state === 'ready'
              ? `Versão ${status.version} baixada. Reinicie para instalar.`
              : status.state === 'error'
                ? `Não foi possível atualizar: ${status.message}`
                : status.state === 'unsupported' && status.reason === 'portable'
                  ? 'A versão portátil não se atualiza sozinha: o botão abre a página de downloads.'
                  : status.state === 'unsupported'
                    ? 'Atualizações automáticas só funcionam no app instalado.'
                    : 'Atualizações chegam pelo GitHub.'
  const button =
    status.state === 'available' || status.state === 'error'
      ? 'Baixar atualização'
      : status.state === 'ready'
        ? 'Reiniciar e atualizar'
        : status.state === 'unsupported' && status.reason === 'portable'
          ? 'Abrir downloads'
          : 'Procurar atualizações'
  return (
    <div className="set-card">
      <div className="about">
        <MareLogo size={52} />
        <div>
          <h3>Maré {current || '0.1.0'}</h3>
          <p>Um cliente para Windows que junta Bluesky e Mastodon numa timeline só, com a sua posição de leitura sempre em sincronia.</p>
        </div>
      </div>
      <div className="about-update">
        <span>{line}</span>
        <button
          className={`pill-btn ${status.state === 'ready' || status.state === 'available' ? 'accent' : ''}`}
          onClick={updateAction}
          disabled={status.state === 'checking' || status.state === 'downloading' || (status.state === 'unsupported' && status.reason === 'dev')}
        >
          {button}
        </button>
      </div>
    </div>
  )
}

/* ====================================================================== */
/*  View                                                                   */
/* ====================================================================== */

export function SettingsView() {
  const reduce = useApp((s) => s.settings.reduceMotion)
  return (
    <MotionConfig reducedMotion={reduce ? 'always' : 'user'}>
      <Page title="Configurações">
        <Section title="Contas">
          <AccountCard network="bluesky" />
          <AccountCard network="mastodon" />
        </Section>
        <Section title="Aparência" delay={0.04}>
          <AppearanceSection />
        </Section>
        <Section title="Sincronização" delay={0.08}>
          <SyncSection />
        </Section>
        <Section title="Notificações" delay={0.12}>
          <NotificationsSection />
        </Section>
        <Section title="Sobre" delay={0.16}>
          <AboutSection />
        </Section>
      </Page>
    </MotionConfig>
  )
}
