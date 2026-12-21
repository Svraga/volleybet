"use server"

import { prisma } from "@/lib/prisma"
import { redirect } from "next/navigation"
import { revalidatePath } from "next/cache"
import { FormError } from "@/lib/forms"
import { recordAudit } from "@/lib/audit"
import { generateInviteCode, normalizeInviteCode } from "@/lib/invite-codes.cjs"
import { consumeRateLimit, formText, MAX_TEAMS, requireId, requireUserId, withLeagueTransaction } from "@/lib/security"
import { postMandatoryFees } from "@/lib/mandatory-fees"

export async function createLeague(formData: FormData) {
  const userId = await requireUserId()
  await consumeRateLimit(userId, "create-league", 5, 3600000)
  const name = formText(formData, "name", 15)
  const homeTeam = formText(formData, "homeTeam", 20)
  const coinName = formText(formData, "coinName", 15, false) || "Coin"
  const entries = formData.getAll("teams[]")
  if (entries.length < 4 || entries.length > MAX_TEAMS) throw new Error("Numero di squadre non valido")
  if (entries.some(t => typeof t !== "string" || !t.trim() || t.length > 20)) throw new Error("Squadra non valida")
  const teams = entries.map(t => (t as string).trim())
  if (new Set(teams).size !== teams.length || !teams.includes(homeTeam)) throw new Error("Squadre duplicate o squadra di appartenenza non valida")
  const league = await prisma.$transaction(async tx => {
    // Serialize creation per user, so the ownership quota cannot be raced.
    await tx.user.update({ where: { id: userId }, data: { updatedAt: new Date() } })
    if (await tx.league.count({ where: { adminId: userId, archivedAt: null } }) >= 20) throw new Error("Hai raggiunto il limite di campionati")
    return tx.league.create({ data: {
      name, homeTeam, coinName, hasOddTeams: teams.length % 2 !== 0,
      inviteCode: generateInviteCode(),
      adminId: userId,
      users: { connect: { id: userId } }, members: { create: { userId, teamName: homeTeam } },
      teams: { create: teams.map(name => ({ name })) },
    } })
  })
  revalidatePath("/")
  redirect(`/league/${league.id}`)
}

export async function getLeaguePreview(inviteCodeRaw: string) {
  const userId = await requireUserId()
  await consumeRateLimit(userId, "invites", 10, 600000)
  const code = normalizeInviteCode(inviteCodeRaw)
  if (!code) return { error: "Codice invito non valido." }
  const league = await prisma.league.findUnique({
    where: { inviteCode: code }, select: { id: true, name: true, closedAt: true, registrationsClosed: true, teams: { select: { name: true }, orderBy: { name: "asc" } } },
  })
  if (!league) return { error: "Campionato non trovato o codice errato." }
  if (league.closedAt || league.registrationsClosed) return { error: "Le iscrizioni a questo campionato sono chiuse." }
  return { id: league.id, name: league.name, teams: league.teams.map(t => t.name) }
}

export async function joinLeague(_prevState: unknown, formData: FormData): Promise<{ error: string | null }> {
  const userId = await requireUserId()
  await consumeRateLimit(userId, "invites", 10, 600000)
  const code = normalizeInviteCode(formData.get("inviteCode"))
  let teamName: string
  try {
    if (!code) throw new FormError("Codice invito non valido")
    teamName = formText(formData, "teamName", 20)
  } catch { return { error: "Codice invito o squadra non validi." } }
  const preview = await prisma.league.findUnique({ where: { inviteCode: code }, select: { id: true } })
  if (!preview) return { error: "Campionato non trovato o codice errato." }
  try {
  await withLeagueTransaction(preview.id, userId, "join", async (tx, league) => {
    if (league.inviteCode !== code) throw new FormError("Codice invito non più valido")
    if (league.closedAt || league.registrationsClosed) throw new FormError("Le iscrizioni a questo campionato sono chiuse.")
    const team = await tx.team.findFirst({ where: { leagueId: league.id, name: teamName } })
    if (!team) throw new FormError("La squadra non appartiene al campionato")
    const existing = await tx.leagueMember.findUnique({ where: { userId_leagueId: { userId, leagueId: league.id } } })
    if (existing && existing.teamName !== teamName) throw new FormError("La squadra di appartenenza non può essere cambiata")
    if (!existing) {
      const historical = await tx.ledger.count({ where: { userId, leagueId: league.id } })
      const historicalBets = await tx.bet.count({ where: { userId, match: { matchDay: { leagueId: league.id } } } })
      if (historical || historicalBets) throw new FormError("Iscrizione storica senza squadra: contatta l'amministratore")
      await tx.leagueMember.create({ data: { userId, leagueId: league.id, teamName, activeSince: new Date() } })
    } else if (!await tx.user.findFirst({ where: { id: userId, leagues: { some: { id: league.id } } }, select: { id: true } })) {
      await tx.leagueMember.update({ where: { id: existing.id }, data: { activeSince: new Date() } })
    }
    await tx.league.update({ where: { id: league.id }, data: { users: { connect: { id: userId } } } })
  })
  } catch (error) {
    if (error instanceof FormError) return { error: error.message }
    throw error
  }
  revalidatePath("/")
  revalidatePath(`/league/${preview.id}`)
  redirect(`/league/${preview.id}`)
}

