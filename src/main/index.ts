import { app, BrowserWindow, ipcMain, nativeTheme, safeStorage, shell, session } from 'electron'
import { autoUpdater } from 'electron-updater'
import { join } from 'node:path'
import { promises as fs } from 'node:fs'

const isDev = !app.isPackaged && !!process.env['ELECTRON_RENDERER_URL']
const screenshotPath = process.env['MARE_SCREENSHOT']

// Scripted screenshots run in a throwaway profile so they never touch a real user's data.
if (screenshotPath) app.setPath('userData', join(app.getPath('temp'), 'mare-screenshot-profile'))

let mainWindow: BrowserWindow | null = null

const TITLEBAR_HEIGHT = 44

function overlayFor(dark: boolean) {
  return {
    color: '#00000000',
    symbolColor: dark ? '#e8e8ee' : '#1c1c22',
    height: TITLEBAR_HEIGHT
  }
}

function createWindow(): void {
  const dark = nativeTheme.shouldUseDarkColors
  const [w, h] = (process.env['MARE_WINDOW'] ?? '1180x860').split('x').map(Number)
  mainWindow = new BrowserWindow({
    width: w || 1180,
    height: h || 860,
    minWidth: 420,
    minHeight: 560,
    show: false,
    title: 'Maré',
    icon: join(__dirname, '../../resources/icon.png'),
    backgroundColor: '#00000000',
    backgroundMaterial: 'mica',
    titleBarStyle: 'hidden',
    titleBarOverlay: overlayFor(dark),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      spellcheck: true,
      offscreen: !!screenshotPath
    }
  })

  mainWindow.on('ready-to-show', () => {
    if (!screenshotPath) mainWindow?.show()
  })

  // Links open in the user's browser, never inside the app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (e, url) => {
    const current = mainWindow?.webContents.getURL() ?? ''
    if (url !== current && !url.startsWith(process.env['ELECTRON_RENDERER_URL'] ?? '\u0000')) {
      e.preventDefault()
      if (/^https?:\/\//.test(url)) shell.openExternal(url)
    }
  })

  // MARE_QUERY lets scripted screenshots pick a tab/theme/guest mode (dev tooling only).
  const query = process.env['MARE_QUERY'] ?? ''
  if (isDev) mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL']! + (query ? `?${query}` : ''))
  else mainWindow.loadFile(join(__dirname, '../renderer/index.html'), { search: query })

  if (screenshotPath) {
    const delay = Number(process.env['MARE_SCREENSHOT_DELAY'] ?? 6000)
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const img = await mainWindow!.webContents.capturePage()
        await fs.writeFile(screenshotPath, img.toPNG())
        app.quit()
      }, delay)
    })
  }
}

/* ---------- Encrypted key/value store (tokens, sessions) ---------- */

const storeFile = () => join(app.getPath('userData'), 'secure-store.json')
let storeCache: Record<string, string> | null = null

async function readStore(): Promise<Record<string, string>> {
  if (storeCache) return storeCache
  try {
    storeCache = JSON.parse(await fs.readFile(storeFile(), 'utf8'))
  } catch {
    storeCache = {}
  }
  return storeCache!
}

// Writes are serialized and atomic (temp file + rename): token refreshes and logins can race,
// and a torn JSON file would log the user out of everything.
let writeQueue: Promise<void> = Promise.resolve()
function writeStore(): Promise<void> {
  const run = async () => {
    await fs.mkdir(app.getPath('userData'), { recursive: true })
    const tmp = storeFile() + '.tmp'
    await fs.writeFile(tmp, JSON.stringify(storeCache ?? {}), 'utf8')
    await fs.rename(tmp, storeFile())
  }
  writeQueue = writeQueue.then(run, run)
  return writeQueue
}

function encrypt(value: string): string {
  if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(value).toString('base64')
  return 'raw:' + Buffer.from(value, 'utf8').toString('base64')
}

