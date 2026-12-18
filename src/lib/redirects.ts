import { normalizeInviteCode } from "@/lib/invite-codes.cjs"

// Only internal league invites are accepted as login return destinations.
export function safeCallbackPath(value: unknown, baseUrl?: string) {
  if (typeof value !== "string" || value.length > 512) return "/"
  if (baseUrl && /^https?:\/\//.test(value)) {
    try {
      const target = new URL(value)
      if (target.origin !== new URL(baseUrl).origin) return "/"
      value = target.pathname + target.search
    } catch { return "/" }
  }
  if (typeof value !== "string") return "/"
  if (value === "/" || value === "/profile" || value === "/league/join") return value
  const invite = /^\/league\/join\?code=([A-Za-z0-9_-]+)$/.exec(value)
  const code = normalizeInviteCode(invite?.[1])
  if (code) return `/league/join?code=${code}`
  return "/"
}
