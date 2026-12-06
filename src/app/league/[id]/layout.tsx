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
  if (!await getLeagueForMember(id, session.user.id)) {
    redirect("/")
  }

  return (
    <>
      <LastLeagueTracker leagueId={id} />
      <BottomNav leagueId={id} />
      {children}
    </>
  )
}
