const { randomBytes } = require("node:crypto")

const legacyInviteCodePattern = /^VOLLEY-[0-9A-F]{32}$/
// For 16 bytes, the last base64url character carries two bits.
const shortInviteCodePattern = /^[A-Za-z0-9_-]{21}[AQgw]$/

function generateInviteCode() {
  return randomBytes(16).toString("base64url")
}

/** @param {unknown} raw */
function normalizeInviteCode(raw) {
  if (typeof raw !== "string" || raw.length > 64) return null
  const code = raw.trim()
  if (shortInviteCodePattern.test(code)) return code

  const legacyCode = code.toUpperCase()
  return legacyInviteCodePattern.test(legacyCode) ? legacyCode : null
}

module.exports = { generateInviteCode, normalizeInviteCode, legacyInviteCodePattern, shortInviteCodePattern }
