"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { recordAudit } from "@/lib/audit"
import { FormError } from "@/lib/forms"
import { requireUserId, withLeagueTransaction } from "@/lib/security"

function refreshSeason(leagueId: string) {
  revalidatePath("/")
  revalidatePath("/profile")
  revalidatePath(`/league/${leagueId}`, "layout")
}

export async function setMandatoryFee(leagueId: string, enabled: boolean) {
  const userId = await requireUserId()
  await withLeagueTransaction(leagueId, userId, "admin", async (tx, league) => {
    if (league.mandatoryFee === enabled) return
    await tx.league.update({ where: { id: leagueId }, data: { mandatoryFee: enabled } })
    await tx.matchDay.updateMany({
      where: { leagueId, status: "OPEN", opensAt: { gt: new Date() } },
      data: { mandatoryFee: enabled },
    })
    await recordAudit(tx, {
      leagueId, userId, action: enabled ? "Quota obbligatoria attivata" : "Quota obbligatoria disattivata",
      details: "Modifica applicata alle giornate ancora da aprire e alle nuove giornate.",
    })
  })
  refreshSeason(leagueId)
}

export async function setRegistrationsClosed(leagueId: string, closed: boolean) {
  const userId = await requireUserId()
  await withLeagueTransaction(leagueId, userId, "admin", async (tx, league) => {
    if (league.registrationsClosed === closed) return
    await tx.league.update({ where: { id: leagueId }, data: { registrationsClosed: closed } })
    await recordAudit(tx, { leagueId, userId, action: closed ? "Iscrizioni chiuse" : "Iscrizioni riaperte" })
  })
  refreshSeason(leagueId)
}

export async function closeSeason(leagueId: string): Promise<{ error: string | null }> {
  const userId = await requireUserId()
  try {
    await withLeagueTransaction(leagueId, userId, "admin", async tx => {
      const unfinished = await tx.matchDay.count({ where: { leagueId, status: { not: "SCORED" } } })
      if (unfinished) throw new FormError("Completa tutte le giornate o elimina quelle vuote prima di chiudere il campionato.")
      if (!await tx.matchDay.count({ where: { leagueId } })) throw new FormError("Calcola almeno una giornata prima di chiudere il campionato.")
      await tx.league.update({ where: { id: leagueId }, data: { closedAt: new Date(), registrationsClosed: true } })
      await recordAudit(tx, { leagueId, userId, action: "Campionato concluso" })
    })
  } catch (error) {
    if (error instanceof FormError) return { error: error.message }
    throw error
  }
  refreshSeason(leagueId)
  redirect(`/league/${leagueId}/finale`)
}

export async function archiveSeason(leagueId: string) {
  const userId = await requireUserId()
  await withLeagueTransaction(leagueId, userId, "archive", async (tx, league) => {
    if (!league.closedAt) throw new Error("Concludi il campionato prima di archiviarlo")
    if (league.archivedAt) return
    await tx.league.update({ where: { id: leagueId }, data: { archivedAt: new Date() } })
    await recordAudit(tx, { leagueId, userId, action: "Campionato archiviato" })
  })
  refreshSeason(leagueId)
}
