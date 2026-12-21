import Link from "next/link"
import { redirect } from "next/navigation"
import { Archive, CircleDollarSign, Home, KeyRound, Plus, Trophy } from "lucide-react"
import { archiveSeason } from "@/actions/season"
import SubmitButton from "@/components/SubmitButton"
import { italianDateTime } from "@/lib/dates"
import { getLeagueForMember, getRenderSession } from "@/lib/league-render"
import { leagueRankings } from "@/lib/rankings"

type FinalEntry = { id: string; name: string | null; teamName: string | null; value: number }
const podiumColors = ["bg-yellow-300", "bg-slate-200", "bg-orange-200"]

function FinalRanking({ title, unit, entries, userId, coins = false }: {
  title: string; unit: string; entries: FinalEntry[]; userId: string; coins?: boolean
}) {
  const ranked: (FinalEntry & { rank: number })[] = []
  for (const entry of entries) {
    const previous = ranked.at(-1)
    ranked.push({ ...entry, rank: previous?.value === entry.value ? previous.rank : ranked.length + 1 })
  }
  const podium = ranked.filter(entry => entry.rank <= 3)
  const Icon = coins ? CircleDollarSign : Trophy
  const id = coins ? "classifica-coin" : "classifica-punti"

  return (
    <section aria-labelledby={id} className="min-w-0 border-[4px] border-black bg-white shadow-brutal">
      <h2 id={id} className={`flex items-center gap-2 border-b-[3px] border-black p-4 text-xl font-black uppercase ${coins ? "bg-yellow-300" : "bg-secondary"}`}>
        <Icon className="size-6 shrink-0" aria-hidden="true" /> {title}
      </h2>
      <div className="space-y-5 p-4">
        <ol aria-label={`Podio · ${title}`} className="grid gap-3">
          {podium.map(entry => (
            <li key={entry.id} className={`flex items-center gap-3 border-[3px] border-black px-3 py-2 shadow-brutal-sm ${podiumColors[entry.rank - 1]}`}>
              <span className="shrink-0 text-3xl font-black tabular-nums">{entry.rank}°</span>
              <span className="min-w-0 flex-1 break-words font-black">{entry.name || "Utente"}</span>
              <span className="shrink-0 font-black tabular-nums">{entry.value} {unit}</span>
            </li>
          ))}
        </ol>
        <table className="w-full table-fixed text-left text-sm">
          <caption className="sr-only">{title} completa</caption>
          <thead className="border-b-[3px] border-black">
            <tr><th scope="col" className="w-10 py-2">Pos.</th><th scope="col">Giocatore</th><th scope="col" className="w-20 break-words text-right">{unit}</th></tr>
          </thead>
          <tbody>
            {ranked.map(entry => (
              <tr key={entry.id} className={`border-b border-black ${entry.id === userId ? "bg-yellow-100" : ""}`}>
                <td className="py-2 font-black tabular-nums">{entry.rank}°</td>
                <th scope="row" className="break-words pr-2">{entry.name || "Utente"}{entry.teamName && <span className="block text-xs font-medium text-gray-700">{entry.teamName}</span>}</th>
                <td className="text-right font-black tabular-nums">{entry.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

const linkStyle = "flex items-center justify-center gap-2 border-[3px] border-black bg-white px-4 py-3 text-center font-black uppercase shadow-brutal-sm hover:bg-yellow-100"

export default async function SeasonFinalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const userId = (await getRenderSession())?.user?.id
  if (!userId) redirect("/")
  const league = await getLeagueForMember(id, userId)
  if (!league) redirect("/")
  if (!league.closedAt) redirect(`/league/${id}`)

  const { coins, points } = await leagueRankings(league.id, undefined, 0, null)
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col gap-7 px-4 pb-24 pt-8 sm:px-6 md:pb-12">
      <header className="border-[4px] border-black bg-yellow-300 p-5 shadow-brutal sm:p-8">
        <p className="flex items-center gap-2 text-sm font-black uppercase"><Trophy className="size-5" aria-hidden="true" /> {league.archivedAt ? "Campionato archiviato" : "Campionato concluso"}</p>
        <h1 className="my-2 break-words text-4xl font-black uppercase leading-none sm:text-6xl">{league.name}</h1>
        <p className="text-sm font-bold">Concluso il {italianDateTime(league.closedAt)}</p>
      </header>
      <div className="grid items-start gap-6 md:grid-cols-2">
        <FinalRanking title={`Classifica ${league.coinName}`} unit={league.coinName} entries={coins.map(entry => ({ ...entry, value: entry.totalCoins }))} userId={userId} coins />
        <FinalRanking title="Classifica punti" unit="pt" entries={points.map(entry => ({ ...entry, value: entry.totalPoints }))} userId={userId} />
      </div>
      <nav aria-label="Altri campionati" className="grid gap-3 sm:grid-cols-3">
        <Link href="/?all=true" className={linkStyle}><Home className="size-5" aria-hidden="true" /> Torna alla home</Link>
        <Link href="/league/join" className={linkStyle}><KeyRound className="size-5" aria-hidden="true" /> Unisciti</Link>
        <Link href="/league/create" className={linkStyle}><Plus className="size-5" aria-hidden="true" /> Crea campionato</Link>
      </nav>
      {league.adminId === userId && !league.archivedAt && (
        <details className="border-[3px] border-black bg-white p-4 shadow-brutal">
          <summary className="cursor-pointer font-black uppercase"><Archive className="mr-2 inline size-5" aria-hidden="true" /> Archivia campionato</summary>
          <form action={archiveSeason.bind(null, league.id)} className="mt-3 space-y-3">
            <p className="text-sm font-bold">Il campionato passerà nell’archivio della home. Tutti gli iscritti potranno consultare classifiche e risultati.</p>
            <SubmitButton defaultText="Conferma archiviazione" />
          </form>
        </details>
      )}
    </main>
  )
}
