import { Redis } from '@upstash/redis'
import type { ReadPosition, Storage } from './core.js'

const key = (did: string) => `mare:pos:${did}`

export function createRedisStorage(redis: Redis): Storage {
  return {
    async get(did) {
      return (await redis.get<ReadPosition>(key(did))) ?? null
    },
    async set(did, position) {
      await redis.set(key(did), position)
    },
    async del(did) {
      await redis.del(key(did))
    }
  }
}

export function createMemoryStorage(): Storage {
  const map = new Map<string, ReadPosition>()
  return {
    async get(did) {
      return map.get(did) ?? null
    },
    async set(did, position) {
      map.set(did, position)
    },
    async del(did) {
      map.delete(did)
    }
  }
}

function hasRedisEnv(): boolean {
  const e = process.env
  return !!((e.KV_REST_API_URL && e.KV_REST_API_TOKEN) || (e.UPSTASH_REDIS_REST_URL && e.UPSTASH_REDIS_REST_TOKEN))
}

let shared: Storage | undefined

/** Redis (Upstash) when configured, otherwise a process-local in-memory fallback (dev/tests only). */
export function getStorage(): Storage {
  if (shared) return shared
  if (hasRedisEnv()) {
    // Redis.fromEnv() reads UPSTASH_REDIS_REST_* and falls back to KV_REST_API_*.
    shared = createRedisStorage(Redis.fromEnv())
  } else {
    console.warn('[mare-sync] No Redis env configured (KV_REST_API_URL/TOKEN or UPSTASH_REDIS_REST_URL/TOKEN): using IN-MEMORY storage. Data is lost on restart and not shared between instances.')
    shared = createMemoryStorage()
  }
  return shared
}
