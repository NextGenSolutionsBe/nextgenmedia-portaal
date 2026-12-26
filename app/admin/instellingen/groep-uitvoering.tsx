'use client'

import type { Dispatch, SetStateAction } from 'react'
import type { WerkingInstellingen } from '@/lib/werking/instellingen'
import { type UitvoeringInstellingen, type ShootSamen } from '@/lib/werking/uitvoering'
import { Groep, Veld, Getal, INP } from './ui'
import { maandVerder } from '@/lib/maand-verder'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { DatumInvoer } from '@/components/ui/datum-invoer'

/**
 * Instellingen → Werking, versie 3 fase 6b: wie shoot (en tot wanneer samen
 * met wie), website-onderhoud met uren en de termijn van het sparrapport. Eigen
 * groepen onder de sleutel `uitvoering` (lib/werking/uitvoering.ts). Leeg bij
 * "wie" of "met" = de rol uit de instellingen, nooit een vaste naam.
 */

const UITVOERDER = '__uitvoerder__'
const MEDIA = '__media__'
const rij = 'grid gap-3 sm:grid-cols-2'

export function GroepUitvoering({ v, setV, uit, namen }: { v: WerkingInstellingen; setV: Dispatch<SetStateAction<WerkingInstellingen>>; uit: boolean; namen: string[] }) {
  const u = v.uitvoering
  const zet = (w: Partial<UitvoeringInstellingen>) => setV((x) => ({ ...x, uitvoering: { ...x.uitvoering, ...w } }))
  const zetO = (w: Partial<UitvoeringInstellingen['onderhoud']>) => zet({ onderhoud: { ...u.onderhoud, ...w } })
  const zetRegel = (i: number, w: Partial<ShootSamen>) => zet({ shoot_samen: u.shoot_samen.map((r, j) => (j === i ? { ...r, ...w } : r)) })
  const uitvoerder = v.planning.uitvoering, media = v.domeinen.media
  const keuzes = (rol: string, rolNaam: string) => (
    <>
      <option value={rol}>{rolNaam}</option>
      {namen.map((n) => <option key={n} value={n}>{n}</option>)}
    </>
  )
  const tweeMaanden = () => maandVerder(new Date(), 2).toLocaleDateString('sv-SE')

  return (
    <>
      <Groep titel="Shoots">
        <p className="text-[12px] text-gray-500 -mt-1 mb-2">Shoots en de shootbriefing doet de uitvoerder van Media ({uitvoerder}). Zolang een regel hieronder loopt, zet de Shoot planner bij een nieuwe shoot ook die persoon bij &quot;Wie is erbij&quot;. Daarna enkel de uitvoerder.</p>
        <div className="space-y-2">
          {u.shoot_samen.map((r, i) => (
            <div key={i} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_10rem_auto] gap-2 items-end">
              <Veld label="Wie shoot">
                <select className={INP} disabled={uit} value={r.wie ?? UITVOERDER} onChange={(e) => zetRegel(i, { wie: e.target.value === UITVOERDER ? null : e.target.value })}>
                  {keuzes(UITVOERDER, `De uitvoerder van Media (${uitvoerder})`)}
                </select>
              </Veld>
              <Veld label="Samen met">
                <select className={INP} disabled={uit} value={r.met ?? MEDIA} onChange={(e) => zetRegel(i, { met: e.target.value === MEDIA ? null : e.target.value })}>
                  {keuzes(MEDIA, `De verantwoordelijke van Media (${media})`)}
                </select>
              </Veld>
              <Veld label="Tot en met"><DatumInvoer className={INP} disabled={uit} waarde={r.tot} onKies={(tot) => zetRegel(i, { tot })} /></Veld>
              <button type="button" disabled={uit} onClick={() => zet({ shoot_samen: u.shoot_samen.filter((_, j) => j !== i) })} className="btn-secondary text-xs mb-0.5">Weg</button>
            </div>
          ))}
          {u.shoot_samen.length === 0 && <p className="text-xs text-gray-500">Niemand shoot samen met iemand: de app stelt de uitvoerder alleen voor.</p>}
          {!uit && <button type="button" className="btn-secondary text-xs" onClick={() => zet({ shoot_samen: [...u.shoot_samen, { wie: null, met: null, tot: tweeMaanden() }] })}>Regel toevoegen</button>}
        </div>
      </Groep>

      <Groep titel="Website-onderhoud">
        <p className="text-[12px] text-gray-500 -mt-1 mb-2">Uren aanpassingen per maand per pakket. Het pakket kies je op de Website-kaart van de klant; bij het afronden van een aanvraag vul je de bestede tijd in.</p>
        <div className={rij}>
          {u.onderhoud.pakketten.map((p, i) => (
            <Getal key={p.key} label={p.naam} eenheid="uur/maand" value={p.uren} min={0} max={200} stap={0.25}
              onChange={(n) => zetO({ pakketten: u.onderhoud.pakketten.map((x, j) => (j === i ? { ...x, uren: n } : x)) })} />
          ))}
          <Getal label="Melding vanaf" eenheid="%" value={u.onderhoud.melding_pct} min={1} max={100} onChange={(n) => zetO({ melding_pct: n })} hint="Van de uren van die maand, in het belletje." />
          <Veld label="Extra uur" hint="Nog te beslissen. Leeg = de klantapp toont geen prijs.">
            <div className="relative">
              <GetalInvoer className={INP} disabled={uit} waarde={u.onderhoud.extra_uur_prijs ?? null} leeg={NaN} placeholder="Nog niet ingevuld" min={0}
                onWaarde={(n) => zetO({ extra_uur_prijs: Number.isFinite(n) ? n : null })} />
              <span className="absolute right-3 top-2 text-xs text-gray-400">€ excl. btw</span>
            </div>
          </Veld>
          <Veld label="Ongebruikte uren" hint="Nog te beslissen.">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={uit} checked={u.onderhoud.doorschuiven} onChange={(e) => zetO({ doorschuiven: e.target.checked })} />Schuiven één maand door</label>
          </Veld>
        </div>
      </Groep>

      <Groep titel="Sparrapport">
        <div className={rij}>
          <Veld label="Versturen binnen" hint="Na een sessie Maandelijks sparren. Nog te beslissen: leeg = geen signaal in Op te volgen.">
            <div className="relative">
              <input type="number" className={INP} disabled={uit} value={u.sparren.rapport_dagen ?? ''} placeholder="Nog niet ingevuld" min={1} max={90}
                onChange={(e) => zet({ sparren: { rapport_dagen: e.target.value === '' ? null : Number(e.target.value) } })} />
              <span className="absolute right-3 top-2 text-xs text-gray-400">dagen</span>
            </div>
          </Veld>
        </div>
      </Groep>
    </>
  )
}
