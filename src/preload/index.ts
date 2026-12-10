import { contextBridge, ipcRenderer } from 'electron'

const api = {
  secureGet: (key: string): Promise<string | null> => ipcRenderer.invoke('secure:get', key),
  secureSet: (key: string, value: string | null): Promise<void> => ipcRenderer.invoke('secure:set', key, value),
  setChromeTheme: (mode: 'system' | 'light' | 'dark'): Promise<boolean> => ipcRenderer.invoke('chrome:theme', mode),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:open', url),
  mastodonOAuth: (authorizeUrl: string, redirectUri: string): Promise<string | null> =>
    ipcRenderer.invoke('oauth:mastodon', authorizeUrl, redirectUri),
  linkPreview: (url: string): Promise<{ url: string; title: string; description: string; image?: string } | null> =>
    ipcRenderer.invoke('link:preview', url),
  bskyVideo: (req: { path: string; method: 'GET' | 'POST'; token?: string; contentType?: string; body?: Uint8Array }): Promise<{ status: number; json: any }> =>
    ipcRenderer.invoke('bsky:video', req),
  fetchBytes: (url: string): Promise<{ type: string; data: Uint8Array } | null> => ipcRenderer.invoke('net:bytes', url),
  update: {
    get: () => ipcRenderer.invoke('update:get'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    onStatus: (cb: (s: unknown) => void) => {
      const h = (_e: unknown, s: unknown) => cb(s)
      ipcRenderer.on('update:status', h)
      return () => ipcRenderer.removeListener('update:status', h)
    }
  },
  platform: process.platform,
  /** Mica needs Windows 11 (build 22000+). */
  mica: process.platform === 'win32' && Number(process.getSystemVersion().split('.')[2] ?? 0) >= 22000
}

contextBridge.exposeInMainWorld('mare', api)


