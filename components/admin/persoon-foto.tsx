'use client'

import { useEffect, useState } from 'react'

/**
 * Profielfoto's van het team (uit Personeel) bij het kiezen of tonen van een
 * persoon: Bram, Marco, Chiara … Eén keer geladen per pagina
 * (/api/admin/team-fotos), gezocht op voornaam of volledige naam. Zonder foto
 * de initialen. "Gezamenlijke lead" (of "samen") = Marco en Bram over elkaar.
 */

type Lid = { voornaam: string; achternaam: string | null; foto: string | null }

let klaar: Lid[] | null = null
let klaarOp = 0
let laden: Promise<Lid[]> | null = null
let vernieuwdOp = 0
const luisteraars = new Set<(l: Lid[]) => void>()
/** De links zijn 6 uur geldig. Een tabblad dat de hele dag openstaat, haalt na een uur nieuwe. */
const VERS_MS = 60 * 60 * 1000

function haal(vers = false): Promise<Lid[]> {
  if (klaar && Date.now() - klaarOp > VERS_MS) { klaar = null; laden = null }
  if (!laden) {
    laden = fetch('/api/admin/team-fotos', vers ? { cache: 'no-store' } : undefined)
      .then((r) => (r.ok ? r.json() : { leden: [] }))
      .then((j: { leden?: Lid[] }) => {
        const l = j.leden ?? []
        klaar = l; klaarOp = Date.now()
        luisteraars.forEach((f) => f(l))
        return l
      })
      .catch(() => { laden = null; return [] })
  }
  return laden
}

/** Een foto laadt niet (link verlopen): nieuwe links halen, hoogstens één keer per minuut. */
function fotoKapot() {
  if (Date.now() - vernieuwdOp < 60_000) return
  vernieuwdOp = Date.now(); laden = null
  void haal(true)
}

export function useTeamFotos(): Lid[] | null {
  const [leden, setLeden] = useState<Lid[] | null>(klaar)
  useEffect(() => {
    let weg = false
    const zet = (l: Lid[]) => { if (!weg) setLeden(l) }
    luisteraars.add(zet)
    void haal().then(zet)
    return () => { weg = true; luisteraars.delete(zet) }
  }, [])
  return leden
}

const SAMEN = /^(gezamenlijk|gezamenlijke lead|samen|marco of bram|marco en bram|iedereen)$/i

/** "Bram", "Bram Reinquin", "bram@nextgenmedia.be" → de foto van Bram (enkel als de voornaam niet dubbel is). */
export function fotoVoor(leden: Lid[] | null, naam: string): string | null {
  if (!leden?.length) return null
  const s = naam.trim().toLowerCase()
  if (!s) return null
  const vol = leden.find((l) => `${l.voornaam} ${l.achternaam ?? ''}`.trim().toLowerCase() === s)
  if (vol) return vol.foto
  const voornaam = s.split(/[\s@.]+/)[0]
  const zelfde = leden.filter((l) => l.voornaam.toLowerCase() === voornaam)
  return zelfde.length === 1 ? zelfde[0].foto : null
}

const initialen = (naam: string) => naam.trim().split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?'

function Bol({ naam, foto, maat, rand }: { naam: string; foto: string | null; maat: number; rand?: boolean }) {
  const [kapot, setKapot] = useState<string | null>(null)
  const stijl = { width: maat, height: maat }
  const ring = rand ? 'ring-2 ring-white' : ''
  // Laadt de foto niet, dan de initialen (nooit een gebroken prentje) en op de achtergrond nieuwe links.
  if (foto && foto !== kapot) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={foto} alt="" aria-hidden width={maat} height={maat} loading="lazy" style={stijl} onError={() => { setKapot(foto); fotoKapot() }}
      className={`shrink-0 rounded-full object-cover bg-gray-100 ${ring}`} />
  }
  return (
    <span aria-hidden style={{ ...stijl, fontSize: Math.max(9, Math.round(maat * 0.4)) }}
      className={`shrink-0 rounded-full bg-gray-200 text-gray-600 font-semibold inline-flex items-center justify-center ${ring}`}>{initialen(naam)}</span>
  )
}

/** Ronde profielfoto bij een naam. Bij een gezamenlijke keuze Marco en Bram over elkaar. */
export function PersoonFoto({ naam, maat = 24 }: { naam: string; maat?: number }) {
  const leden = useTeamFotos()
  if (SAMEN.test(naam.trim())) {
    return (
      <span className="inline-flex shrink-0 -space-x-2" aria-hidden>
        <Bol naam="Marco" foto={fotoVoor(leden, 'Marco')} maat={maat} rand />
        <Bol naam="Bram" foto={fotoVoor(leden, 'Bram')} maat={maat} rand />
      </span>
    )
  }
  return <Bol naam={naam} foto={fotoVoor(leden, naam)} maat={maat} />
}

/** Een persoon kiezen: foto + naam als pil. `label` = andere tekst dan de naam (bv. "Marco of Bram"). */
export function PersoonKnop({ naam, label, aan, onClick, disabled, klein = false, rol = 'radio', titel }: {
  naam: string; label?: string; aan: boolean; onClick: () => void; disabled?: boolean; klein?: boolean
  rol?: 'radio' | 'checkbox' | 'button'; titel?: string
}) {
  return (
    <button type="button" role={rol === 'button' ? undefined : rol} aria-checked={rol === 'button' ? undefined : aan} aria-pressed={rol === 'button' ? aan : undefined}
      disabled={disabled} onClick={onClick} title={titel}
      className={`inline-flex items-center gap-1.5 rounded-full border transition-colors disabled:opacity-60 ${klein ? 'pl-0.5 pr-2.5 py-0.5 text-xs' : 'pl-1 pr-3 py-1 text-sm'} ${aan ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`}>
      <PersoonFoto naam={naam} maat={klein ? 20 : 26} />
      <span>{label ?? naam}</span>
    </button>
  )
}
