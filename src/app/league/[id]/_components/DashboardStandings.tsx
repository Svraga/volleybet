import { Suspense } from "react"
import Link from "next/link"
import { CircleDollarSign, Medal } from "lucide-react"
import { Button } from "@/components/ui/Button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card"
import type { leagueRankings } from "@/lib/rankings"

type Rankings = ReturnType<typeof leagueRankings>

export async function DashboardBalance({ rankings, userId }: { rankings: Rankings; userId: string }) {
  const entries = await rankings
  const currentCoins = entries.find(entry => entry.user.id === userId)?.totalCoins ?? 0
  return (
    <span className="text-xl sm:text-2xl font-bold flex items-center gap-1">
      <CircleDollarSign className="w-5 h-5 sm:w-6 sm:h-6 text-yellow-500" />{Math.floor(currentCoins)}
    </span>
  )
}

const medalStyles = ["text-yellow-500 fill-yellow-500", "text-gray-400 fill-gray-400", "text-amber-700 fill-amber-700"]

async function TopThreeEntries({ rankings }: { rankings: Rankings }) {
  const entries = await rankings
  const topThree = entries.toSorted((a, b) => b.totalPoints - a.totalPoints).slice(0, 3)
  if (topThree.length === 0) return <p className="font-bold text-gray-500 text-center">Ancora nessun punteggio.</p>

  return (
    <ul className="space-y-3">
      {topThree.map((entry, index) => (
        <li key={entry.user.id} className="flex justify-between items-center font-bold">
          <div className="flex items-center gap-3">
            <span className="w-8 flex justify-center"><Medal className={`w-6 h-6 ${medalStyles[index]}`} /></span>
            <span className="text-lg truncate max-w-[150px] sm:max-w-[200px]">{entry.user.name}</span>
          </div>
          <span className="text-xl">{entry.totalPoints} pt</span>
        </li>
      ))}
    </ul>
  )
}

export function DashboardTopThree({ leagueId, rankings }: { leagueId: string; rankings: Rankings }) {
  return (
    <Card className="bg-white border-[3px] border-black shadow-brutal">
      <CardHeader className="border-b-[3px] border-black bg-yellow-200">
        <CardTitle className="text-xl flex justify-between items-center">
          Top 3
          <Link href={`/league/${leagueId}/stats`}>
            <Button variant="primary" className="h-8 px-2 text-xs font-black uppercase">Classifica Completa →</Button>
          </Link>
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-4">
        <Suspense fallback={<div aria-busy="true" aria-label="Caricamento classifica" className="h-20 animate-brutal-pulse bg-gray-200" />}>
          <TopThreeEntries rankings={rankings} />
        </Suspense>
      </CardContent>
    </Card>
  )
}
