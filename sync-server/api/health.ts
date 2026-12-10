import type { VercelRequest, VercelResponse } from '@vercel/node'
import { CORS_HEADERS, didWebFromHost } from '../lib/core.js'
import { hostOf } from '../lib/vercel.js'

export default function handler(req: VercelRequest, res: VercelResponse) {
  for (const [k, v] of Object.entries(CORS_HEADERS)) res.setHeader(k, v)
  if (req.method === 'OPTIONS') return res.status(204).end()
  res.setHeader('Cache-Control', 'no-store')
  res.status(200).json({ ok: true, did: didWebFromHost(hostOf(req)) })
}