function decrypt(stored: string): string | null {
  try {
    if (stored.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'))
    if (stored.startsWith('raw:')) return Buffer.from(stored.slice(4), 'base64').toString('utf8')
  } catch {
    return null
  }
  return null
}

ipcMain.handle('secure:get', async (_e, key: string) => {
  const s = await readStore()
  return s[key] ? decrypt(s[key]) : null
})
ipcMain.handle('secure:set', async (_e, key: string, value: string | null) => {
  const s = await readStore()
  if (value === null) delete s[key]
  else s[key] = encrypt(value)
  await writeStore()
})

/* ---------- Window chrome ---------- */

ipcMain.handle('chrome:theme', (_e, mode: 'system' | 'light' | 'dark') => {
  // Drives the Mica tint and the caption buttons; the renderer applies its own CSS theme.
  nativeTheme.themeSource = mode
  mainWindow?.setTitleBarOverlay(overlayFor(nativeTheme.shouldUseDarkColors))
  return nativeTheme.shouldUseDarkColors
})
ipcMain.handle('shell:open', (_e, url: string) => {
  if (/^(https?|mailto):/.test(url)) shell.openExternal(url)
})

/* ---------- Mastodon OAuth: authorize inside a child window ---------- */

ipcMain.handle('oauth:mastodon', async (_e, authorizeUrl: string, redirectUri: string) => {
  return new Promise<string | null>((resolve) => {
    const win = new BrowserWindow({
      width: 520,
      height: 760,
      parent: mainWindow ?? undefined,
      modal: true,
      title: 'Entrar no Mastodon',
      autoHideMenuBar: true,
      // Fresh in-memory session per login, so a second login doesn't silently reuse the first account.
      webPreferences: { sandbox: true, partition: `oauth-mastodon-${Date.now()}` }
    })
    let done = false
    const finish = (code: string | null) => {
      if (done) return
      done = true
      resolve(code)
      if (!win.isDestroyed()) win.close()
    }
    const check = (e: Electron.Event, url: string) => {
      if (url.startsWith(redirectUri)) {
        e.preventDefault()
        const code = new URL(url).searchParams.get('code')
        finish(code)
      }
    }
    win.webContents.on('will-redirect', check)
    win.webContents.on('will-navigate', check)
    win.webContents.setWindowOpenHandler(({ url }) => {
      shell.openExternal(url)
      return { action: 'deny' }
    })
    win.on('closed', () => finish(null))
    win.webContents.on('did-fail-load', (_ev, code, desc, url, isMainFrame) => {
      // Aborted loads (-3) are our own redirect interception.
      if (!isMainFrame || code === -3 || url.startsWith(redirectUri)) return
      void win.webContents.loadURL(
        'data:text/html;charset=utf-8,' +
          encodeURIComponent(
            `<body style="font-family:Segoe UI,sans-serif;padding:40px;color:#333"><h2>Não foi possível abrir a instância</h2><p>${desc}</p><p>Feche esta janela e confira o endereço.</p></body>`
          )
      )
    })
    win.loadURL(authorizeUrl)
  })
})

/* ---------- Link preview (Open Graph) for Bluesky link cards ---------- */

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
}

function metaContent(html: string, names: string[]): string | undefined {
  for (const name of names) {
    const re = new RegExp(
      `<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["'][^>]*>|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["'][^>]*>`,
      'i'
    )
    const m = html.match(re)
    const v = m?.[1] ?? m?.[2]
    if (v) return decodeEntities(v.trim())
  }
  return undefined
}

ipcMain.handle('link:preview', async (_e, url: string) => {
  try {
    if (!/^https?:\/\//.test(url)) return null
    // One deadline for headers *and* body, and never buffer more than ~400 KB.
    const res = await fetch(url, {
      signal: AbortSignal.timeout(8000),
      redirect: 'follow',
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; MareBot/0.1; +link-preview)', accept: 'text/html' }
    })
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('html') || !res.body) return null
    const html = await readCapped(res.body, 400_000)
    const title =
      metaContent(html, ['og:title', 'twitter:title']) ?? decodeEntities(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? '')
    const description = metaContent(html, ['og:description', 'twitter:description', 'description']) ?? ''
    let image = metaContent(html, ['og:image', 'og:image:url', 'twitter:image'])
    if (image) image = new URL(image, res.url).toString()
    return { url: res.url || url, title: title || url, description, image }
  } catch {
    return null
  }
})

/* Fetch bytes for a remote image (thumbnails for link cards) without CORS limits. */
ipcMain.handle('net:bytes', async (_e, url: string) => {
  try {
    if (!/^https?:\/\//.test(url)) return null
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return null
    if (Number(res.headers.get('content-length') ?? 0) > 8_000_000) return null
    const type = res.headers.get('content-type') ?? 'application/octet-stream'
    const buf = new Uint8Array(await res.arrayBuffer())
    if (buf.byteLength > 8_000_000) return null
    return { type, data: buf }
  } catch {
    return null
  }
})

async function readCapped(body: ReadableStream<Uint8Array>, max: number): Promise<string> {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (size < max) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.byteLength
  }
  void reader.cancel().catch(() => {})
  return Buffer.concat(chunks).toString('utf8').slice(0, max)
}

