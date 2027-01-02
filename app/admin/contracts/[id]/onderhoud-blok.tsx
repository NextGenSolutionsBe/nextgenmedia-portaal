'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, CalendarClock, Loader2, Sparkles, Wrench, X } from 'lucide-react'
import { INP } from '@/app/admin/instellingen/ui'
import { MaandKiezer } from '@/components/ui/maand-kiezer'
import { NaarBody } from '@/components/admin/naar-body'
import { leesGetal } from '@/lib/getal'
import { formatEuro } from '@/lib/utils'
import { shiftYM, thisMonthYM, lastDayOfMonth, monthLabel } from '@/lib/invoices'
import { FREQ_LABEL, FREQ_MAANDEN, type OnderhoudPost } from '@/lib/facturatie/onderhoud'
import { maandenTussen } from '@/lib/facturatie/maanden'
import type { OnderhoudOverzicht, OnderhoudReeks } from '@/lib/facturatie/onderhoud-server'

type Actie = (body: Record<string, unknown>, sleutel: string) => Promise<{ ok: boolean }>
type Duur = 'onbepaald' | 'maanden' | 'tot'

const MND = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
const kort = (d: string) => `${Number(d.slice(8, 10))} ${MND[Number(d.slice(5, 7)) - 1]}${d.slice(0, 4) === thisMonthYM().slice(0, 4) ? '' : ` ’${d.slice(2, 4)}`}`
const LBL = 'block text-xs font-medium text-gray-700 mb-1'

/** De volgende factuurdagen, in volgorde. */
function Dagen({ datums, meer }: { datums: string[]; meer?: boolean }) {
  return (
    <div className="flex items-center gap-1 flex-wrap text-[11px] tabular-nums">
      {datums.map((d, i) => <span key={`${d}-${i}`} className={`rounded-full border px-2 py-0.5 ${i === 0 ? 'border-gray-900 text-gray-900 font-medium' : 'border-gray-200 text-gray-600'}`}>{kort(d)}</span>)}
      {meer && <span className="text-gray-500">en zo verder</span>}
    </div>
  )
}

/**
 * Onderhoud en hosting bij dit contract. Het start pas als de website loopt: kies de eerste maand, en elke factuur staat
 * daarna netjes één per maand. Verschuift de website, dan schuift alles wat nog openstaat mee.
 */
