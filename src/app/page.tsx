import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { LoginButton, LogoutButton } from "@/components/AuthButtons"
import { prisma } from "@/lib/prisma"
import Link from "next/link"
import { Button } from "@/components/ui/Button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card"
import { redirect } from "next/navigation"
import { cookies } from "next/headers"
import Image from "next/image"
import { safeCallbackPath } from "@/lib/redirects"
import { UserRound, ArrowRight } from "lucide-react"

export default async function Home({
  searchParams,
}: {
  searchParams?: Promise<{ all?: string; view?: string; callbackUrl?: string }>
}) {
  const [session, sp] = await Promise.all([getServerSession(authOptions), searchParams])

  if (!session?.user?.id) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center p-6 bg-primary">

        <Card className="w-full max-w-md bg-white p-8">
          <div className="flex flex-col items-center space-y-8">
            <div className="space-y-2 text-center flex flex-col items-center">
              <Image width={128} height={128} src="/icon.png" alt="VolleyBet Logo" className="w-32 h-32 mb-4 border-[4px] border-black shadow-brutal rounded-full object-cover" />
              <h1 className="text-4xl md:text-6xl font-black uppercase tracking-tight leading-none bg-white border-[4px] border-black shadow-brutal px-4 py-2 inline-block -rotate-2">
                VolleyBet
              </h1>
            </div>

            <LoginButton callbackUrl={safeCallbackPath(sp?.callbackUrl)} />
          </div>
        </Card>
      </main>
    )
  }

  // User is logged in
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { name: true, leagues: { select: { id: true, name: true, closedAt: true, archivedAt: true } } }
  })

  // Stale session check (e.g. database wiped or user removed)
  if (!user) {
    redirect("/api/auth/signout")
  }

  const showAll = sp?.all === "true" || sp?.view === "all"
  const listedLeagues = user.leagues.filter(league => !league.archivedAt)
  const archivedLeagues = user.leagues.filter(league => league.archivedAt)

  if (!showAll && listedLeagues.length > 0) {
    const cookieStore = await cookies()
    const lastLeagueId = cookieStore.get("lastLeagueId")?.value
    const destination = listedLeagues.find(league => league.id === lastLeagueId)
      ?? listedLeagues.find(league => !league.closedAt)
    if (destination) redirect(`/league/${destination.id}`)
  }

  return (
    <main className="flex min-h-screen flex-col items-center p-6 bg-primary pt-6">
      {/* Header Row: Logout and Welcome */}
      <div className="w-full max-w-4xl flex flex-col items-start mb-12 gap-6">
        <div className="shrink-0">
          <LogoutButton />
        </div>
        <h1 className="text-xl sm:text-3xl font-bold uppercase bg-white border-[3px] border-black shadow-brutal px-4 py-2 -rotate-1 max-w-full truncate">
          Benvenuto, {user?.name}!
        </h1>
      </div>

      <Link href="/profile" className="mb-8 block w-full max-w-4xl min-w-0">
        <Card className="flex items-center justify-between gap-4 bg-white p-4 shadow-brutal transition-all hover:translate-x-px hover:translate-y-px hover:shadow-brutal-sm sm:p-6">
          <div className="flex min-w-0 items-center gap-3">
            <UserRound className="h-8 w-8 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-lg font-black uppercase sm:text-xl">Il tuo profilo</h2>
              <p className="mt-1 text-xs font-bold text-gray-600 sm:text-sm">Nickname, statistiche e impostazioni.</p>
            </div>
          </div>
          <ArrowRight className="h-6 w-6 shrink-0" aria-hidden="true" />
        </Card>
      </Link>

      {(!user?.leagues || user.leagues.length === 0) && (
        <div className="space-y-4 text-center mb-12">
          <p className="text-xl font-bold">Non appartieni a nessun campionato al momento.</p>
        </div>
      )}

      {listedLeagues.length > 0 && (
        <div className="w-full max-w-4xl mb-12">
          <h2 className="text-2xl font-black uppercase mb-6 bg-yellow-300 px-3 py-1 inline-block border-[3px] border-black -rotate-1 shadow-brutal-sm">
            I Tuoi Campionati
          </h2>
          <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-6">
            {listedLeagues.map(league => (
              <Link href={`/league/${league.id}${league.closedAt ? "/finale" : ""}`} key={league.id} className="block">
                <Card className="bg-white border-[3px] border-black shadow-brutal hover:translate-x-[2px] hover:translate-y-[2px] hover:shadow-brutal-sm transition-all h-full flex flex-col justify-center text-center p-6">
                  <h3 className="text-xl font-bold uppercase">{league.name}</h3>
                  {league.closedAt && <span className="mt-2 text-sm font-bold">Classifiche finali</span>}
                </Card>
              </Link>
            ))}
          </div>
        </div>
      )}
      {archivedLeagues.length > 0 && (
        <section className="mb-12 w-full max-w-4xl">
          <h2 className="mb-4 inline-block -rotate-1 border-[3px] border-black bg-white px-3 py-1 text-xl font-black uppercase shadow-brutal-sm">Archivio campionati</h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {archivedLeagues.map(league => (
              <li key={league.id}>
                <Link href={`/league/${league.id}/finale`} className="block border-[3px] border-black bg-white p-3 font-black shadow-brutal-sm hover:bg-yellow-100">{league.name} <span aria-hidden="true">→</span></Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid md:grid-cols-2 gap-8 w-full max-w-4xl">
        <Card className="bg-secondary flex flex-col justify-between">
          <CardHeader className="py-4">
            <CardTitle className="text-xl sm:text-2xl uppercase">Crea Campionato</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 pb-4">
            <p className="font-bold text-base">Crea un nuovo campionato, imposta le regole e invita i tuoi compagni di squadra.</p>
            <Link href="/league/create" className="block">
              <Button className="w-full text-lg py-4 bg-white">Crea Ora</Button>
            </Link>
          </CardContent>
        </Card>

        <Card className="bg-white flex flex-col justify-between">
          <CardHeader className="py-4">
            <CardTitle className="text-xl sm:text-2xl uppercase">Unisciti</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 pb-4">
            <p className="font-bold text-base">Hai un codice invito? Unisciti al campionato della tua squadra.</p>
            <Link href="/league/join" className="block">
              <Button variant="primary" className="w-full text-lg py-4">Inserisci Codice</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    </main>
  )
}
