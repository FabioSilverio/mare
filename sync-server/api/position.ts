import type { VercelRequest, VercelResponse } from '@vercel/node'
import { positionHandler } from '../lib/vercel.js'

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    await positionHandler(req, res)
  } catch (e) {
    console.error('[mare-sync] unhandled error', e)
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.status(500).json({ error: 'InternalServerError', message: 'Unexpected server error' })
  }
}
