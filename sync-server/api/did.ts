import type { VercelRequest, VercelResponse } from '@vercel/node'
import { CORS_HEADERS, didDocument } from '../lib/core.js'
import { hostOf } from '../lib/vercel.js'

// Served at /.well-known/did.json through the rewrite in vercel.json.
export default function handler(req: VercelRequest, res: VercelResponse) {
  for (const [k, v] of Object.entries(CORS_HEADERS)) res.setHeader(k, v)
  res.setHeader('Cache-Control', 'public, max-age=300')
  res.status(200).json(didDocument(hostOf(req)))
}
