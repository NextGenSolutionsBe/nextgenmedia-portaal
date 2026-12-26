'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { DOMEINEN, WERK_SOORTEN, MATEN, JURIDISCH, leesWerking, eindUur, auditPrijs, type WerkingInstellingen, type Maat } from '@/lib/werking/instellingen'
import type { Ctx } from './instellingen-client'
import { Kop, OpslaanBalk, Groep, Veld, Getal, INP } from './ui'
import { WerkingV3Groepen } from './sectie-werking-v3'
import { GroepPresets } from './werking-presets'
import { GroepUitvoering } from './groep-uitvoering'
import { GroepMedewerkers } from './groep-medewerkers'
import { KlantcontactGroep } from './werking-verkoop-v3'
import { DatumInvoer } from '@/components/ui/datum-invoer'
import { vandaagAlsDatum } from '@/lib/personeel/tijd'

/**
 * Werking (28 nov 2026): de afspraken van de nieuwe werking als instellingen.
 * Enkel de zaakvoerders passen ze aan (de API weigert anderen). Elke waarde
 * heeft een beginwaarde; leeg of ongeldig = die beginwaarde.
 */

const DAGEN = ['maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag']

function Naam({ label, hint, value, onChange, disabled }: { label: string; hint?: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  return (
    <Veld label={label} hint={hint}>
      <input className={INP} list="werking-namen" value={value} maxLength={40} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
    </Veld>
  )
}

/** Een getal dat leeg mag blijven (leeg = nog niet ingevuld). */
function LeegGetal({ label, hint, value, onChange, eenheid, disabled }: { label: string; hint?: string; value: number | null; onChange: (v: number | null) => void; eenheid?: string; disabled?: boolean }) {
  return (
    <Veld label={label} hint={hint}>
      <div className="relative">
        <GetalInvoer className={INP} waarde={value} leeg={NaN} disabled={disabled} placeholder="Nog niet ingevuld" onWaarde={(n) => onChange(Number.isFinite(n) ? n : null)} />
        {eenheid && <span className="absolute right-3 top-2 text-xs text-gray-400">{eenheid}</span>}
      </div>
    </Veld>
  )
}

export function Rij({ children }: { children: ReactNode }) {
  return <div className="grid gap-3 sm:grid-cols-2">{children}</div>
}

export function SectieWerking({ ctx }: { ctx: Ctx }) {
  const bron = ctx.inst.werking
  const [v, setV] = useState<WerkingInstellingen>(bron)
  useEffect(() => { setV(bron) }, [bron])
  const vuil = JSON.stringify(v) !== JSON.stringify(bron)
  const { zetVuil } = ctx
  useEffect(() => { zetVuil(vuil) }, [vuil, zetVuil])
  const uit = !ctx.isAdmin
  const zet = <K extends keyof WerkingInstellingen>(k: K, w: Partial<WerkingInstellingen[K]>) => setV((x) => ({ ...x, [k]: { ...x[k], ...w } }))
  const zetCap = (c: WerkingInstellingen['capaciteit']) => setV((x) => ({ ...x, capaciteit: c }))
  // Keuzes voor de namen: wie in Personeel staat, plus wat hier al ingevuld is. Nooit een vaste lijst in de code.
  const [team, setTeam] = useState<string[]>([])
  useEffect(() => {
    fetch('/api/admin/team-fotos').then((r) => r.json()).then((j: { leden?: { voornaam: string }[] }) => setTeam((j.leden ?? []).map((l) => l.voornaam).filter(Boolean))).catch(() => {})
  }, [])
  const NAMEN = [...new Set([...team, ...Object.values(v.domeinen), ...Object.values(v.planning), v.levering.verantwoordelijke, v.verkoop.rapport_door, v.verkoop.auditdag_door, ...v.capaciteit.map((c) => c.naam)].map((n) => (n ?? '').trim()).filter(Boolean))]

  return (
    <div className="card-base">
      <Kop titel="Werking" tekst="Wie beslist waarover, wanneer het weekoverleg is en wie welk werk doet." />
      <datalist id="werking-namen">{NAMEN.map((n) => <option key={n} value={n} />)}</datalist>
      {uit && <p className="mb-4 text-sm text-gray-600">Enkel de zaakvoerders passen dit aan.</p>}

      <div className="space-y-6">
      <Groep titel="Domeinen en beslissen">
        <p className="text-[12px] text-gray-500 -mt-1 mb-2">De verantwoordelijke neemt de kleine beslissingen in zijn domein. Een grote beslissing nemen jullie met drie, unaniem.</p>
        <Rij>
          {DOMEINEN.map((d) => (
            <Naam key={d.key} label={`Verantwoordelijke ${d.label}`} value={v.domeinen[d.key]} disabled={uit} onChange={(w) => zet('domeinen', { [d.key]: w } as Partial<WerkingInstellingen['domeinen']>)} />
          ))}
          <Getal label="Groot vanaf" hint={v.beslissen.groot_vanaf_bevestigd ? 'Bevestigd. Een vennoot kan een beslissing ook zelf als groot aanduiden.' : 'Voorstel, nog te bevestigen. Een vennoot kan een beslissing ook zelf als groot aanduiden.'} value={v.beslissen.groot_vanaf} eenheid="€ excl. btw" onChange={(n) => zet('beslissen', { groot_vanaf: n })} />
          <Veld label="Bedrag bevestigd">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.beslissen.groot_vanaf_bevestigd} disabled={uit} onChange={(e) => zet('beslissen', { groot_vanaf_bevestigd: e.target.checked })} />De vennoten keurden dit bedrag goed</label>
          </Veld>
        </Rij>
      </Groep>

      <Groep titel="Weekoverleg">
        <Rij>
          <Veld label="Dag">
            <select className={INP} value={v.weekoverleg.dag} disabled={uit} onChange={(e) => zet('weekoverleg', { dag: Number(e.target.value) })}>
              {DAGEN.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}
            </select>
          </Veld>
          <Veld label="Van" hint={`Tot ${eindUur(v.weekoverleg.van, v.weekoverleg.duur_min)}`}>
            <div className="flex gap-2">
              <input className={INP} type="time" value={v.weekoverleg.van} disabled={uit} onChange={(e) => zet('weekoverleg', { van: e.target.value })} />
              <select className={INP} value={v.weekoverleg.duur_min} disabled={uit} onChange={(e) => zet('weekoverleg', { duur_min: Number(e.target.value) })} aria-label="Duur">
                {[15, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m} min</option>)}
              </select>
            </div>
          </Veld>
        </Rij>
        <p className="text-[12px] text-gray-500 mt-2">
          {v.weekoverleg.reeks_id ? 'Het vaste blok staat in de agenda. Een ander moment? Pas het aan en zet het opnieuw vast in Ritme → Weekoverleg.' : 'Het vaste blok zet je in de agenda met Ritme → Weekoverleg → Vast moment instellen.'}
        </p>
      </Groep>

      <Groep titel="Planning Media">
        <p className="text-[12px] text-gray-500 -mt-1 mb-2">Wie standaard welk werk doet. Per taak kan je iemand anders kiezen.</p>
        <Rij>
          {WERK_SOORTEN.filter((s) => s.key !== 'shoot').map((s) => (
            <Naam key={s.key} label={s.label} hint={s.uitleg} value={v.planning[s.key]} disabled={uit} onChange={(w) => zet('planning', { [s.key]: w } as Partial<WerkingInstellingen['planning']>)} />
          ))}
        </Rij>
      </Groep>

      <GroepUitvoering v={v} setV={setV} uit={uit} namen={NAMEN} />

      <Groep titel="Verkoop Solutions">
        <p className="text-[12px] text-gray-500 -mt-1 mb-2">Auditprijs = basis + prijs per proces. Nu: {[1, 2, 3, 4, 5].filter((n) => n <= v.verkoop.max_processen).map((n) => `${n} → € ${auditPrijs(n, v.verkoop).toLocaleString('nl-BE')}`).join(' · ')}</p>
        <Rij>
          <Getal label="Audit: basis" eenheid="€" value={v.verkoop.audit_basis} min={0} onChange={(w) => zet('verkoop', { audit_basis: w })} />
          <Getal label="Audit: per proces" eenheid="€" value={v.verkoop.audit_per_proces} min={0} onChange={(w) => zet('verkoop', { audit_per_proces: w })} />
          <Getal label="Hoogstens processen per audit" value={v.verkoop.max_processen} min={1} max={20} onChange={(w) => zet('verkoop', { max_processen: w })} />
          <Getal label="Opvolgen: elke" eenheid="dagen" value={v.verkoop.opvolg_dagen} min={1} max={60} onChange={(w) => zet('verkoop', { opvolg_dagen: w })} hint="Na een belpoging stelt de app de volgende opvolging zo ver voor." />
          <Getal label="Presentatie: hoogstens na de auditdag" eenheid="dagen" value={v.verkoop.presentatie_max_dagen} min={1} max={60} onChange={(w) => zet('verkoop', { presentatie_max_dagen: w })} />
          <Getal label="Presentatie: per proces" eenheid="min" value={v.verkoop.presentatie_min_per_proces} min={1} max={120} onChange={(w) => zet('verkoop', { presentatie_min_per_proces: w })} />
          <Naam label="Auditdag ter plaatse" value={v.verkoop.auditdag_door} disabled={uit} onChange={(w) => zet('verkoop', { auditdag_door: w })} />
          <Naam label="Rapport schrijft" value={v.verkoop.rapport_door} disabled={uit} onChange={(w) => zet('verkoop', { rapport_door: w })} />
        </Rij>
      </Groep>

      <Groep titel="Prijs per workflow (Solutions)">
        <p className="text-[12px] text-gray-500 -mt-1 mb-2">Bespaarde uren per week × weken × uurwaarde, afgerond. De klant ziet nooit deze getallen, enkel de maat en de vaste prijs.</p>
        <Rij>
          <Getal label="Weken" value={v.prijzen.weken} min={1} max={104} onChange={(w) => zet('prijzen', { weken: w })} />
          <Getal label="Uurwaarde" eenheid="€" value={v.prijzen.uurwaarde} min={1} onChange={(w) => zet('prijzen', { uurwaarde: w })} />
          <Getal label="Minimum per workflow" eenheid="u/week" value={v.prijzen.min_uren} min={0} onChange={(w) => zet('prijzen', { min_uren: w })} hint="Minder = bundelen met een ander proces." />
          <Getal label="Afronden op" eenheid="€" value={v.prijzen.afronding} min={1} onChange={(w) => zet('prijzen', { afronding: w })} />
          <Getal label="Andere waarde: uurprijs" eenheid="€" value={v.prijzen.andere_uurprijs} min={1} onChange={(w) => zet('prijzen', { andere_uurprijs: w })} hint="Projecten zonder tijdswinst: geschatte uren × deze prijs." />
        </Rij>
        <div className="mt-3 space-y-2">
          {MATEN.map((m) => {
            const x = v.prijzen.maten[m.key as Maat]
            const zetMaat = (p: Partial<typeof x>) => zet('prijzen', { maten: { ...v.prijzen.maten, [m.key]: { ...x, ...p } } })
            return (
              <div key={m.key} className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
                <div className="text-sm font-medium pb-2 col-span-2 sm:col-span-1">{m.label}</div>
                <Getal label="Van (u/week)" value={x.van} min={0} onChange={(w) => zetMaat({ van: w })} />
                <Getal label="Tot (u/week)" value={x.tot ?? NaN} min={0} onChange={(w) => zetMaat({ tot: Number.isFinite(w) ? w : null })} hint={x.tot === null ? 'leeg = en meer' : undefined} />
                <Getal label="Prijs vanaf" eenheid="€" value={x.min} min={0} onChange={(w) => zetMaat({ min: w })} />
                <Getal label="Prijs tot" eenheid="€" value={x.max ?? NaN} min={0} onChange={(w) => zetMaat({ max: Number.isFinite(w) ? w : null })} hint={x.max === null ? 'leeg = geen maximum' : undefined} />
              </div>
            )
          })}
        </div>
      </Groep>

      <Groep titel="Levering per workflow (Solutions)">
        <Rij>
          <Getal label="Bouw" eenheid="dagen" value={v.levering.bouw_dagen} min={1} max={120} onChange={(w) => zet('levering', { bouw_dagen: w })} hint="Langer in bouw zonder Wacht op klant = Op te volgen." />
          <Getal label="Nazorg" eenheid="weken" value={v.levering.nazorg_weken} min={0} max={26} onChange={(w) => zet('levering', { nazorg_weken: w })} hint="Eén call per week." />
          <Getal label="Nazorgcall" eenheid="min" value={v.levering.nazorg_call_min} min={5} max={240} onChange={(w) => zet('levering', { nazorg_call_min: w })} />
          <Naam label="Bouwt standaard" value={v.levering.verantwoordelijke} disabled={uit} onChange={(w) => zet('levering', { verantwoordelijke: w })} />
        </Rij>
        <div className="mt-3 space-y-2">
          <div className="text-xs font-medium text-gray-600">Bouwcapaciteit per uitvoerder</div>
          <p className="text-[12px] text-gray-500 -mt-1">Workflows tegelijk = hoeveel er tegelijk in bouw mogen. Nazorg telt niet mee. Meer in bouw, of meer dan een volle ronde in de wachtrij, kleurt de werkvoorraad van Solutions rood.</p>
          {v.capaciteit.map((b, i) => {
            const zetB = (w: Partial<typeof b>) => zetCap(v.capaciteit.map((x, j) => (j === i ? { ...x, ...w } : x)))
            return (
              <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 items-end">
                <Naam label="Wie" value={b.naam} disabled={uit} onChange={(w) => zetB({ naam: w })} />
                <LeegGetal label="Dagen per week" value={b.dagen} disabled={uit} onChange={(w) => zetB({ dagen: w })} />
                <LeegGetal label="Workflows tegelijk" value={b.tegelijk} disabled={uit} onChange={(w) => zetB({ tegelijk: w })} />
                <button type="button" disabled={uit} onClick={() => zetCap(v.capaciteit.filter((_, j) => j !== i))} className="btn-secondary text-xs mb-0.5" aria-label={`${b.naam} weghalen`}>Weg</button>
                <div className="col-span-4 flex gap-1 flex-wrap items-center">
                  <span className="text-[11px] text-gray-500 mr-1">Bouwdagen</span>
                  {['ma', 'di', 'wo', 'do', 'vr'].map((d, k) => {
                    const nr = k + 1, aan = (b.weekdagen ?? []).includes(nr)
                    return <button key={d} type="button" disabled={uit} aria-pressed={aan} onClick={() => zetB({ weekdagen: aan ? (b.weekdagen ?? []).filter((x) => x !== nr) : [...(b.weekdagen ?? []), nr].sort() })} className={`rounded-full px-2 py-0.5 text-[11px] border ${aan ? 'bg-black text-white border-black' : 'border-gray-200 text-gray-600'}`}>{d}</button>
                  })}
                </div>
              </div>
            )
          })}
          {!uit && <button type="button" className="btn-secondary text-xs" onClick={() => zetCap([...v.capaciteit, { naam: '', dagen: null, tegelijk: null }])}>Uitvoerder toevoegen</button>}
        </div>
      </Groep>

      <Groep titel="Doelen">
        <p className="text-[12px] text-gray-500 -mt-1 mb-2">De doelcalculator in Cijfers van Solutions rekent met de echte cijfers van de laatste 13 weken. Een schatting telt enkel als er nog te weinig cijfers zijn.</p>
        <Rij>
          <Veld label="Belletjes Solutions tellen vanaf" hint="Het doel per week (Scorecard) telt pas vanaf deze maandag."><DatumInvoer className={INP} waarde={v.doelen.belletjes_start} disabled={uit} onKies={(belletjes_start) => zet('doelen', { belletjes_start })} /></Veld>
          <Getal label="Echte cijfers vanaf" eenheid="gevallen" value={v.doelen.min_gegevens} min={1} max={100} onChange={(w) => zet('doelen', { min_gegevens: w })} hint="Minder gevallen in een stap = het doel of de aanname telt." />
          <Getal label="Doel belletje → afspraak" eenheid="%" value={v.doelen.trechter_doel.belletje_afspraak} min={0.1} max={100} stap={0.1} onChange={(w) => zet('doelen', { trechter_doel: { ...v.doelen.trechter_doel, belletje_afspraak: w } })} />
          <Getal label="Doel afspraak → voorstel" eenheid="%" value={v.doelen.trechter_doel.afspraak_voorstel} min={1} max={100} onChange={(w) => zet('doelen', { trechter_doel: { ...v.doelen.trechter_doel, afspraak_voorstel: w } })} />
          <LeegGetal label="Schatting voorstel → audit: voorzichtig" eenheid="%" disabled={uit} value={v.doelen.aannames.voorstel_audit} onChange={(w) => zet('doelen', { aannames: { ...v.doelen.aannames, voorstel_audit: w } })} hint="Twee scenario's naast elkaar in de doelcalculator." />
          <LeegGetal label="Schatting voorstel → audit: goed" eenheid="%" disabled={uit} value={v.doelen.aannames.voorstel_audit_goed} onChange={(w) => zet('doelen', { aannames: { ...v.doelen.aannames, voorstel_audit_goed: w } })} />
          <LeegGetal label="Schatting audit → bouw" eenheid="%" disabled={uit} value={v.doelen.aannames.audit_implementatie} onChange={(w) => zet('doelen', { aannames: { ...v.doelen.aannames, audit_implementatie: w } })} />
          <LeegGetal label="Schatting omzet per klant" eenheid="€" disabled={uit} value={v.doelen.aannames.omzet_per_klant} onChange={(w) => zet('doelen', { aannames: { ...v.doelen.aannames, omzet_per_klant: w } })} hint="Telt zolang workflows per klant of prijs per workflow leeg zijn." />
          <LeegGetal label="Aanname workflows per klant" disabled={uit} value={v.doelen.aannames.workflows_per_klant} onChange={(w) => zet('doelen', { aannames: { ...v.doelen.aannames, workflows_per_klant: w } })} />
          <LeegGetal label="Aanname prijs per workflow" eenheid="€" disabled={uit} value={v.doelen.aannames.prijs_per_workflow} onChange={(w) => zet('doelen', { aannames: { ...v.doelen.aannames, prijs_per_workflow: w } })} />
        </Rij>
        <div className="mt-3 space-y-2">
          <div className="text-xs font-medium text-gray-600">Jaardoelen (omzet, excl. btw)</div>
          {v.doelen.jaardoelen.map((j, i) => {
            const zetJ = (w: Partial<typeof j>) => zet('doelen', { jaardoelen: v.doelen.jaardoelen.map((x, k) => (k === i ? { ...x, ...w } : x)) })
            return (
              <div key={i} className="grid grid-cols-[1fr_2fr_auto] gap-2 items-end">
                <Getal label="Jaar" value={j.jaar} min={2020} max={2100} onChange={(w) => zetJ({ jaar: w })} />
                <Getal label="Doel" eenheid="€" value={j.bedrag} min={0} onChange={(w) => zetJ({ bedrag: w })} />
                <button type="button" disabled={uit} onClick={() => zet('doelen', { jaardoelen: v.doelen.jaardoelen.filter((_, k) => k !== i) })} className="btn-secondary text-xs mb-0.5" aria-label={`Jaardoel ${j.jaar} weghalen`}>Weg</button>
              </div>
            )
          })}
          {!uit && <button type="button" className="btn-secondary text-xs" onClick={() => { const laatste = v.doelen.jaardoelen[v.doelen.jaardoelen.length - 1]; zet('doelen', { jaardoelen: [...v.doelen.jaardoelen, { jaar: (laatste?.jaar ?? vandaagAlsDatum().getFullYear()) + 1, bedrag: laatste?.bedrag ?? 0 }] }) }}>Jaardoel toevoegen</button>}
        </div>
      </Groep>

      <KlantcontactGroep v={v.klantcontact} zet={(w) => zet('klantcontact', w)} uit={uit} />

      <Groep titel="Juridische teksten">
        <p className="text-[12px] text-gray-500 -mt-1 mb-2">Jullie schrijven ze met de jurist. Een tekst verschijnt pas waar hij hoort als tekst én versie ingevuld zijn; tot dan blijft alles zoals het was. Een nieuwe versie = de klant aanvaardt die versie bij de volgende ondertekening.</p>
        <div className="space-y-4">
          {JURIDISCH.map((j) => {
            const t = v.juridisch[j.key]
            const zetJ = (w: Partial<typeof t>) => setV((x) => ({ ...x, juridisch: { ...x.juridisch, [j.key]: { ...x.juridisch[j.key], ...w } } }))
            return (
              <div key={j.key} className="space-y-2">
                <div className="text-sm font-medium">{j.label}{t.tekst.trim() && t.versie.trim() ? <span className="ml-2 text-xs font-normal text-green-800">in gebruik (versie {t.versie})</span> : <span className="ml-2 text-xs font-normal text-gray-500">nog niet in gebruik</span>}</div>
                <p className="text-[12px] text-gray-500 -mt-1">{j.waar}</p>
                <textarea className={INP} rows={4} disabled={uit} value={t.tekst} onChange={(e) => zetJ({ tekst: e.target.value })} placeholder="Nog niet ingevuld" />
                <Veld label="Versie" hint="Bv. 2027-01 of de datum van de jurist."><input className={INP} value={t.versie} maxLength={40} disabled={uit} onChange={(e) => zetJ({ versie: e.target.value })} /></Veld>
              </div>
            )
          })}
        </div>
      </Groep>

      <Groep titel="Opleveringen">
        <Rij>
          <Getal label="Bestanden beschikbaar" eenheid="dagen" value={v.opleveringen.bewaar_dagen} min={1} max={60} onChange={(w) => zet('opleveringen', { bewaar_dagen: w })} hint="Na het delen. Daarna haalt de app de bestanden weg; jullie houden altijd een backup." />
        </Rij>
      </Groep>

      <Groep titel="Media: pakketten social media">
        <p className="text-[12px] text-gray-500 -mt-1 mb-2">Prijzen per maand, excl. btw. Een pakket in de offerte vult het prijsblok, de fiche en de deliverables.</p>
        <div className="space-y-2">
          {v.media.pakketten.map((p, i) => {
            const zetP = (w: Partial<typeof p>) => zet('media', { pakketten: v.media.pakketten.map((x, j) => (j === i ? { ...x, ...w } : x)) })
            return (
              <div key={p.key} className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
                <Veld label="Pakket"><input className={INP} value={p.naam} maxLength={30} disabled={uit} onChange={(e) => zetP({ naam: e.target.value })} /></Veld>
                <Getal label="Prijs" eenheid="€" value={p.prijs} min={0} onChange={(w) => zetP({ prijs: w })} />
                <Getal label="Posts" value={p.posts} min={0} onChange={(w) => zetP({ posts: w })} />
                <Getal label="Reels" value={p.reels} min={0} onChange={(w) => zetP({ reels: w })} />
                <Getal label="Extra stories" value={p.stories} min={0} onChange={(w) => zetP({ stories: w })} />
                <Getal label={v.media.community_management.naam} eenheid="€/maand" value={p.community} min={0} onChange={(w) => zetP({ community: w })} />
              </div>
            )
          })}
        </div>
        <Veld label="Bij elk pakket inbegrepen (één per regel)">
          <textarea className={INP} rows={3} disabled={uit} value={v.media.inbegrepen.join('\n')} onChange={(e) => zet('media', { inbegrepen: e.target.value.split('\n') })} />
        </Veld>
        <Rij>
          <Veld label={`${v.media.community_management.naam}: wat de klant krijgt`} hint={v.media.community_management.bevestigd ? 'Bevestigd. De prijs staat per pakket hierboven.' : 'Voorstel, nog te bevestigen. De prijs staat per pakket hierboven.'}>
            <input className={INP} value={v.media.community_management.uitleg} maxLength={300} disabled={uit} onChange={(e) => zet('media', { community_management: { ...v.media.community_management, uitleg: e.target.value } })} />
          </Veld>
          <Veld label="Community management bevestigd">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.media.community_management.bevestigd} disabled={uit} onChange={(e) => zet('media', { community_management: { ...v.media.community_management, bevestigd: e.target.checked } })} />Prijzen en fiche goedgekeurd</label>
          </Veld>
          <Getal label="Goedkeuring" eenheid="dagen" value={v.media.goedkeuring_dagen} min={1} max={60} onChange={(w) => zet('media', { goedkeuring_dagen: w })} hint="Zo lang heeft de klant om goed te keuren." />
          <Getal label="Aanpassingsrondes per post" value={v.media.rondes} min={0} max={10} onChange={(w) => zet('media', { rondes: w })} hint="Een ronde meer vraagt een bevestiging van het team." />
          <Getal label="Eerste contract" eenheid="maanden" value={v.media.looptijd_eerste_maanden} min={1} onChange={(w) => zet('media', { looptijd_eerste_maanden: w })} hint="Social media: het eerste contract." />
          <Getal label="Daarna telkens" eenheid="maanden" value={v.media.verlenging_maanden} min={1} onChange={(w) => zet('media', { verlenging_maanden: w })} hint="Elke verlenging. Het verlengingsgesprek stelt dit voor." />
          <Veld label="Template voor de verlenging (id)" hint="Uit Klantovereenkomsten → Templates. Leeg = je kiest de template zelf."><input className={INP} value={v.media.verlenging_template_id ?? ''} disabled={uit} onChange={(e) => zet('media', { verlenging_template_id: e.target.value.trim() || null })} /></Veld>
        </Rij>
        <div className="mt-3 space-y-2">
          <div className="text-xs font-medium text-gray-600">Losse foto en video (offerte-items)</div>
          {v.media.losse_items.map((x, i) => (
            <div key={x.key} className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
              <div className="text-sm pb-2 col-span-2 sm:col-span-2">{x.naam}</div>
              <Getal label={`Per ${x.eenheid}`} eenheid="€" value={x.prijs} min={0} onChange={(w) => zet('media', { losse_items: v.media.losse_items.map((y, j) => (j === i ? { ...y, prijs: w } : y)) })} />
              <label className="flex items-center gap-2 text-sm pb-2"><input type="checkbox" checked={x.bevestigd} disabled={uit} onChange={(e) => zet('media', { losse_items: v.media.losse_items.map((y, j) => (j === i ? { ...y, bevestigd: e.target.checked } : y)) })} />Bevestigd</label>
            </div>
          ))}
        </div>
      </Groep>

      <GroepPresets v={v.presets} uit={uit} zet={(p) => setV((x) => ({ ...x, presets: p }))} />

      <Groep titel="Care-pakketten (Solutions)">
        <p className="text-[12px] text-gray-500 -mt-1 mb-2">{v.care.bevestigd ? 'Bevestigd.' : 'Dit is het voorstel uit de opdracht en nog niet bevestigd.'} Reactietijd in werkuren: één werkdag = de werkuren hieronder.</p>
        <div className="space-y-3">
          {v.care.pakketten.map((p, i) => {
            const zetP = (w: Partial<typeof p>) => zet('care', { pakketten: v.care.pakketten.map((x, j) => (j === i ? { ...x, ...w } : x)) })
            return (
              <div key={p.key} className="rounded-xl border border-gray-100 p-3 space-y-2">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                  <Veld label="Naam"><input className={INP} value={p.naam} maxLength={30} disabled={uit} onChange={(e) => zetP({ naam: e.target.value })} /></Veld>
                  <Getal label="Prijs per maand" eenheid="€" value={p.prijs} min={0} onChange={(w) => zetP({ prijs: w })} />
                  <Getal label="Databank" eenheid="GB" value={p.db_gb} min={0} onChange={(w) => zetP({ db_gb: w })} />
                  <Getal label="Bestanden" eenheid="GB" value={p.bestanden_gb} min={0} onChange={(w) => zetP({ bestanden_gb: w })} />
                  <Getal label="Reactietijd" eenheid="werkuren" value={p.reactie_werkuren} min={1} onChange={(w) => zetP({ reactie_werkuren: w })} />
                  <Getal label="Aanpassingen" eenheid="u/maand" value={p.uren_per_maand} min={0} onChange={(w) => zetP({ uren_per_maand: w })} />
                  <label className="flex items-center gap-2 text-sm pb-2"><input type="checkbox" checked={p.monitoring} disabled={uit} onChange={(e) => zetP({ monitoring: e.target.checked })} />Monitoring</label>
                  <label className="flex items-center gap-2 text-sm pb-2"><input type="checkbox" checked={p.maandrapport} disabled={uit} onChange={(e) => zetP({ maandrapport: e.target.checked })} />Maandrapport</label>
                </div>
              </div>
            )
          })}
        </div>
        <Rij>
          <Veld label="Werkuren van"><input className={INP} value={v.care.werkdag_van} disabled={uit} onChange={(e) => zet('care', { werkdag_van: e.target.value })} placeholder="09:00" /></Veld>
          <Veld label="Werkuren tot"><input className={INP} value={v.care.werkdag_tot} disabled={uit} onChange={(e) => zet('care', { werkdag_tot: e.target.value })} placeholder="17:00" /></Veld>
          <Getal label="Migratie naar een ander platform, vanaf" eenheid="€" value={v.care.migratie_vanaf} min={0} onChange={(w) => zet('care', { migratie_vanaf: w })} hint="Offerte-item; een overdracht zonder Care is gratis." />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.care.bevestigd} disabled={uit} onChange={(e) => zet('care', { bevestigd: e.target.checked })} />Pakketten bevestigd</label>
        </Rij>
      </Groep>
      <WerkingV3Groepen v={v} setV={setV} uit={uit} />
      <GroepMedewerkers v={v.medewerkers} zet={(m) => setV((x) => ({ ...x, medewerkers: m }))} uit={uit} />
      </div>

      <OpslaanBalk vuil={vuil} bezig={ctx.bezig} onOpslaan={() => ctx.opslaan('werking', leesWerking(v), [])} onAnnuleer={() => setV(bron)} bijgewerkt={ctx.bijgewerkt.werking} />
    </div>
  )
}
