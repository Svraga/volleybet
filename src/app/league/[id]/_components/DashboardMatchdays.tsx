import type { ReactNode } from "react"
import Link from "next/link"
import { TriangleAlert } from "lucide-react"
import GuidedTour from "@/components/GuidedTour"
import MatchdayRefresh from "@/components/MatchdayRefresh"
import { Button } from "@/components/ui/Button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card"
import { italianDateTime } from "@/lib/dates"
import { isDayOpen, isDayScheduled } from "@/lib/matchday"
import { prisma } from "@/lib/prisma"

function OpenMatchdaysCard({ children }: { children: ReactNode }) {
  return (
    <Card id="tour-open-matchdays" className="bg-secondary border-[3px] border-black shadow-brutal">
      <CardHeader><CardTitle className="text-2xl">Scommesse Aperte</CardTitle></CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

export function DashboardMatchdaysFallback() {
  return (
    <OpenMatchdaysCard>
      <div aria-busy="true" aria-label="Caricamento giornate" className="h-24 animate-brutal-pulse border-[2px] border-black bg-gray-200" />
    </OpenMatchdaysCard>
  )
}

export async function getDashboardMatchdays(leagueId: string) {
  const asOf = new Date()
  const matchDays = await prisma.matchDay.findMany({
    where: { leagueId, status: "OPEN", deadline: { gt: asOf } },
    orderBy: { number: "asc" },
    select: { id: true, number: true, status: true, deadline: true, opensAt: true, mandatoryFee: true },
  })
  return { matchDays, renderedAt: asOf.getTime() }
}

export default async function DashboardMatchdays({ leagueId, leagueVersion, isAdmin, matchdays }: {
  leagueId: string
  leagueVersion: number
  isAdmin: boolean
  matchdays: ReturnType<typeof getDashboardMatchdays>
}) {
  const { matchDays, renderedAt } = await matchdays
  const openMatchDays = matchDays.filter(day => isDayOpen(day, renderedAt))
  const scheduledMatchDays = matchDays.filter(day => isDayScheduled(day, renderedAt))
  const boundaries = [
    ...openMatchDays.map(day => day.deadline.getTime()),
    ...scheduledMatchDays.flatMap(day => [day.opensAt!.getTime(), day.deadline.getTime()]),
  ]

  return (
    <>
      <MatchdayRefresh at={boundaries} renderedAt={renderedAt} revision={{
        url: `/api/leagues/${leagueId}/predictions-version`, version: leagueVersion, poll: true,
      }} />
      <GuidedTour isAdmin={isAdmin} />
      <OpenMatchdaysCard>
        {openMatchDays.length === 0 ? (
          <div className="text-center py-8">
            <p className="text-lg font-bold">Non ci sono scommesse aperte.</p>
            {isAdmin && <p className="mt-2 font-bold text-sm">Vai nel Pannello Admin per creare una nuova giornata.</p>}
          </div>
        ) : (
          <div className="space-y-4">
            {openMatchDays.map(day => (
              <div key={day.id} className="bg-white border-[3px] border-black p-3 sm:p-4 flex flex-row justify-between items-center gap-2 sm:gap-4 transition-all shadow-brutal hover:translate-x-[1px] hover:translate-y-[1px] hover:shadow-brutal-sm">
                <div>
                  <h4 className="text-lg sm:text-xl font-bold leading-none">Giornata {day.number}</h4>
                  {day.mandatoryFee && <p className="mt-1 text-xs font-black uppercase">Quota obbligatoria</p>}
                  <div className="mt-2 inline-flex flex-col bg-yellow-300 border-[2px] border-black px-1 sm:px-2 py-1 -rotate-2 shadow-[2px_2px_0_rgba(0,0,0,1)] text-[10px] sm:text-xs font-black uppercase">
                    <span className="flex items-center gap-1"><TriangleAlert className="w-3 h-3 sm:w-4 sm:h-4" strokeWidth={2} /> Scadenza:</span>
                    <span>{italianDateTime(day.deadline)}</span>
                  </div>
                </div>
                <Link href={`/league/${leagueId}/matchday/${day.id}`} className="shrink-0">
                  <Button variant="primary" className="text-sm sm:text-lg uppercase font-black px-3 sm:px-6">SCOMMETTI</Button>
                </Link>
              </div>
            ))}
          </div>
        )}
      </OpenMatchdaysCard>
      {scheduledMatchDays.length > 0 && (
        <Card className="bg-white border-[3px] border-black shadow-brutal">
          <CardHeader><CardTitle className="text-xl">Prossime aperture</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {scheduledMatchDays.map(day => (
              <div key={day.id} className="border-[3px] border-black bg-yellow-100 p-4 shadow-brutal-sm">
                <p className="font-black">Giornata {day.number}</p>
                {day.mandatoryFee && <p className="text-xs font-black uppercase">Quota obbligatoria</p>}
                <p className="mt-1 text-xs font-bold">Apertura: {italianDateTime(day.opensAt!)}</p>
                <p className="text-xs font-bold">Scadenza: {italianDateTime(day.deadline)}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </>
  )
}
