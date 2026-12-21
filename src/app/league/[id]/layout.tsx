import BottomNav from "@/components/BottomNav"
import LastLeagueTracker from "@/components/LastLeagueTracker"
import { getLeagueForMember, getRenderSession } from "@/lib/league-render"
import { redirect } from "next/navigation"

export default async function LeagueLayout({
  children,
  params
}: {
  children: React.ReactNode
  params: Promise<{ id: string }>
}) {
  const { id } = await params;
  const session = await getRenderSession()
  if (!session?.user?.id) {
    redirect("/")
  }

  // Security: enforce membership on all /league/[id]/* routes
  const league = await getLeagueForMember(id, session.user.id)
  if (!league) {
    redirect("/")
  }

  return (
    <>
      {!league.closedAt && <LastLeagueTracker leagueId={id} />}
      <BottomNav leagueId={id} finished={!!league.closedAt} />
      {children}
    </>
  )
}
