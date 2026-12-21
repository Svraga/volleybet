"use client"

import { useActionState, useRef } from "react"
import { Settings, X } from "lucide-react"
import UpdateLeagueNameForm from "@/components/UpdateLeagueNameForm"
import UpdateCoinForm from "@/components/UpdateCoinForm"
import { rotateInviteCode } from "@/actions/league"
import { closeSeason, setMandatoryFee, setRegistrationsClosed } from "@/actions/season"
import SubmitButton from "@/components/SubmitButton"

interface AdminHeaderProps {
  leagueId: string
  leagueName: string
  coinName: string
  mandatoryFee: boolean
  registrationsClosed: boolean
}

export default function AdminHeader({
  leagueId,
  leagueName,
  coinName,
  mandatoryFee,
  registrationsClosed,
}: AdminHeaderProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [closure, closeAction] = useActionState(closeSeason.bind(null, leagueId), { error: null })

  return (
    <>
      <div className="flex justify-between items-center gap-4 w-full mb-8 flex-wrap">
        <h1 className="text-base md:text-lg font-black uppercase tracking-tight bg-white border-[3px] border-black shadow-brutal px-3 py-1.5 inline-block -rotate-1 truncate max-w-[calc(100%-60px)]">
          Admin - {leagueName}
        </h1>

        <div className="flex gap-3 items-center">
          <button
            onClick={() => dialog.current?.showModal()}
            className="bg-yellow-300 hover:bg-yellow-400 text-black border-[3px] border-black p-1.5 font-bold uppercase text-sm shadow-[2px_2px_0px_rgba(0,0,0,1)] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition-all flex items-center justify-center rounded-brutal"
            title="Impostazioni Campionato"
            aria-label="Impostazioni campionato"
          >
            <Settings className="w-5 h-5" />
          </button>
        </div>
      </div>

        <dialog ref={dialog} aria-labelledby="admin-settings-title" onClick={event => {
          if (event.target === event.currentTarget) dialog.current?.close()
        }} className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto border-[4px] border-black bg-white p-0 text-black shadow-brutal-lg backdrop:bg-black/60">
          <div className="relative space-y-5 p-4 sm:p-6">
            <button
              type="button"
              onClick={() => dialog.current?.close()}
              aria-label="Chiudi impostazioni"
              className="absolute top-2 right-2 p-1 border-[2px] border-black bg-red-400 text-white font-bold hover:bg-red-500 rounded-brutal shadow-[2px_2px_0px_rgba(0,0,0,1)] active:translate-x-[1px] active:translate-y-[1px] active:shadow-none transition-all"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-3">
              <Settings className="w-7 h-7 text-yellow-500" />
              <h2 id="admin-settings-title" className="pr-6 text-xl font-black uppercase leading-tight">Impostazioni campionato</h2>
            </div>
            <div className="space-y-4 border-t-[3px] border-black border-dashed pt-4 text-left">
              <UpdateLeagueNameForm leagueId={leagueId} defaultName={leagueName} />
              <UpdateCoinForm leagueId={leagueId} defaultName={coinName} />
            </div>
            <section className="space-y-3 border-[3px] border-black bg-yellow-100 p-4">
              <h3 className="font-black uppercase">Quota obbligatoria {mandatoryFee ? "· Attiva" : "· Disattivata"}</h3>
              <p className="text-sm font-bold">Chi può pronosticare versa 1 {coinName} anche se salta la giornata. La modifica vale dalle giornate ancora da aprire.</p>
              <form action={setMandatoryFee.bind(null, leagueId, !mandatoryFee)}>
                <SubmitButton defaultText={mandatoryFee ? "Disattiva quota" : "Attiva quota"} />
              </form>
            </section>
            <section className="space-y-3 border-[3px] border-black p-4">
              <h3 className="font-black uppercase">Iscrizioni {registrationsClosed ? "· Chiuse" : "· Aperte"}</h3>
              <p className="text-sm font-bold">Chiudi gli ingressi durante la stagione. Puoi riaprirli con lo stesso codice.</p>
              <form action={setRegistrationsClosed.bind(null, leagueId, !registrationsClosed)}>
                <SubmitButton defaultText={registrationsClosed ? "Riapri iscrizioni" : "Chiudi iscrizioni"} />
              </form>
              <form action={rotateInviteCode.bind(null, leagueId)}>
                <p className="text-sm mb-2">Rigenerando l’invito, il codice precedente smette di funzionare.</p>
                <SubmitButton defaultText="Rigenera codice invito" loadingText="AGGIORNAMENTO..." />
              </form>
            </section>
            <details className="border-[3px] border-black bg-red-100 p-4">
              <summary className="cursor-pointer font-black uppercase">Chiudi il campionato</summary>
              <form action={closeAction} className="mt-3 space-y-3">
                <p className="text-sm font-bold">Dopo il calcolo di tutte le giornate puoi concludere la stagione. Le classifiche diventano definitive e visibili a tutti gli iscritti.</p>
                {closure.error && <p role="alert" className="text-sm font-black text-red-800">{closure.error}</p>}
                <SubmitButton variant="destructive" className="h-auto min-h-12 whitespace-normal px-3" defaultText="Conferma e pubblica il finale" />
              </form>
            </details>
          </div>
        </dialog>
    </>
  )
}
