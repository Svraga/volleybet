import { Suspense } from "react"
import Link from "next/link"
import { redirect } from "next/navigation"
import AdminButtonClient from "@/components/AdminButtonClient"
import CopyInviteButton from "@/components/CopyInviteButton"
import LeagueRules from "@/components/LeagueRules"
import NotificationBell from "@/components/NotificationBell"
import { getLeagueForMember, getRenderSession } from "@/lib/league-render"
import { prisma } from "@/lib/prisma"
import DashboardMatchdays, { DashboardMatchdaysFallback, getDashboardMatchdays } from "./_components/DashboardMatchdays"
import { DashboardBalance, DashboardTopThree } from "./_components/DashboardStandings"

async function DashboardNotifications({ leagueId, userId }: { leagueId: string; userId: string }) {
  const unreadCount = await prisma.notification.count({ where: { userId, leagueId, isRead: false } })
  return <NotificationBell leagueId={leagueId} unreadCount={unreadCount} />
}

export default async function LeagueDashboardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const userId = (await getRenderSession())?.user?.id
  if (!userId) redirect("/")

  const league = await getLeagueForMember(id, userId)
  if (!league) redirect("/")
  if (league.closedAt) redirect(`/league/${id}/finale`)

  const isAdmin = league.adminId === userId
  const matchdays = getDashboardMatchdays(league.id)

  return (
    <main className="flex min-h-screen flex-col items-center p-6 pb-28 md:pb-12 bg-primary pt-12 relative">
      <div id="tour-welcome" className="w-full max-w-4xl flex justify-between items-center mb-8 gap-4 flex-wrap">
        <div className="flex min-w-0 max-w-full items-center gap-3">
          <h1 className="min-w-0 truncate text-xl md:text-2xl font-bold uppercase bg-white border-[4px] border-black shadow-brutal px-4 py-2 inline-block -rotate-1">{league.name}</h1>
          <LeagueRules coinName={league.coinName} mandatoryFee={league.mandatoryFee} />
        </div>

        <div className="flex gap-4 items-center">
          <Suspense fallback={<div aria-hidden="true" className="size-11 animate-brutal-pulse border-[2px] border-black bg-gray-200" />}>
            <DashboardNotifications leagueId={league.id} userId={userId} />
          </Suspense>
          {isAdmin && <AdminButtonClient leagueId={league.id} />}
        </div>
      </div>

      <div className="flex flex-col gap-4 w-full max-w-4xl">
        <div className="flex flex-col sm:flex-row gap-4 mb-4">
          <div id="tour-coin" className="w-fit bg-white border-[3px] border-black shadow-brutal px-4 py-2 flex items-center justify-start gap-3">
            <span className="font-bold text-gray-500 text-xs sm:text-sm">{league.coinName}:</span>
            <Suspense fallback={<span aria-busy="true" aria-label="Caricamento saldo" className="h-7 w-12 animate-brutal-pulse bg-gray-200" />}>
              <DashboardBalance leagueId={league.id} userId={userId} />
            </Suspense>
          </div>
        </div>

        <div className="w-full space-y-8">
          <Suspense fallback={<DashboardMatchdaysFallback />}>
            <DashboardMatchdays leagueId={league.id} leagueVersion={league.updatedAt.getTime()} isAdmin={isAdmin} matchdays={matchdays} />
          </Suspense>

          <Link href={`/league/${league.id}/predictions`} className="block border-[3px] border-black bg-white p-4 shadow-brutal hover:bg-yellow-100">
            <span className="font-black uppercase">Confronta i pronostici →</span>
            <p className="mt-1 text-xs font-bold">Le giocate di tutti, disponibili a scommesse chiuse.</p>
          </Link>

          <DashboardTopThree leagueId={league.id} />

          {league.registrationsClosed ? <p className="border-[3px] border-black bg-white p-4 text-center font-black uppercase shadow-brutal">Iscrizioni chiuse</p> : <div id="tour-invite" className="w-full min-w-0 bg-white border-[3px] border-black shadow-brutal px-4 py-4 flex flex-col items-center justify-center text-center">
            <span className="font-bold text-gray-500 uppercase text-xs mb-1">Codice Invito Lega</span>
            <code className="block w-full min-w-0 break-all text-base font-black tracking-wider leading-relaxed select-all sm:text-lg md:text-xl">{league.inviteCode}</code>
            <CopyInviteButton code={league.inviteCode} />
          </div>}
        </div>
      </div>
    </main>
  )
}
