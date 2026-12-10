import { verifyJwt } from '@atproto/xrpc-server'
import { IdResolver, MemoryCache } from '@atproto/identity'
import type { Verifier } from './core.js'

// Module scope so warm function instances reuse the DID cache.
let idResolver: IdResolver | undefined
function getIdResolver(): IdResolver {
  idResolver ??= new IdResolver({ didCache: new MemoryCache(60_000, 600_000) })
  return idResolver
}

export type GetSigningKey = (iss: string, forceRefresh: boolean) => Promise<string>

/** Builds a verifier around verifyJwt. `getSigningKey` is injectable for tests. */
export function createVerifier(getSigningKey?: GetSigningKey): Verifier {
  const resolveKey: GetSigningKey =
    getSigningKey ?? ((iss, force) => getIdResolver().did.resolveAtprotoKey(iss, force))
  return async (jwt, serviceDid, lxm) => {
    const payload = await verifyJwt(jwt, serviceDid, lxm, async (iss, forceRefresh) => {
      // Only plain DIDs (no `#fragment`) may be issuers.
      if (iss.includes('#')) throw new Error('iss must be a plain DID')
      return resolveKey(iss, forceRefresh)
    })
    if (payload.iss.includes('#')) throw new Error('iss must be a plain DID')
    return payload.iss
  }
}
