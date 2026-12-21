import { pageNumber } from "@/lib/pagination"
import { getLeagueForMember, getRenderSession } from "@/lib/league-render"
import { prisma } from "@/lib/prisma"
import { redirect } from "next/navigation"
import { Card, CardContent, CardTitle } from "@/components/ui/Card"
import { createMatchDayFromForm } from "@/actions/matchday"
import { hasPublishedResults, isDayClosed, isDayScheduled } from "@/lib/matchday"
import MatchdayDateForm from "@/components/MatchdayDateForm"
import MatchdayRefresh from "@/components/MatchdayRefresh"
import AdminMatchdayPanel from "@/components/AdminMatchdayPanel"
import DeleteMatchDayButton from "@/components/DeleteMatchDayButton"
import ChangeDeadlineButton from "@/components/ChangeDeadlineButton"
import AdminHeader from "@/components/AdminHeader"
import Link from "next/link"
import AdminPageTour from "@/components/AdminPageTour"

export default async function AdminPanelPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string; day?: string }> }) {
  const { id } = await params;
  const { page: rawPage, day: selectedDayId } = await searchParams
  const page = pageNumber(rawPage)
  const session = await getRenderSession()
  if (!session?.user?.id) redirect("/")

  const league = await getLeagueForMember(id, session.user.id)

  if (!league || league.adminId !== session.user.id) {
    redirect(`/league/${id}`)
  }
  if (league.closedAt) redirect(`/league/${id}/finale`)

  const renderedAt = new Date().getTime()
  const [days, latest] = await Promise.all([
    prisma.matchDay.findMany({
      where: { leagueId: league.id },
      select: { id: true, number: true, status: true, deadline: true, opensAt: true },
      orderBy: [{ status: "asc" }, { number: "desc" }], take: 21, skip: (page - 1) * 20,
    }),
    prisma.matchDay.aggregate({ where: { leagueId: league.id }, _max: { number: true } }),
  ])

  const hasMore = days.length > 20
  const matchDays = days.slice(0, 20)
  const detailIds = matchDays.filter(day => day.id === selectedDayId || day.status === "OPEN").map(day => day.id)
  const [details, teams, users] = detailIds.length ? await Promise.all([
    prisma.matchDay.findMany({
      where: { leagueId: league.id, id: { in: detailIds } },
      select: {
        id: true, status: true, restingTeam: true, deadline: true, opensAt: true, mandatoryFee: true,
        matches: { select: { id: true, teamA: true, teamB: true, resultA: true, resultB: true } },
      },
    }),
    prisma.team.findMany({ where: { leagueId: league.id }, orderBy: { name: "asc" }, select: { id: true, name: true } }),
    prisma.user.findMany({
      where: { leagues: { some: { id: league.id } } },
      select: {
        id: true, name: true,
        bets: { where: { match: { matchDayId: { in: detailIds } } }, select: { matchId: true } },
        memberships: { where: { leagueId: league.id }, select: { teamName: true } },
      },
    }),
  ]) : [[], [], []]
  const detailsByDay = new Map(details.map(day => [day.id, day]))
  const dayByMatch = new Map(details.flatMap(day => day.matches.map(match => [match.id, day.id] as const)))
  const participants = users.map(user => {
    const betsByDay = new Map<string, string[]>()
    for (const { matchId } of user.bets) {
      const dayId = dayByMatch.get(matchId)
      if (!dayId) continue
      const ids = betsByDay.get(dayId)
      if (ids) ids.push(matchId)
      else betsByDay.set(dayId, [matchId])
    }
    return { id: user.id, name: user.name, teamName: user.memberships[0]?.teamName || "", betsByDay }
  })

  // Sort: OPEN first, then SCORED, then by number descending
  matchDays.sort((a, b) => {
    if (a.status === "OPEN" && b.status !== "OPEN") return -1
    if (a.status !== "OPEN" && b.status === "OPEN") return 1
    return b.number - a.number
  })

  // Prebind actions
  const boundCreateMatchDay = createMatchDayFromForm.bind(null, league.id)

  return (
    <main className="flex min-h-screen flex-col items-center p-6 pb-28 md:pb-12 bg-secondary pt-12">
      <MatchdayRefresh at={matchDays.flatMap(md => [md.deadline.getTime(), ...(md.opensAt ? [md.opensAt.getTime()] : [])])} renderedAt={renderedAt} />
      <AdminPageTour hasMatchdays={matchDays.length > 0} />
      <div className="w-full max-w-4xl mb-8">
        <AdminHeader leagueId={league.id} leagueName={league.name} coinName={league.coinName} mandatoryFee={league.mandatoryFee} registrationsClosed={league.registrationsClosed} />
      </div>

      <div className="grid md:grid-cols-3 gap-8 w-full max-w-4xl">
        <div id="tour-admin-new-matchday" className="md:col-span-1 space-y-8 min-w-0">
          <Card className="bg-white overflow-hidden border-[3px] border-black">
            <details className="group">
              <summary className="list-none cursor-pointer flex justify-between items-center bg-primary text-black font-bold p-4 hover:bg-yellow-400 transition-colors">
                <span className="text-xl">➕ Nuova Giornata</span>
                <span className="transition group-open:rotate-180">▼</span>
              </summary>
              <div className="p-4 border-t-[3px] border-black bg-white">
                <MatchdayDateForm action={boundCreateMatchDay} number={(latest._max.number || 0) + 1} />
              </div>
            </details>
          </Card>
        </div>

        <div id="tour-admin-matchday-list" className="md:col-span-2 space-y-8 min-w-0">
          <nav className="flex justify-between font-bold">{page > 1 && <Link href={`?page=${page - 1}`}>← Precedenti</Link>}{hasMore && <Link href={`?page=${page + 1}`}>Successive →</Link>}</nav>
          {matchDays.map(md => {
            const detail = detailsByDay.get(md.id)
            const heading = <div className="flex flex-wrap items-center gap-4 hover:bg-gray-100 transition-colors p-6 border-b-[3px] border-black">
              <CardTitle>Giornata {md.number}</CardTitle>
              <span className={`font-bold px-3 py-1 border-[2px] border-black text-sm ${md.status === 'OPEN' ? 'bg-green-400' : 'bg-gray-300'}`}>
                {md.status === 'SCORED' ? 'COMPLETATA' : isDayClosed(md, renderedAt) ? 'CHIUSA' : isDayScheduled(md, renderedAt) ? 'PROGRAMMATA' : 'APERTA'}
              </span>
              <span className="transition group-open:rotate-180 font-bold text-lg" aria-hidden="true">▼</span>
            </div>
            return <Card key={md.id} id={`day-${md.id}`} className="bg-white overflow-hidden">
              {detail ? <details className="group" open>
                <summary className="list-none cursor-pointer">{heading}</summary>
                <CardContent className="space-y-6 pt-3 mt-1">
                  <AdminMatchdayPanel
                    leagueId={league.id}
                    homeTeam={league.homeTeam}
                    matchDay={detail}
                    isClosed={detail.status !== "OPEN" || isDayClosed(detail, renderedAt)}
                    isScheduled={isDayScheduled(detail, renderedAt)}
                    teams={teams}
                    hasOddTeams={league.hasOddTeams}
                    users={participants.map(({ id, name, teamName, betsByDay }) => {
                      const betMatchIds = betsByDay.get(md.id) ?? []
                      return { id, name, teamName, hasBets: betMatchIds.length > 0, betMatchIds }
                    })}
                  />
                  <div className="flex flex-col items-center gap-3 pt-4 border-t-[4px] border-black border-dashed mt-4">
                    {!hasPublishedResults(detail) && !(detail.mandatoryFee && detail.matches.length && isDayClosed(detail, renderedAt)) && <ChangeDeadlineButton leagueId={league.id} matchDayId={md.id} deadline={detail.deadline.toISOString()} opensAt={detail.opensAt?.toISOString() ?? null} closed={isDayClosed(detail, renderedAt)} />}
                    {detail.status !== "SCORED" && (!detail.matches.length || !isDayClosed(detail, renderedAt)) && <DeleteMatchDayButton leagueId={league.id} matchDayId={md.id} />}
                  </div>
                </CardContent>
              </details> : <Link className="block" prefetch={false} href={`?page=${page}&day=${encodeURIComponent(md.id)}#day-${md.id}`}>{heading}</Link>}
            </Card>
          })}
        </div>
      </div>
    </main>
  )
}
