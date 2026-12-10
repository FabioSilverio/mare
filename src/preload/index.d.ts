export interface LinkPreview {
  url: string
  title: string
  description: string
  image?: string
}

export type UpdateStatus =
  | { state: 'idle' | 'checking' | 'none' }
  | { state: 'available'; version: string; notes?: string }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string }
  | { state: 'unsupported'; reason: string }

export interface MareApi {
  update: {
    get(): Promise<UpdateStatus & { current: string }>
    check(): Promise<void>
    download(): Promise<void>
    install(): Promise<void>
    onStatus(cb: (s: UpdateStatus) => void): () => void
  }
  secureGet(key: string): Promise<string | null>
  secureSet(key: string, value: string | null): Promise<void>
  setChromeTheme(mode: 'system' | 'light' | 'dark'): Promise<boolean>
  openExternal(url: string): Promise<void>
  mastodonOAuth(authorizeUrl: string, redirectUri: string): Promise<string | null>
  linkPreview(url: string): Promise<LinkPreview | null>
  bskyVideo(req: {
    path: string
    method: 'GET' | 'POST'
    token?: string
    contentType?: string
    body?: Uint8Array
  }): Promise<{ status: number; json: any }>
  fetchBytes(url: string): Promise<{ type: string; data: Uint8Array } | null>
  platform: string
  mica: boolean
}

declare global {
  interface Window {
    mare: MareApi
  }
}