/*
 * Bluesky video service (video.bsky.app). Called from the main process because the renderer is
 * served from file:// and the service isn't meant for arbitrary browser origins. Restricted to
 * that host.
 */
ipcMain.handle(
  'bsky:video',
  async (_e, req: { path: string; method: 'GET' | 'POST'; token?: string; contentType?: string; body?: Uint8Array }) => {
    const url = new URL(req.path, 'https://video.bsky.app')
    if (url.host !== 'video.bsky.app') throw new Error('host not allowed')
    const res = await fetch(url, {
      method: req.method,
      headers: {
        ...(req.token ? { authorization: `Bearer ${req.token}` } : {}),
        ...(req.contentType ? { 'content-type': req.contentType } : {})
      },
      body: req.body ? Buffer.from(req.body) : undefined,
      signal: AbortSignal.timeout(req.body ? 600_000 : 20_000)
    })
    const text = await res.text()
    let json: unknown = null
    try {
      json = JSON.parse(text)
    } catch {
      json = { message: text.slice(0, 300) }
    }
    return { status: res.status, json }
  }
)

/* ---------- Auto-update from GitHub Releases ---------- */

type UpdateState =
  | { state: 'idle' | 'checking' | 'none' }
  | { state: 'available'; version: string; notes?: string }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string }
  | { state: 'unsupported'; reason: string }

const RELEASES_URL = 'https://github.com/FabioSilverio/mare/releases/latest'
// The portable .exe can't replace itself; only the installed (NSIS) build auto-updates.
const isPortable = !!process.env['PORTABLE_EXECUTABLE_DIR']
let updateState: UpdateState = !app.isPackaged
  ? { state: 'unsupported', reason: 'dev' }
  : isPortable
    ? { state: 'unsupported', reason: 'portable' }
    : { state: 'idle' }
let lastVersion = ''

function setUpdate(s: UpdateState) {
  updateState = s
  mainWindow?.webContents.send('update:status', s)
}

function setupUpdater() {
  if (updateState.state === 'unsupported') return
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('checking-for-update', () => setUpdate({ state: 'checking' }))
  autoUpdater.on('update-not-available', () => setUpdate({ state: 'none' }))
  autoUpdater.on('update-available', (info) => {
    lastVersion = info.version
    const notes = typeof info.releaseNotes === 'string' ? info.releaseNotes.replace(/<[^>]+>/g, '').slice(0, 600) : undefined
    setUpdate({ state: 'available', version: info.version, notes })
  })
  autoUpdater.on('download-progress', (p) =>
    setUpdate({ state: 'downloading', version: lastVersion, percent: Math.round(p.percent) })
  )
  autoUpdater.on('update-downloaded', (info) => setUpdate({ state: 'ready', version: info.version }))
  autoUpdater.on('error', (err) => setUpdate({ state: 'error', message: err?.message ?? String(err) }))
  const check = () => void autoUpdater.checkForUpdates().catch(() => {})
  setTimeout(check, 8000)
  setInterval(check, 6 * 60 * 60 * 1000)
}

ipcMain.handle('update:get', () => ({ ...updateState, current: app.getVersion() }))
ipcMain.handle('update:check', async () => {
  if (updateState.state === 'unsupported') {
    if (updateState.reason === 'portable') void shell.openExternal(RELEASES_URL)
    return
  }
  await autoUpdater.checkForUpdates().catch((err) => setUpdate({ state: 'error', message: String(err?.message ?? err) }))
})
ipcMain.handle('update:download', async () => {
  await autoUpdater.downloadUpdate().catch((err) => setUpdate({ state: 'error', message: String(err?.message ?? err) }))
})
ipcMain.handle('update:install', () => {
  // Silent install, then relaunch the app.
  setImmediate(() => autoUpdater.quitAndInstall(true, true))
})

app.whenReady().then(() => {
  app.setAppUserModelId('app.mare.desktop')
  setupUpdater()
  // Bluesky video CDN and avatar CDNs don't need cookies; keep the default session clean.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === 'notifications' || permission === 'clipboard-sanitized-write')
  })
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
