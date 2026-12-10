import { useCallback, useEffect, useRef, useState } from 'react'
import type { Page } from './types'
import { errorMessage } from './store'

/**
 * Generic cursor pagination. `deps` reset the list. `fetchPage` must be stable per deps.
 */
export function usePaged<T>(fetchPage: ((cursor?: string) => Promise<Page<T>>) | null, deps: unknown[]) {
  const [items, setItems] = useState<T[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [done, setDone] = useState(false)
  const cursor = useRef<string | undefined>(undefined)
  const busy = useRef(false)
  const gen = useRef(0)
  const fetchRef = useRef(fetchPage)
  fetchRef.current = fetchPage

  const loadMore = useCallback(async () => {
    const f = fetchRef.current
    if (!f || busy.current || done) return
    busy.current = true
    setLoading(true)
    const g = gen.current
    try {
      const page = await f(cursor.current)
      if (g !== gen.current) return
      cursor.current = page.cursor
      setItems((prev) => [...prev, ...page.items])
      if (!page.cursor || page.items.length === 0) setDone(true)
      setError(undefined)
    } catch (err) {
      if (g === gen.current) setError(errorMessage(err))
    } finally {
      if (g === gen.current) {
        busy.current = false
        setLoading(false)
      }
    }
  }, [done])

  const reload = useCallback(async () => {
    gen.current++
    busy.current = false
    cursor.current = undefined
    setItems([])
    setDone(false)
    setError(undefined)
    // run after state reset
    await Promise.resolve()
    const f = fetchRef.current
    if (!f) return
    busy.current = true
    setLoading(true)
    const g = gen.current
    try {
      const page = await f(undefined)
      if (g !== gen.current) return
      cursor.current = page.cursor
      setItems(page.items)
      if (!page.cursor || page.items.length === 0) setDone(true)
    } catch (err) {
      if (g === gen.current) setError(errorMessage(err))
    } finally {
      if (g === gen.current) {
        busy.current = false
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    void reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { items, setItems, loading, error, done, loadMore, reload }
}

/** Run an async loader when deps change; exposes data / loading / error / reload. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | undefined>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | undefined>()
  const gen = useRef(0)
  const fnRef = useRef(fn)
  fnRef.current = fn

  const run = useCallback(async () => {
    const g = ++gen.current
    setLoading(true)
    setError(undefined)
    try {
      const d = await fnRef.current()
      if (g === gen.current) setData(d)
    } catch (err) {
      if (g === gen.current) setError(errorMessage(err))
    } finally {
      if (g === gen.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void run()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { data, setData, loading, error, reload: run }
}

/** Merge several paged sources (one per network) into one list sorted by a date accessor. */
export function mergeByDate<T>(lists: T[][], date: (t: T) => string): T[] {
  return lists.flat().sort((a, b) => (date(a) < date(b) ? 1 : date(a) > date(b) ? -1 : 0))
}
