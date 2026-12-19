"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"

export default function MatchdayRefresh({ at, poll = false, renderedAt }: { at: number[]; poll?: boolean; renderedAt?: number }) {
  const router = useRouter()
  const boundaries = JSON.stringify(at)
  useEffect(() => {
    const times = (JSON.parse(boundaries) as number[]).sort((a, b) => a - b)
    let checkedAt = renderedAt ?? Date.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    const checkBoundaries = (forceRefresh = false) => {
      const now = Date.now()
      if (forceRefresh || times.some(time => checkedAt < time && time <= now)) router.refresh()
      checkedAt = now
      clearTimeout(timer)
      const next = times.find(time => time > now)
      if (next !== undefined) timer = setTimeout(checkBoundaries, Math.min(next - now + 100, 2147483647))
    }
    checkBoundaries()
    const interval = poll ? setInterval(() => { if (document.visibilityState === "visible") checkBoundaries(true) }, 30000) : undefined
    const onFocus = () => checkBoundaries(poll || (renderedAt === undefined && times.some(time => time <= Date.now())))
    window.addEventListener("focus", onFocus)
    return () => { clearTimeout(timer); clearInterval(interval); window.removeEventListener("focus", onFocus) }
  }, [boundaries, poll, renderedAt, router])
  return null
}
