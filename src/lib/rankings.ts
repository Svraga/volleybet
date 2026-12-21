import "server-only"
import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { effectiveLedger } from "@/lib/mandatory-fees"

export const rankingPageSize = 50

type Leader = { id: string; name: string | null; totalPoints: number }
type Standing = Leader & {
  teamName: string | null
  totalCoins: number
  accuracy: number
  winnerAccuracy: number
}

function leaguePoints(leagueId: string, round?: string) {
  const scored = Prisma.sql`day.status = 'SCORED' ${round ? Prisma.sql`AND day.id = ${round}` : Prisma.empty}`
  // Keep the historical players in the aggregate even when their bets did not score.
  return Prisma.sql`
    SELECT bet."userId",
           SUM(bet."pointsEarned") FILTER (WHERE ${scored}) AS "totalPoints",
           COUNT(*) FILTER (WHERE ${scored}) AS "scoredBets",
           COUNT(*) FILTER (WHERE ${scored} AND bet."pointsEarned" = 3) AS "exactHits",
           COUNT(*) FILTER (WHERE ${scored} AND bet."pointsEarned" > 0) AS "winnerHits"
    FROM "MatchDay" day
    JOIN "Match" match ON match."matchDayId" = day.id
    JOIN "Bet" bet ON bet."matchId" = match.id
    WHERE day."leagueId" = ${leagueId}
    GROUP BY bet."userId"
  `
}

function leaguePlayers(leagueId: string) {
  return Prisma.sql`
    SELECT "B" AS "userId" FROM "_LeagueMembers" WHERE "A" = ${leagueId}
    UNION SELECT "userId" FROM points
    UNION SELECT "userId" FROM coins
  `
}

export function leagueTopThree(leagueId: string) {
  return prisma.$queryRaw<Leader[]>`
    WITH points AS (${leaguePoints(leagueId)}),
    coins AS (SELECT "userId" FROM "Ledger" WHERE "leagueId" = ${leagueId}),
    players AS (${leaguePlayers(leagueId)})
    SELECT player.id, player.name, COALESCE(points."totalPoints", 0)::float8 AS "totalPoints"
    FROM players
    JOIN "User" player ON player.id = players."userId"
    LEFT JOIN points ON points."userId" = player.id
    ORDER BY "totalPoints" DESC, player.id
    LIMIT 3
  `
}

export async function leagueRankings(leagueId: string, round: string | undefined, offset: number, pageSize: number | null = rankingPageSize) {
  const roundFilter = round ? Prisma.sql`FILTER (WHERE "matchDayId" = ${round})` : Prisma.empty
  const limit = pageSize === null ? Prisma.sql`ALL` : Prisma.sql`${pageSize + 1}`
  const rows = await prisma.$queryRaw<(Standing & { ranking: "points" | "coins" })[]>`
    WITH points AS (${leaguePoints(leagueId, round)}),
    coins AS (
      SELECT "userId", SUM(amount) ${roundFilter} AS "totalCoins"
      FROM (${effectiveLedger({ leagueId })}) movements
      GROUP BY "userId"
    ),
    players AS (${leaguePlayers(leagueId)}),
    standings AS (
      SELECT player.id, player.name, membership."teamName",
             COALESCE(points."totalPoints", 0)::float8 AS "totalPoints",
             COALESCE(coins."totalCoins", 0)::float8 AS "totalCoins",
             COALESCE(ROUND(100.0 * points."exactHits" / NULLIF(points."scoredBets", 0)), 0)::int AS accuracy,
             COALESCE(ROUND(100.0 * points."winnerHits" / NULLIF(points."scoredBets", 0)), 0)::int AS "winnerAccuracy"
      FROM players
      JOIN "User" player ON player.id = players."userId"
      LEFT JOIN "LeagueMember" membership ON membership."userId" = player.id AND membership."leagueId" = ${leagueId}
      LEFT JOIN points ON points."userId" = player.id
      LEFT JOIN coins ON coins."userId" = player.id
    )
    SELECT *
    FROM (
      (SELECT standings.*, 'points' AS ranking FROM standings ORDER BY "totalPoints" DESC, id LIMIT ${limit} OFFSET ${offset})
      UNION ALL
      (SELECT standings.*, 'coins' AS ranking FROM standings ORDER BY "totalCoins" DESC, id LIMIT ${limit} OFFSET ${offset})
    ) ranked_page
    ORDER BY ranking, CASE ranking WHEN 'points' THEN "totalPoints" ELSE "totalCoins" END DESC, id
  `
  const points = rows.filter(row => row.ranking === "points")
  const coins = rows.filter(row => row.ranking === "coins")
  if (pageSize === null) return { points, coins, hasMore: false }
  return {
    points: points.slice(0, pageSize),
    coins: coins.slice(0, pageSize),
    hasMore: points.length > pageSize,
  }
}