export function OnderhoudBlok({ contractId, onderhoud, bezig, heeftKlant, actie }: {
  contractId: string; onderhoud: OnderhoudOverzicht; bezig: string | null; heeftKlant: boolean; actie: Actie
}) {
  const [nieuw, setNieuw] = useState(false)
  const [aanpassen, setAanpassen] = useState<OnderhoudReeks | null>(null)
  const [los, setLos] = useState(false)
  const { reeksen, uitContract } = onderhoud
  const leeg = !reeksen.length && !onderhoud.los
  const gelezen = (uitContract ?? []).find((p) => p.bedrag)

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-3 sm:p-4 space-y-3" aria-label="Onderhoud">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="h-9 w-9 rounded-xl bg-gray-100 text-gray-700 flex items-center justify-center shrink-0"><Wrench className="h-4 w-4" /></span>
        <div className="flex-1 min-w-[200px]">
          <h3 className="text-sm font-semibold text-gray-900">Onderhoud en hosting</h3>
          {leeg && <p className="text-xs text-gray-600">{gelezen
            ? <>In het contract staat {gelezen.naam.toLowerCase()}: {formatEuro(gelezen.bedrag!)}{gelezen.frequentie && FREQ_LABEL[gelezen.frequentie] ? ` ${FREQ_LABEL[gelezen.frequentie]}` : ''}. Nog niet gestart.</>
            : 'Zit er onderhoud in dit contract? Kies wanneer het start.'}</p>}
        </div>
        <button type="button" onClick={() => setNieuw(true)} disabled={!heeftKlant || !!bezig} title={heeftKlant ? undefined : 'Koppel eerst een klant aan het contract'} className={`${leeg ? 'btn-primary' : 'btn-secondary'} text-xs`}>Onderhoud toevoegen</button>
      </div>

      {reeksen.map((r) => (
        <div key={r.id} className="border-t border-gray-100 pt-3 space-y-2">
          <div className="flex items-start gap-3 flex-wrap">
            <div className="flex-1 min-w-[220px]">
              <div className="text-sm font-medium text-gray-900">{r.naam}</div>
              <div className="text-xs text-gray-600">{formatEuro(r.bedrag)} per maand, {r.eerste ? <>{r.gefactureerd ? 'volgende' : 'eerste'} factuur in {monthLabel(r.eerste)}</> : 'alles gefactureerd'}{r.eind ? `, tot en met ${monthLabel(r.eind)}` : ', onbepaalde duur'}{r.gefactureerd ? ` · ${r.gefactureerd} gefactureerd` : ''}</div>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {r.eerste && <button type="button" disabled={!!bezig} onClick={() => actie({ action: 'onderhoud.schuif', reeks_id: r.id, naar: shiftYM(r.eerste!, 1) }, `onderhoud:${r.id}`)} className="btn-secondary text-xs">{bezig === `onderhoud:${r.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRight className="h-3.5 w-3.5" />}<span>Een maand later</span></button>}
              <button type="button" disabled={!!bezig} onClick={() => setAanpassen(r)} className="btn-secondary text-xs"><CalendarClock className="h-3.5 w-3.5" />Start en einde</button>
            </div>
          </div>
          {r.dubbel && (
            <p className="text-xs text-amber-800 flex items-start gap-1.5"><AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />Er staan meerdere facturen in dezelfde maand. Kies de start opnieuw, dan staan ze weer één per maand.</p>
          )}
          {r.komende.length > 0 && <Dagen datums={r.komende.map((k) => k.datum)} meer={!r.eind || r.eind > r.komende[r.komende.length - 1].maand} />}
        </div>
      ))}

      {onderhoud.los && (
        <div className="border-t border-gray-100 pt-3 space-y-2">
          <div className="flex items-start gap-3 flex-wrap">
            <div className="flex-1 min-w-[220px]">
              <div className="text-sm font-medium text-gray-900">{onderhoud.los.titel}</div>
              <div className="text-xs text-gray-600">{onderhoud.los.aantal === 1 ? '1 factuur, in ' : `${onderhoud.los.aantal} facturen, de eerste in `}{monthLabel(onderhoud.los.eerste)}</div>
            </div>
            <button type="button" disabled={!!bezig} onClick={() => setLos(true)} className="btn-secondary text-xs"><CalendarClock className="h-3.5 w-3.5" />Start verschuiven</button>
          </div>
          <Dagen datums={onderhoud.los.datums} meer={onderhoud.los.aantal > onderhoud.los.datums.length} />
        </div>
      )}

      {nieuw && <NieuwVenster contractId={contractId} gelezen={uitContract} bezig={bezig === 'onderhoud.nieuw'} onSluit={() => setNieuw(false)} onBewaar={async (b) => { if ((await actie({ action: 'onderhoud.maak', ...b }, 'onderhoud.nieuw')).ok) setNieuw(false) }} />}
      {aanpassen && <PeriodeVenster titel={aanpassen.naam} start={aanpassen.eerste ?? shiftYM(aanpassen.eind ?? aanpassen.start, 1)} eind={aanpassen.eind} bezig={bezig === 'onderhoud.periode'} onSluit={() => setAanpassen(null)}
        onBewaar={async (naar, eind) => { if ((await actie({ action: 'onderhoud.schuif', reeks_id: aanpassen.id, naar, eind }, 'onderhoud.periode')).ok) setAanpassen(null) }} />}
      {los && onderhoud.los && <PeriodeVenster titel={onderhoud.los.titel} start={onderhoud.los.eerste} datums={onderhoud.los.datums} bezig={bezig === 'onderhoud.periode'} onSluit={() => setLos(false)}
        onBewaar={async (naar) => { if ((await actie({ action: 'onderhoud.los', naar }, 'onderhoud.periode')).ok) setLos(false) }} />}
    </section>
  )
}

function Kader({ titel, onSluit, children, voet }: { titel: string; onSluit: () => void; children: React.ReactNode; voet: React.ReactNode }) {
  useEffect(() => {
    const toets = (e: KeyboardEvent) => { if (e.key === 'Escape') onSluit() }
    window.addEventListener('keydown', toets)
    return () => window.removeEventListener('keydown', toets)
  }, [onSluit])
  return (
    <NaarBody>
      <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center sm:p-4 bg-black/40" role="dialog" aria-modal="true" aria-label={titel} onClick={(e) => { if (e.target === e.currentTarget) onSluit() }}>
        <div className="bg-white rounded-t-2xl sm:rounded-2xl shadow-xl w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden">
          <div className="px-5 py-4 flex items-center gap-2 border-b border-gray-100">
            <h3 className="font-semibold text-gray-900 flex-1 min-w-0 truncate">{titel}</h3>
            <button type="button" onClick={onSluit} className="h-8 w-8 flex items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100" aria-label="Sluiten"><X className="h-4 w-4" /></button>
          </div>
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">{children}</div>
          <div className="px-5 py-3 border-t border-gray-100 flex items-center justify-end gap-2">{voet}</div>
        </div>
      </div>
    </NaarBody>
  )
}

/** Hoe lang het loopt: zonder einde, een aantal maanden, of tot en met een maand. */
function Looptijd({ duur, zetDuur, maanden, zetMaanden, tot, zetTot, start, zonderEinde }: { duur: Duur; zetDuur: (d: Duur) => void; maanden: string; zetMaanden: (v: string) => void; tot: string | null; zetTot: (v: string | null) => void; start: string; zonderEinde: boolean }) {
  const keuzes: { key: Duur; label: string }[] = [...(zonderEinde ? [{ key: 'onbepaald' as const, label: 'Onbepaald' }] : []), { key: 'maanden', label: 'Aantal maanden' }, { key: 'tot', label: 'Tot en met' }]
  return (
    <div>
      <span className={LBL}>Hoe lang?</span>
      <div className="tab-strook" role="group" aria-label="Hoe lang?">
        {keuzes.map((k) => <button key={k.key} type="button" aria-pressed={duur === k.key} onClick={() => zetDuur(k.key)} className={`tab-pil ${duur === k.key ? 'actief' : ''}`}>{k.label}</button>)}
      </div>
      {duur === 'maanden' && <div className="mt-2 flex items-center gap-2 text-sm text-gray-700"><input className={`${INP} w-24`} inputMode="numeric" value={maanden} onChange={(e) => zetMaanden(e.target.value.replace(/\D/g, '').slice(0, 3))} aria-label="Aantal maanden" />maanden vanaf {monthLabel(start)}</div>}
      {duur === 'tot' && <div className="mt-2"><MaandKiezer className={INP} waarde={tot} vanaf={start} leeg="Kies een maand" onWaarde={zetTot} /></div>}
    </div>
  )
}

const eindVan = (duur: Duur, start: string, maanden: string, tot: string | null): string | null | undefined =>
  duur === 'onbepaald' ? null : duur === 'maanden' ? (Number(maanden) > 0 && Number(maanden) <= 240 ? shiftYM(start, Number(maanden) - 1) : undefined) : tot && tot >= start ? tot : undefined

/** De eerste factuurdagen zoals ze zullen staan. */
const voorbeeld = (start: string, eind: string | null, stap: number) => {
  const uit: string[] = []
  for (let m = start; uit.length < 6 && (!eind || m <= eind); m = shiftYM(m, stap)) uit.push(lastDayOfMonth(m))
  return uit
}

/** Onderhoud toevoegen: het contract wordt gelezen en vult in wat erin staat; wat je zelf typt, blijft staan. */
function NieuwVenster({ contractId, gelezen, bezig, onSluit, onBewaar }: { contractId: string; gelezen: OnderhoudPost[] | null; bezig: boolean; onSluit: () => void; onBewaar: (b: Record<string, unknown>) => Promise<void> }) {
  const sleutel = useRef<string>()
  sleutel.current ??= crypto.randomUUID()
  const [posten, setPosten] = useState<OnderhoudPost[] | null>(gelezen)
  const [fout, setFout] = useState<string | null>(null)
  const [naam, setNaam] = useState('Onderhoud website')
  const [bedrag, setBedrag] = useState('')
  const [freq, setFreq] = useState('maandelijks')
  const [start, setStart] = useState(shiftYM(thisMonthYM(), 1))
  const [duur, setDuur] = useState<Duur>('onbepaald')
  const [maanden, setMaanden] = useState('12')
  const [tot, setTot] = useState<string | null>(null)
  const [tekst, setTekst] = useState('')
  const aangeraakt = useRef(new Set<string>())
  const raak = <T,>(veld: string, zet: (v: T) => void) => (v: T) => { aangeraakt.current.add(veld); zet(v) }

  const vul = (p: OnderhoudPost, alles = false) => {
    const mag = (veld: string) => alles || !aangeraakt.current.has(veld)
    if (p.naam && mag('naam')) setNaam(p.naam)
    if (p.bedrag && mag('bedrag')) setBedrag(String(p.bedrag).replace('.', ','))
    if (p.omschrijving && mag('tekst')) setTekst(p.omschrijving)
    const f = p.frequentie && FREQ_MAANDEN[p.frequentie] ? p.frequentie : null
    if (f && mag('freq')) setFreq(f)
    // De startdatum in het contract is meestal de start van de website: die nemen we enkel over als ze nog moet komen.
    if (p.start && p.start.slice(0, 7) > thisMonthYM() && mag('start')) setStart(p.start.slice(0, 7))
    if (mag('duur')) { if (p.perioden) { setDuur('maanden'); setMaanden(String(p.perioden * (FREQ_MAANDEN[f ?? 'maandelijks'] ?? 1))) } else setDuur(f && FREQ_MAANDEN[f] > 1 ? 'maanden' : 'onbepaald') }
  }
  const vulNu = useRef(vul)
  vulNu.current = vul
  useEffect(() => {
    if (gelezen) { if (gelezen[0]) vulNu.current(gelezen[0]); return }
    let weg = false
    fetch(`/api/admin/contracts/${contractId}/facturen-plannen?onderhoud=1`, { cache: 'no-store' })
      .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Lezen mislukt'); return j as { posten: OnderhoudPost[] } })
      .then((j) => { if (weg) return; setPosten(j.posten); if (j.posten[0]) vulNu.current(j.posten[0]) })
      .catch((e) => { if (!weg) setFout(e instanceof Error ? e.message : 'Lezen mislukt') })
    return () => { weg = true }
  }, [contractId, gelezen])

  const stap = FREQ_MAANDEN[freq] ?? 1
  const eind = eindVan(duur, start, maanden, tot)
  const som = leesGetal(bedrag)
  const mist = !naam.trim() ? 'een naam' : !som || som <= 0 ? 'het bedrag' : eind === undefined ? 'hoe lang het loopt' : null
  const datums = useMemo(() => (eind === undefined ? [] : voorbeeld(start, eind, stap)), [start, eind, stap])
  const aantal = eind ? Math.ceil((maandenTussen(start, eind) + 1) / stap) : null

  return (
    <Kader titel="Onderhoud toevoegen" onSluit={onSluit} voet={<>
      <span className="text-xs text-gray-600 mr-auto">{mist ? `Vul nog in: ${mist}` : aantal ? `${aantal} ${aantal === 1 ? 'factuur' : 'facturen'} van ${formatEuro(som!)}` : `${formatEuro(som!)} per maand`}</span>
      <button type="button" onClick={onSluit} className="btn-secondary text-sm">Annuleren</button>
      <button type="button" disabled={bezig || !!mist} onClick={() => onBewaar({ naam: naam.trim(), bedrag: som, frequentie: freq, start, eind: eind ?? null, omschrijving: tekst, sleutel: sleutel.current })} className="btn-primary text-sm">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Bewaren</button>
    </>}>
      <div className="rounded-xl bg-gray-50 border border-gray-200 px-3 py-2 text-xs text-gray-700 flex items-start gap-2">
        {!posten && !fout ? <Loader2 className="h-3.5 w-3.5 mt-px animate-spin shrink-0" /> : <Sparkles className="h-3.5 w-3.5 mt-px shrink-0" />}
        <div className="flex-1 min-w-0">
          {!posten && !fout && 'Het contract wordt gelezen. Je kan intussen al invullen.'}
          {fout && `${fout} Vul het hieronder zelf in.`}
          {posten && !posten.length && 'In het contract staat geen onderhoud of hosting. Je kan het wel zelf toevoegen.'}
          {posten?.length === 1 && 'Ingevuld uit het contract. Kijk het na en kies de start.'}
          {posten && posten.length > 1 && <span className="flex items-center gap-1.5 flex-wrap">In het contract staat:{posten.map((p, i) => <button key={i} type="button" onClick={() => vul(p, true)} className="rounded-full border border-gray-300 bg-white px-2 py-0.5 hover:border-gray-900">{p.naam}{p.bedrag ? ` · ${formatEuro(p.bedrag)}` : ''}</button>)}</span>}
        </div>
      </div>
      <div><label className={LBL} htmlFor="ond-naam">Wat?</label><input id="ond-naam" className={INP} value={naam} onChange={(e) => raak('naam', setNaam)(e.target.value)} maxLength={200} /></div>
      <div className="grid grid-cols-2 gap-3">
        <div><label className={LBL} htmlFor="ond-bedrag">Bedrag per factuur, excl. btw</label><input id="ond-bedrag" className={INP} inputMode="decimal" value={bedrag} onChange={(e) => raak('bedrag', setBedrag)(e.target.value)} placeholder="bv. 145" /></div>
        <div><label className={LBL} htmlFor="ond-freq">Hoe vaak?</label><select id="ond-freq" className={INP} value={freq} onChange={(e) => { raak('freq', setFreq)(e.target.value); if (FREQ_MAANDEN[e.target.value] > 1 && duur === 'onbepaald') setDuur('maanden') }}><option value="maandelijks">Elke maand</option><option value="kwartaal">Elk kwartaal</option><option value="jaarlijks">Elk jaar</option></select></div>
      </div>
      <div><span className={LBL}>Eerste factuur in</span><MaandKiezer className={INP} waarde={start} vanaf={shiftYM(thisMonthYM(), -12)} onWaarde={(m) => { if (m) raak('start', setStart)(m) }} /></div>
      <Looptijd duur={duur} zetDuur={raak('duur', setDuur)} maanden={maanden} zetMaanden={raak('duur', setMaanden)} tot={tot} zetTot={raak('duur', setTot)} start={start} zonderEinde={stap === 1} />
      <div><label className={LBL} htmlFor="ond-tekst">Omschrijving op de factuur <span className="font-normal text-gray-500">(mag leeg)</span></label><textarea id="ond-tekst" rows={3} className={INP} value={tekst} onChange={(e) => raak('tekst', setTekst)(e.target.value)} placeholder="[periode] wordt de maand van de factuur" /></div>
      {datums.length > 0 && <div><span className={LBL}>Factuurdagen</span><Dagen datums={datums} meer={!eind || (aantal ?? 0) > datums.length} /></div>}
    </Kader>
  )
}

/** Start en einde van bestaand onderhoud: wat nog openstaat, schuift mee. Wat al gefactureerd is, blijft staan. */
function PeriodeVenster({ titel, start: was, eind: einde, datums, bezig, onSluit, onBewaar }: { titel: string; start: string; eind?: string | null; datums?: string[]; bezig: boolean; onSluit: () => void; onBewaar: (naar: string, eind: string | null) => Promise<void> }) {
  const metEinde = einde !== undefined
  const [start, setStart] = useState(was)
  const [duur, setDuur] = useState<Duur>(einde ? 'maanden' : 'onbepaald')
  const [maanden, setMaanden] = useState(einde ? String(Math.max(1, maandenTussen(was, einde) + 1)) : '12')
  const [tot, setTot] = useState<string | null>(einde ?? null)
  const eind = metEinde ? eindVan(duur, start, maanden, tot) : null
  const delta = maandenTussen(was, start)
  const nieuw = datums ? datums.map((d) => lastDayOfMonth(shiftYM(d.slice(0, 7), delta))) : eind === undefined ? [] : voorbeeld(start, eind, 1)
  return (
    <Kader titel={titel} onSluit={onSluit} voet={<>
      <button type="button" onClick={onSluit} className="btn-secondary text-sm">Annuleren</button>
      <button type="button" disabled={bezig || eind === undefined} onClick={() => onBewaar(start, eind ?? null)} className="btn-primary text-sm">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Bewaren</button>
    </>}>
      <div><span className={LBL}>Eerste factuur die nog openstaat</span><MaandKiezer className={INP} waarde={start} vanaf={shiftYM(thisMonthYM() < was ? thisMonthYM() : was, -12)} onWaarde={(m) => { if (m) setStart(m) }} /></div>
      {metEinde && <Looptijd duur={duur} zetDuur={setDuur} maanden={maanden} zetMaanden={setMaanden} tot={tot} zetTot={setTot} start={start} zonderEinde />}
      {nieuw.length > 0 && <div><span className={LBL}>Factuurdagen</span><Dagen datums={nieuw} meer={metEinde && (!eind || shiftYM(start, nieuw.length - 1) < eind)} /></div>}
    </Kader>
  )
}
