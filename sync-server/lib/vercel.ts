import type { VercelRequest, VercelResponse } from '@vercel/node'
import { createVerifier } from './auth.js'
import { handle, didWebFromHost, type ResponseLike } from './core.js'
import { getStorage } from './storage.js'

const verify = createVerifier()

export function hostOf(req: VercelRequest): string {
  const h = process.env.SERVICE_HOST || req.headers.host
  return (Array.isArray(h) ? h[0] : h) ?? 'localhost'
}

export function send(res: VercelResponse, r: ResponseLike): void {
  for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v)
  if (r.body === undefined) res.status(r.status).end()
  else res.status(r.status).json(r.body)
}

export async function positionHandler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const r = await handle(
    { method: req.method ?? 'GET', headers: req.headers, body: req.body },
    { storage: getStorage(), verify, serviceDid: didWebFromHost(hostOf(req)) }
  )
  send(res, r)
}
