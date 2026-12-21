import "server-only"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"

export const mandatoryFeeReason = "Quota obbligatoria · Giornata "

type FeeScope = { leagueId?: string; userId?: string; matchDayId?: string }

function ledgerScope({ leagueId, userId, matchDayId }: FeeScope) {
  return Prisma.join([
    leagueId ? Prisma.sql`"leagueId" = ${leagueId}` : Prisma.sql`TRUE`,
    userId ? Prisma.sql`"userId" = ${userId}` : Prisma.sql`TRUE`,
    matchDayId ? Prisma.sql`"matchDayId" = ${matchDayId}` : Prisma.sql`TRUE`,
  ], " AND ")
}

// Expose fees as of the deadline even before the next write or settlement.
function dueFees({ leagueId, userId, matchDayId }: FeeScope) {
  return Prisma.sql`
    SELECT day."leagueId", day.id AS "matchDayId", day.number, day.deadline, member."userId", -1 AS amount
    FROM "MatchDay" day
    JOIN "LeagueMember" member ON member."leagueId" = day."leagueId" AND member."activeSince" <= day.deadline
    JOIN "_LeagueMembers" active ON active."A" = day."leagueId" AND active."B" = member."userId"
    WHERE day."mandatoryFee" AND day.status <> 'SCORED' AND day.deadline <= ${new Date()}
      ${leagueId ? Prisma.sql`AND day."leagueId" = ${leagueId}` : Prisma.empty}
      ${userId ? Prisma.sql`AND member."userId" = ${userId}` : Prisma.empty}
      ${matchDayId ? Prisma.sql`AND day.id = ${matchDayId}` : Prisma.empty}
      AND EXISTS (
        SELECT 1 FROM "Match" match WHERE match."matchDayId" = day.id
          AND match."teamA" <> member."teamName" AND match."teamB" <> member."teamName"
      )
      AND NOT EXISTS (
        SELECT 1 FROM "Ledger" fee WHERE fee."matchDayId" = day.id AND fee."leagueId" = day."leagueId"
          AND fee."userId" = member."userId" AND fee.amount < 0 AND fee.kind <> 'ADJUSTMENT'
      )
  `
}

export function effectiveLedger(scope: FeeScope) {
  return Prisma.sql`
    SELECT "userId", "matchDayId", amount FROM "Ledger" WHERE ${ledgerScope(scope)}
    UNION ALL
    SELECT "userId", "matchDayId", amount FROM (${dueFees(scope)}) pending
  `
}

export async function coinBalance(userId: string, leagueId?: string) {
  const [row] = await prisma.$queryRaw<{ amount: number }[]>`
    SELECT COALESCE(SUM(amount), 0)::float8 AS amount FROM (${effectiveLedger({ userId, leagueId })}) movements
  `
  return row.amount
}

// Call under the league lock, before settlement or disconnecting a member.
export async function postMandatoryFees(tx: Prisma.TransactionClient, scope: FeeScope & { leagueId: string }) {
  const fees = await tx.$queryRaw<{ userId: string; matchDayId: string; deadline: Date; number: number }[]>(dueFees(scope))
  for (let start = 0; start < fees.length; start += 1000) {
    await tx.ledger.createMany({ data: fees.slice(start, start + 1000).map(fee => ({
      userId: fee.userId, leagueId: scope.leagueId, matchDayId: fee.matchDayId, amount: -1,
      kind: "ENTRY_FEE", reason: mandatoryFeeReason + fee.number, createdAt: fee.deadline,
    })) })
  }
}