export async function leaveLeague(leagueId: string) {
  const userId = await requireUserId()
  await withLeagueTransaction(leagueId, userId, "member", async (tx, league) => {
    if (league.adminId === userId) throw new Error("L'amministratore non può abbandonare il proprio campionato")
    const now = new Date()
    if (league.mandatoryFee || await tx.matchDay.count({ where: {
      leagueId, mandatoryFee: true, status: "OPEN", deadline: { gt: now }, OR: [{ opensAt: null }, { opensAt: { lte: now } }],
    } })) throw new FormError("Puoi lasciare il campionato quando la quota obbligatoria è disattivata e sono scadute le giornate a quota obbligatoria già aperte.")
    await postMandatoryFees(tx, { leagueId, userId })
    // Preserve the fixed team, including after leaving and rejoining.
    await tx.user.update({ where: { id: userId }, data: { leagues: { disconnect: { id: leagueId } } } })
  })
  revalidatePath("/")
  redirect("/")
}

export async function deleteLeague(leagueId: string) {
  const userId = await requireUserId()
  await withLeagueTransaction(leagueId, userId, "admin", async tx => {
    await tx.bet.deleteMany({ where: { match: { matchDay: { leagueId } } } })
    await tx.ledger.deleteMany({ where: { leagueId } }) // remove FK references before matchdays
    await tx.match.deleteMany({ where: { matchDay: { leagueId } } })
    await tx.matchDay.deleteMany({ where: { leagueId } })
    await tx.team.deleteMany({ where: { leagueId } })
    await tx.notification.deleteMany({ where: { leagueId } })
    await tx.auditLog.deleteMany({ where: { leagueId } })
    await tx.leagueMember.deleteMany({ where: { leagueId } })
    await tx.league.delete({ where: { id: leagueId } })
  })
  revalidatePath("/")
  redirect("/")
}

export async function updateCoinName(leagueId: string, formData: FormData) {
  const userId = await requireUserId()
  const coinName = formText(formData, "coinName", 15)
  await withLeagueTransaction(leagueId, userId, "admin", async (tx, league) => {
    await tx.league.update({ where: { id: leagueId }, data: { coinName } })
    await recordAudit(tx, { leagueId, userId, action: "Modificata Valuta", details: `Valuta: ${league.coinName} → ${coinName}.`, payload: { before: league.coinName, after: coinName } })
  })
  revalidatePath("/profile")
  revalidatePath(`/league/${leagueId}`)
}

export async function updateLeagueName(leagueId: string, formData: FormData) {
  const userId = await requireUserId()
  const name = formText(formData, "leagueName", 15)
  await withLeagueTransaction(leagueId, userId, "admin", async (tx, league) => {
    await tx.league.update({ where: { id: leagueId }, data: { name } })
    await recordAudit(tx, { leagueId, userId, action: "Modificato Campionato", details: `Nome: ${league.name} → ${name}.`, payload: { before: league.name, after: name } })
  })
  revalidatePath("/profile")
  revalidatePath(`/league/${leagueId}`)
}

export async function rotateInviteCode(leagueId: string) {
  const userId = await requireUserId()
  requireId(leagueId)
  await withLeagueTransaction(leagueId, userId, "admin", async tx => {
    await tx.league.update({ where: { id: leagueId }, data: { inviteCode: generateInviteCode() } })
    await recordAudit(tx, { data: { leagueId, userId, action: "Invito rigenerato", details: "Il precedente codice invito non è più valido." } })
  })
  revalidatePath(`/league/${leagueId}`)
}
