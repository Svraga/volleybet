"use client"

import { italianDateTime } from "@/lib/dates"

import { useEffect, useRef, useState, useTransition } from "react"
import type { Match, MatchDay, Team } from "@prisma/client"
import { Button } from "@/components/ui/Button"
import { setMatches, openMatchDayNow } from "@/actions/matchday"
import { previewMatchDay, scoreMatchDay } from "@/actions/score"
import { hasPublishedResults } from "@/lib/matchday"
import { proxyPlaceBets } from "@/actions/proxyBet"
import SubmitButton from "@/components/SubmitButton"

export default function AdminMatchdayPanel({
  leagueId,
  homeTeam,
  matchDay,
  initiallyClosed,
  initiallyScheduled,
  teams,
  hasOddTeams,
  users
}: {
  leagueId: string,
  homeTeam: string,
  matchDay: MatchDay & { matches: Match[] },
  initiallyClosed: boolean,
  initiallyScheduled: boolean,
  teams: Pick<Team, "id" | "name">[],
  hasOddTeams: boolean,
  users: { id: string; name: string | null; teamName: string; hasBets: boolean; betMatchIds: string[] }[]
}) {
  const [activeTab, setActiveTab] = useState<"matches" | "results" | "proxy">("matches")
  const isMatchDayEmpty = matchDay.matches.length === 0
  const isScored = matchDay.status === "SCORED"
  const [isClosed, setIsClosed] = useState(initiallyClosed)
  const [isScheduled, setIsScheduled] = useState(initiallyScheduled)
  useEffect(() => {
    const timer = setInterval(() => {
      setIsClosed(matchDay.status !== "OPEN" || Date.now() >= new Date(matchDay.deadline).getTime())
      setIsScheduled(matchDay.status === "OPEN" && !!matchDay.opensAt && Date.now() < new Date(matchDay.opensAt).getTime())
    }, 1000)
    return () => clearInterval(timer)
  }, [matchDay.status, matchDay.deadline, matchDay.opensAt])
  const hasEntries = users.some(u => u.hasBets)
  const [isEditingMatches, setIsEditingMatches] = useState(false)

  // SECTION 1: Match Management
  const initialRows = Math.floor(teams.length / 2)
  const numFixedRows = initialRows

  // Pre-populate if editing existing matches
  const initialSelectedTeams = () => {
    if (matchDay.matches.length > 0) {
      const arr = Array(initialRows * 2).fill("")
      matchDay.matches.slice(0, initialRows).forEach((m, idx: number) => {
        arr[idx * 2] = m.teamA
        arr[idx * 2 + 1] = m.teamB
      })
      return arr
    }
    return Array(initialRows * 2).fill("")
  }

  const [selectedTeams, setSelectedTeams] = useState<string[]>(initialSelectedTeams)
  const [restingTeam, setRestingTeam] = useState<string>(matchDay.restingTeam || "")

  const handleTeamChange = (index: number, val: string) => {
    const newSelected = [...selectedTeams]
    newSelected[index] = val
    setSelectedTeams(newSelected)
  }

  const boundSetMatches = setMatches.bind(null, leagueId, matchDay.id)
  const boundScoreMatchDay = scoreMatchDay.bind(null, leagueId, matchDay.id)
  const boundProxyPlaceBets = proxyPlaceBets.bind(null, leagueId, matchDay.id)

  const usersWhoBet = users.filter(u => u.hasBets)
  const usersMissing = users.filter(u => u.teamName && matchDay.matches.some(m => m.teamA !== u.teamName && m.teamB !== u.teamName && !u.betMatchIds.includes(m.id)))
  const [selectedProxyUser, setSelectedProxyUser] = useState("")
  const activeProxyUser = usersMissing.some(user => user.id === selectedProxyUser) ? selectedProxyUser : ""
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewMatchDay>> | null>(null)
  const [isPreviewPending, startPreview] = useTransition()
  const [draftResults, setDraftResults] = useState<Record<string, string>>({})
  const resultsRevision = useRef(0)
  const canProxyBet = !hasPublishedResults(matchDay)

  return (
    <div className="space-y-4">
      {isScheduled && !isClosed && <div className="border-[3px] border-black bg-yellow-100 p-3 space-y-3 shadow-brutal-sm">
        <p className="font-black uppercase text-sm">Apertura programmata</p>
        <p className="text-sm font-bold">{italianDateTime(matchDay.opensAt!)} (ora italiana)</p>
        <p className="text-xs font-bold">Puoi preparare gli accoppiamenti prima dell’apertura.</p>
        <form action={openMatchDayNow.bind(null, leagueId, matchDay.id)}>
          <SubmitButton variant="primary" className="w-full text-sm" disabled={isMatchDayEmpty} defaultText="Apri subito" loadingText="APERTURA..." />
        </form>
        {isMatchDayEmpty && <p className="text-xs font-bold">Imposta gli accoppiamenti per aprire subito.</p>}
      </div>}
      <div className="flex flex-col gap-2 w-full">
        <div className="grid grid-cols-2 gap-2 w-full">
          <button
            type="button"
            onClick={() => setActiveTab("matches")}
            className={`border-[3px] border-black font-bold uppercase text-xs sm:text-sm py-2 px-1 transition-all ${isMatchDayEmpty ? 'col-span-2' : ''} ${activeTab === "matches" ? 'bg-yellow-300' : 'bg-white hover:bg-gray-100'}`}
          >
            Gestione Partite
          </button>
          {!isMatchDayEmpty && (
            <button
              type="button"
              onClick={() => setActiveTab("results")}
              className={`border-[3px] border-black font-bold uppercase text-xs sm:text-sm py-2 px-1 transition-all ${activeTab === "results" ? 'bg-green-400' : 'bg-white hover:bg-gray-100'}`}
            >
              {isScored ? "Modifica Risultati" : "Inserimento Risultati"}
            </button>
          )}
        </div>
        {!isMatchDayEmpty && (
          <button
            type="button"
            onClick={() => setActiveTab("proxy")}
            className={`border-[3px] border-black font-bold uppercase text-xs sm:text-sm py-2 px-1 transition-all w-full ${activeTab === "proxy" ? 'bg-purple-400 text-white' : 'bg-white text-black hover:bg-gray-100'}`}
          >
            Logistica & Proxy
          </button>
        )}
      </div>

      {/* SECTION 1: Gestione Partite */}
      {activeTab === "matches" && (
        <div className="border-[4px] border-black p-4 shadow-brutal bg-white">
          <div className="flex justify-between items-center mb-4 flex-wrap gap-2">
            <h3 className="text-xl font-bold uppercase bg-yellow-300 inline-block px-2 border-[2px] border-black -rotate-1">
              1. Gestione Partite
            </h3>
            {!isMatchDayEmpty && !isClosed && !hasEntries && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsEditingMatches(!isEditingMatches)}
                className="text-xs h-8 px-2 border-[2px] border-black"
              >
                {isEditingMatches ? "Annulla Modifica" : "✏️ Modifica Accoppiamenti"}
              </Button>
            )}
          </div>

          {!isClosed && !hasEntries && (isMatchDayEmpty || isEditingMatches) ? (
            <form action={boundSetMatches} className="space-y-4">
              {isEditingMatches && (
                <p className="text-xs font-bold text-amber-700 bg-amber-50 p-2 border-[2px] border-amber-400">
                  Gli accoppiamenti possono essere modificati solo prima del primo pronostico.
                </p>
              )}
              {Array.from({ length: numFixedRows }).map((_, i) => (
                <div key={`row_${i}`} className="flex flex-col gap-2 border-[2px] border-gray-300 p-2 shadow-brutal-sm bg-gray-50 min-w-0 w-full">
                  <div className="w-full min-w-0">
                    <label className="text-[10px] uppercase font-black text-gray-500">Squadra Casa</label>
                    <select
                      name={`teamA_${i}`}
                      required
                      value={selectedTeams[i * 2]}
                      onChange={(e) => handleTeamChange(i * 2, e.target.value)}
                      className="w-full border-[2px] border-black px-2 py-1 bg-white focus:shadow-brutal-sm outline-none font-bold text-sm truncate text-black invalid:text-gray-500"
                    >
                      <option value="" disabled className="text-gray-500">Seleziona Casa</option>
                      {teams.map(t => (
                        <option key={`A_${i}_${t.id}`} value={t.name} className="enabled:text-black" disabled={(selectedTeams.includes(t.name) && selectedTeams[i * 2] !== t.name) || t.name === restingTeam}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="w-full min-w-0">
                    <label className="text-[10px] uppercase font-black text-gray-500">Squadra Ospite</label>
                    <select
                      name={`teamB_${i}`}
                      required
                      value={selectedTeams[i * 2 + 1]}
                      onChange={(e) => handleTeamChange(i * 2 + 1, e.target.value)}
                      className="w-full border-[2px] border-black px-2 py-1 bg-white focus:shadow-brutal-sm outline-none font-bold text-sm truncate text-black invalid:text-gray-500"
                    >
                      <option value="" disabled className="text-gray-500">Seleziona Ospite</option>
                      {teams.map(t => (
                        <option key={`B_${i}_${t.id}`} value={t.name} className="enabled:text-black" disabled={(selectedTeams.includes(t.name) && selectedTeams[i * 2 + 1] !== t.name) || t.name === restingTeam}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ))}
              {hasOddTeams && (
                <div className="flex flex-col gap-2 border-[2px] border-black p-2 bg-gray-100 shadow-brutal-sm mt-4 min-w-0 w-full">
                  <label className="text-sm font-bold">Squadra che RIPOSA</label>
                  <select
                    name="restingTeam"
                    required
                    value={restingTeam}
                    onChange={(e) => setRestingTeam(e.target.value)}
                    className="w-full border-[2px] border-black px-2 py-1 focus:shadow-brutal-sm outline-none font-bold truncate"
                  >
                    <option value="" disabled className="text-gray-400">Seleziona Squadra che Riposa</option>
                    {teams.map(t => (
                      <option key={`R_${t.id}`} value={t.name} disabled={selectedTeams.includes(t.name)}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <input type="hidden" name="numRows" value={numFixedRows} />
              <SubmitButton variant="primary" className="w-full uppercase font-bold text-sm mt-4" defaultText="Salva Accoppiamenti" loadingText="SALVATAGGIO..." />
            </form>
          ) : (
            <div className="space-y-2">
              {matchDay.matches.map((m) => (
                <div key={m.id} className="flex justify-between items-center border-[2px] border-black p-2 font-bold shadow-brutal-sm gap-2 min-w-0 bg-white">
                  <div className="flex flex-col items-center flex-1 min-w-0 text-center leading-tight">
                    <span className="truncate w-full block text-[11px] sm:text-xs" title={m.teamA}>{m.teamA}</span>
                    <span className="text-[9px] uppercase font-black tracking-wider text-gray-500 my-0.5">vs</span>
                    <span className="truncate w-full block text-[11px] sm:text-xs" title={m.teamB}>{m.teamB}</span>
                  </div>
                  <span className="font-bold border-[2px] border-black px-1 py-0 bg-yellow-100 flex-shrink-0 whitespace-nowrap text-[10px] leading-relaxed">
                    {m.resultA !== null && m.resultB !== null ? `${m.resultA} - ${m.resultB}` : "Da giocare"}
                  </span>
                </div>
              ))}
              {hasOddTeams && matchDay.restingTeam && (
                <div className="flex justify-between items-center border-[2px] border-black p-2 font-bold shadow-brutal-sm bg-gray-200 gap-2 min-w-0">
                  <span className="truncate flex-1 min-w-0 text-[11px] sm:text-xs text-center" title={matchDay.restingTeam}>{matchDay.restingTeam}</span>
                  <span className="font-bold border-[2px] border-black px-1 py-0 bg-white flex-shrink-0 whitespace-nowrap text-[10px] leading-relaxed">
                    RIPOSA
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: Inserimento Risultati / Modifica Risultati */}
      {activeTab === "results" && !isMatchDayEmpty && isClosed && (
        <div className="border-[4px] border-black p-4 shadow-brutal bg-white">
          <h3 className="text-xl font-bold uppercase mb-4 bg-green-400 inline-block px-2 border-[2px] border-black -rotate-1">
            2. {isScored ? "Modifica Risultati (Re-Scoring)" : "Inserimento Risultati"}
          </h3>

          {isScored && (
            <div className="mb-4 bg-yellow-100 border-[3px] border-black p-3 text-xs sm:text-sm font-bold shadow-brutal-sm">
              ⚠️ <strong>Risultati già calcolati.</strong> Se modifichi i risultati e salvi, la classifica verrà ricalcolata automaticamente e i premi precedenti verranno corretti.
            </div>
          )}

          <form action={boundScoreMatchDay} onChange={() => { resultsRevision.current++; setPreview(null) }} className="space-y-4">
            {matchDay.matches.map((m) => {
              const existingValue = m.resultA !== null && m.resultB !== null ? `${m.resultA}-${m.resultB}` : ""
              return (
                <div key={`res_${m.id}`} className="flex justify-between items-center gap-2 min-w-0 border-[2px] border-black p-2 bg-gray-50 shadow-brutal-sm">
                  <div className="flex flex-col items-center flex-1 min-w-0 text-center leading-tight">
                    <span className="truncate w-full block text-[11px] sm:text-xs font-bold" title={m.teamA}>{m.teamA}</span>
                    <span className="text-[9px] uppercase font-black tracking-wider text-gray-500 my-0.5">vs</span>
                    <span className="truncate w-full block text-[11px] sm:text-xs font-bold" title={m.teamB}>{m.teamB}</span>
                  </div>
                  <select
                    name={`result_${m.id}`}
                    value={draftResults[m.id] ?? existingValue}
                    onChange={e => setDraftResults(previous => ({ ...previous, [m.id]: e.target.value }))}
                    required
                    className="h-8 border-[2px] border-black bg-white px-2 py-0 text-xs font-bold focus:outline-none focus:shadow-brutal-sm flex-shrink-0"
                  >
                    <option value="" className="text-gray-400">Da giocare</option>
                    <option value="3-0">3 - 0</option>
                    <option value="3-1">3 - 1</option>
                    <option value="3-2">3 - 2</option>
                    <option value="2-3">2 - 3</option>
                    <option value="1-3">1 - 3</option>
                    <option value="0-3">0 - 3</option>
                  </select>
                </div>
              )
            })}
            <SubmitButton
              variant="secondary"
              className="w-full uppercase font-black"
              type="button"
              isPending={isPreviewPending}
              onClick={event => {
                // Preview reads the current form without triggering React's submit reset.
                const form = event.currentTarget.form
                if (!form) return
                const formData = new FormData(form)
                const revision = resultsRevision.current
                setPreview(null)
                startPreview(async () => {
                  try {
                    const result = await previewMatchDay(leagueId, matchDay.id, formData)
                    if (revision === resultsRevision.current) setPreview(result)
                  } catch {
                    if (revision === resultsRevision.current) setPreview({ error: "Impossibile caricare l'anteprima. Riprova." })
                  }
                })
              }}
              defaultText="Anteprima classifica"
              loadingText="CALCOLO ANTEPRIMA..."
            />
            <p className="text-xs font-bold text-gray-600">Compila anche solo alcuni risultati: l’anteprima è privata, non salva risultati e non distribuisce premi.</p>
            {preview && (preview.error ? <p role="alert" className="bg-red-100 border-[2px] border-black p-2 text-sm font-bold">{preview.error}</p> : <div aria-live="polite" className="border-[3px] border-black bg-yellow-50 p-3">
              <h4 className="font-black uppercase">Classifica provvisoria</h4>
              <p className="mb-3 text-xs font-bold">{preview.completed} risultati su {preview.total}. I risultati mancanti non assegnano punti.</p>
              <ol className="space-y-2">
                {preview.ranking?.map((user, _index, ranking) => <li key={user.id} className="flex justify-between gap-3 border-b border-black pb-1 text-sm font-bold">
                  <span className="min-w-0 truncate">{ranking.findIndex(u => u.points === user.points) + 1}° {user.name}</span><span className="shrink-0">{user.points} pt</span>
                </li>)}
              </ol>
            </div>)}
            <SubmitButton
              variant="primary"
              className="w-full mt-4 uppercase font-black"
              disabled={isPreviewPending}
              defaultText={isScored ? "Ricalcola e Aggiorna Risultati" : "Termina e Calcola"}
              loadingText={isScored ? "RICALCOLO IN CORSO..." : "CALCOLANDO..."}
            />
          </form>
        </div>
      )}

      {/* SECTION 3: Logistica e Proxy-Bet */}
      {activeTab === "proxy" && !isMatchDayEmpty && (
        <div className="border-[4px] border-black p-4 shadow-brutal bg-white">
          <h3 className="text-xl font-bold uppercase mb-4 bg-purple-400 text-white inline-block px-2 border-[2px] border-black -rotate-1">3. Logistica & Proxy-Bet</h3>

          <div className="grid md:grid-cols-2 gap-4 mb-6">
            <div className="border-[2px] border-black p-2 bg-gray-50">
              <h4 className="font-bold text-sm border-b-[2px] border-black pb-1 mb-2">Hanno Scommesso</h4>
              <ul className="text-sm font-bold text-green-700 space-y-1">
                {usersWhoBet.length === 0 && <li className="text-gray-400">Nessuno</li>}
                {usersWhoBet.map(u => (
                  <li key={u.id} className="flex items-center justify-between gap-1">
                    <span className="truncate">✓ {u.name}</span>
                    <span className="text-[10px] bg-white text-black px-1 border border-black shrink-0 font-bold">{u.teamName || homeTeam}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="border-[2px] border-black p-2 bg-gray-50">
              <h4 className="font-bold text-sm border-b-[2px] border-black pb-1 mb-2">Da completare</h4>
              <ul className="text-sm font-bold text-red-700 space-y-1">
                {usersMissing.length === 0 && <li className="text-gray-400">Nessuno</li>}
                {usersMissing.map(u => (
                  <li key={u.id} className="flex items-center justify-between gap-1">
                    <span className="truncate">✗ {u.name}</span>
                    <span className="text-[10px] bg-white text-black px-1 border border-black shrink-0 font-bold">{u.teamName || homeTeam}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {!canProxyBet && <p className="text-sm font-bold">Proxy bet non disponibili: i risultati sono già stati inseriti.</p>}
          {usersMissing.length > 0 && canProxyBet && (
            <div className="border-t-[3px] border-black pt-4">
              <h4 className="font-bold mb-2 uppercase">Scommetti per altri</h4>
              <p className="mb-3 text-xs font-bold">L’admin può inserire pronostici anche oltre la deadline, finché i risultati non sono pubblicati.</p>
              <form action={async (formData) => {
                if (!activeProxyUser) return;
                formData.append("userId", activeProxyUser);
                await boundProxyPlaceBets(formData);
                setSelectedProxyUser("");
              }} className="space-y-4">
                <select
                  className="w-full border-[3px] border-black p-2 font-bold truncate"
                  required
                  value={activeProxyUser}
                  onChange={e => setSelectedProxyUser(e.target.value)}
                >
                  <option value="" disabled>Seleziona Utente</option>
                  {usersMissing.map(u => (
                    <option key={`proxy_${u.id}`} value={u.id}>
                      {u.name} ({u.teamName || homeTeam})
                    </option>
                  ))}
                </select>

                {activeProxyUser && (() => {
                  const targetUser = users.find(u => u.id === activeProxyUser);
                  const targetUserTeam = targetUser?.teamName || homeTeam;

                  return (
                    <div className="space-y-2 border-[2px] border-black p-2 bg-yellow-100">
                      <div className="bg-white border-[2px] border-black px-2 py-1 text-xs font-bold flex justify-between items-center">
                        <span>Squadra di {targetUser?.name || "Utente"}:</span>
                        <span className="font-black bg-yellow-300 px-1 border border-black uppercase">{targetUserTeam}</span>
                      </div>
                      {matchDay.matches.map((m) => {
                        const isTargetTeam = m.teamA === targetUserTeam || m.teamB === targetUserTeam;
                        if (isTargetTeam || targetUser?.betMatchIds.includes(m.id)) return null; // Target user's team match is excluded
                        return (
                          <div key={`proxy_m_${m.id}`} className="flex justify-between items-center text-sm font-bold gap-4 min-w-0 border-[2px] border-black p-3 bg-white shadow-brutal-sm">
                            <div className="flex flex-col items-center flex-1 min-w-0 text-center leading-tight">
                              <span className="truncate w-full block text-xs font-bold" title={m.teamA}>{m.teamA}</span>
                              <span className="text-[9px] uppercase font-black tracking-wider text-gray-500 my-0.5">vs</span>
                              <span className="truncate w-full block text-xs font-bold" title={m.teamB}>{m.teamB}</span>
                            </div>
                            <select name={`bet_${m.id}`} required defaultValue="" className="border-[2px] border-black px-1 py-0 text-xs flex-shrink-0 h-8 font-bold bg-white focus:outline-none">
                              <option value="" disabled className="text-gray-400">Sel.</option>
                              <option value="3-0">3-0</option>
                              <option value="3-1">3-1</option>
                              <option value="3-2">3-2</option>
                              <option value="2-3">2-3</option>
                              <option value="1-3">1-3</option>
                              <option value="0-3">0-3</option>
                            </select>
                          </div>
                        )
                      })}
                      <SubmitButton variant="secondary" className="w-full text-xs font-black uppercase" defaultText="Salva Proxy-Bet" loadingText="SALVATAGGIO..." />
                    </div>
                  );
                })()}
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
