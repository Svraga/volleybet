"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"

export default function MatchdayRefresh({ at, renderedAt, revision }: {
  at: number[]
  renderedAt?: number
  revision?: { url: string; version: number; poll: boolean }
}) {
  const router = useRouter()
  const boundaries = JSON.stringify(at)
  const { url, version, poll } = revision ?? {}
  useEffect(() => {
    const times = (JSON.parse(boundaries) as number[]).sort((a, b) => a - b)
    let checkedAt = renderedAt ?? Date.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    const request = url ? new AbortController() : undefined
    let checking = false
    let refreshRequested = false
    const refreshIfChanged = async () => {
      if (!url || checking || refreshRequested) return
      checking = true
      try {
        const response = await fetch(url, { signal: request?.signal, cache: "no-store" })
        const expired = response.status === 401 || response.status === 404
        const changed = response.ok && (await response.json()).version !== version
        if (!request?.signal.aborted && (expired || changed)) {
          refreshRequested = true
          router.refresh()
        }
      } catch {
        // The next check can retry after a transient network failure.
      } finally {
        checking = false
      }
    }
    const checkBoundaries = (forceRefresh = false) => {
      const now = Date.now()
      const crossed = forceRefresh || times.some(time => checkedAt < time && time <= now)
      if (crossed) router.refresh()
      checkedAt = now
      clearTimeout(timer)
      const next = times.find(time => time > now)
      if (next !== undefined) timer = setTimeout(checkBoundaries, Math.min(next - now + 100, 2147483647))
      return crossed
    }
    checkBoundaries()
    const interval = poll ? setInterval(() => {
      if (document.visibilityState === "visible") void refreshIfChanged()
    }, 30000) : undefined
    const onFocus = () => {
      const crossed = checkBoundaries(renderedAt === undefined && times.some(time => time <= Date.now()))
      if (!crossed) void refreshIfChanged()
    }
    window.addEventListener("focus", onFocus)
    return () => {
      clearTimeout(timer)
      clearInterval(interval)
      request?.abort()
      window.removeEventListener("focus", onFocus)
    }
  }, [boundaries, poll, renderedAt, router, url, version])
  return null
}
