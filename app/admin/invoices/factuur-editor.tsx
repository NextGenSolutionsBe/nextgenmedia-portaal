'use client'

import { KaartTabel } from '@/components/ui/kaart-tabel'

import { GetalInvoer } from '@/components/ui/getal-invoer'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import { X, Plus, Trash2, Copy, ArrowUp, ArrowDown, Loader2, Save, Send, Ban, RotateCcw, Wallet, History, AlertTriangle, ExternalLink, Sparkles, CheckCircle2 } from 'lucide-react'
import { KilometerCheck } from './kilometer-check'
import { InterneKostCheck } from './interne-kost'
import { SlimInvullen } from './slim-invullen'
import { useMagModule } from '@/components/admin/mijn-modules'
import { formatEuro } from '@/lib/utils'
import { DEFAULT_VAT } from '@/lib/invoices'
import { factuurdagVan, reeksLijnen } from '@/lib/facturatie/reeks'
import { dagBrussel, vandaagBrussel } from '@/lib/facturatie/planner-model'
import { nieuweSleutel } from '@/lib/deelstappen'
import { heeftKilometers, berekenTotalen, berekenRegel, nieuweRegel, hernummer, samengevoegdeRegels, regelZonderNaam, verplaatsRegel, dupliceerRegel, verwijderRegel, getal, EENHEDEN, type FactuurRegel } from '@/lib/facturen/regels'
import { VERZENDSTATUS, KIESBARE_STATUSSEN, redenVerplicht, normaliseerVerzendstatus, type Verzendstatus, type Betaalstatus } from '@/lib/facturen/status'
import { Bevestig, INP } from '@/app/admin/instellingen/ui'
import { KostenEnWinstDialoog, KostenSamenvatting } from './kosten-en-winst'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'
import { isBtwVerlegd, regelsVerlegd } from '@/lib/facturen/btw-klant'

/**
 * De factuureditor: één venster voor een nieuwe én een bestaande factuur, vanuit
 * de Facturen-module, de planner én het contractdetail. Alles gaat via
 * /api/admin/invoices/[id] (bestaand) of /api/admin/invoices {action:'aanmaken'}
 * (nieuw) — één bron, dus overal dezelfde cijfers.
 */

type Klant = { id: string; naam: string; btw?: string | null; land?: string | null }
type ContractOptie = { id: string; titel: string; status: string; label: string; client_id: string | null; bestelbon?: string | null }
type Wijziging = { id: number; actie: string; veld: string | null; oud: string | null; nieuw: string | null; reden: string | null; actor_email: string | null; created_at: string }
type Factuur = {
  id: string; client_id: string | null; contract_id: string | null; service_slug: string | null; invoice_date: string; due_date: string | null; periode: string | null; verantwoordelijke?: string | null; sent_by_email?: string | null
  description: string | null; reference: string | null; note: string | null; currency: string | null; vat_pct: number; payment_term_days: number | null
  klant_referentie?: string | null
  amount_excl: number; amount_incl: number; status: string; verzendstatus: Verzendstatus; betaalstatus_afgeleid: Betaalstatus | null; betaald_bedrag: number; betaald_op: string | null
  sent_at: string | null; status_reden: string | null; contract_bedrag_excl: number | null; klant_naam: string | null; contract_titel: string | null; magInhoud: boolean
  voorstel: { volgnr: number; aantal: number } | null
}

export type EditorProps = {
  invoiceId?: string | null
  standaard?: { invoice_date?: string; client_id?: string | null; contract_id?: string | null; description?: string | null }
  onClose: () => void
  onSaved?: (id: string) => void
}

const dag = (s: string | null | undefined) => (s ? String(s).slice(0, 10) : '')
const plusDagen = (d: string, n: number) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
/** De kop van een bewaarde factuur zoals de velden ze tonen, en zoals ze naar de server gaat. */
const kopVan = (inv: Factuur) => ({ invoice_date: dag(inv.invoice_date), due_date: dag(inv.due_date), payment_term_days: inv.payment_term_days === null || inv.payment_term_days === undefined ? '' : String(inv.payment_term_days), periode: inv.periode ?? '', client_id: inv.client_id ?? '', contract_id: inv.contract_id ?? '', description: inv.description ?? '', reference: inv.reference ?? '', currency: inv.currency ?? 'EUR', note: inv.note ?? '', vat_pct: String(inv.vat_pct ?? DEFAULT_VAT), verantwoordelijke: inv.verantwoordelijke ?? '', klant_referentie: inv.klant_referentie ?? '' })
const naarServer = (k: ReturnType<typeof kopVan>) => ({ ...k, client_id: k.client_id || null, contract_id: k.contract_id || null, payment_term_days: k.payment_term_days === '' ? null : getal(k.payment_term_days, 30) })
const ACTIE_LABEL: Record<string, string> = { aangemaakt: 'Aangemaakt', bevestigd: 'Bevestigd uit voorstel', aangepast: 'Aangepast', verplaatst: 'Datum verplaatst', verstuurd: 'Verstuurd', geannuleerd: 'Geannuleerd', gecrediteerd: 'Gecrediteerd', betaalstatus: 'Betaling' }
const VELD_LABEL: Record<string, string> = { invoice_date: 'factuurdatum', due_date: 'vervaldatum', periode: 'periode', reference: 'referentie', note: 'interne notitie', payment_term_days: 'betaaltermijn', client_id: 'klant', contract_id: 'contract', description: 'omschrijving', currency: 'valuta', vat_pct: 'btw-tarief', amount_excl: 'bedrag excl.', amount_incl: 'bedrag incl.', contract_bedrag_excl: 'contractueel bedrag', regels: 'factuurregels', status: 'status', betaald_bedrag: 'betaald bedrag' }

// Of een factuur betaald is, volgt de boekhouding, niet de app: verstuurd is de laatste stap.
export function StatusChip({ status, klein }: { status: Verzendstatus | string; klein?: boolean }) {
  const s = VERZENDSTATUS[status as Verzendstatus] ?? VERZENDSTATUS.te_versturen
  return <span className={`inline-flex items-center gap-1 rounded-full border px-2 ${klein ? 'py-0 text-[10px]' : 'py-0.5 text-[11px]'} font-medium whitespace-nowrap ${s.cls}`}><span className={`h-1.5 w-1.5 rounded-full ${s.stip}`} />{s.label}</span>
}

/** Factuurregels bewerken: toevoegen, aanpassen, dupliceren, verwijderen, van volgorde wisselen — met live totalen. */
export function RegelsEditor({ regels, onChange, btw, alleenLezen }: { regels: FactuurRegel[]; onChange: (r: FactuurRegel[]) => void; btw: number; alleenLezen?: boolean }) {
  const t = berekenTotalen(regels)
  const zet = (i: number, deel: Partial<FactuurRegel>) => onChange(regels.map((r, j) => (j === i ? { ...r, ...deel } : r)))
  const cel = 'w-full px-2 py-1 text-xs border border-gray-200 rounded-md bg-white disabled:bg-gray-50 disabled:text-gray-500'
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto -mx-1">
        <KaartTabel><table className="w-full text-xs min-w-[1040px]">
          <thead>
            <tr className="text-[10px] text-gray-500">
              <th className="px-1 py-1 text-left w-8">#</th><th className="px-1 py-1 text-left w-44">Artikel</th><th className="px-1 py-1 text-left min-w-[280px]">Omschrijving</th>
              <th className="px-1 py-1 text-right w-16">Aantal</th><th className="px-1 py-1 text-left w-20">Eenheid</th><th className="px-1 py-1 text-right w-24">Prijs excl.</th>
              <th className="px-1 py-1 text-right w-14">Btw %</th><th className="px-1 py-1 text-right w-16">Korting %</th>
              <th className="px-1 py-1 text-right w-24">Excl.</th><th className="px-1 py-1 text-right w-20">Btw</th><th className="px-1 py-1 text-right w-24">Incl.</th><th className="px-1 py-1 w-28" />
            </tr>
          </thead>
          <tbody>
            {regels.map((r, i) => {
              const b = berekenRegel(r)
              return (
                <tr key={`${r.id ?? 'n'}-${i}`} className="border-t border-gray-100">
                  <td className="px-1 py-1 text-gray-400">{r.volgnr}</td>
                  <td className="px-1 py-1 align-top"><textarea rows={2} className={`${cel} resize-y`} value={r.artikel} disabled={alleenLezen} onChange={(e) => zet(i, { artikel: e.target.value })} placeholder="Bv. Social media beheer" /></td>
                  <td className="px-1 py-1 align-top"><textarea rows={Math.min(10, Math.max(3, r.omschrijving.split('\n').length + 1))} className={`${cel} resize-y leading-relaxed`} value={r.omschrijving} disabled={alleenLezen} onChange={(e) => zet(i, { omschrijving: e.target.value })} placeholder="Omschrijving op de factuur: wat de klant krijgt" /></td>
                  <td className="px-1 py-1"><GetalInvoer className={`${cel} text-right`} waarde={r.aantal} min={0} disabled={alleenLezen} onWaarde={(n) => zet(i, { aantal: n })} /></td>
                  <td className="px-1 py-1"><select className={cel} value={r.eenheid} disabled={alleenLezen} onChange={(e) => zet(i, { eenheid: e.target.value })}>{[...EENHEDEN, ...(EENHEDEN.includes(r.eenheid as typeof EENHEDEN[number]) ? [] : [r.eenheid])].map((u) => <option key={u} value={u}>{u}</option>)}</select></td>
                  <td className="px-1 py-1"><GetalInvoer className={`${cel} text-right`} waarde={r.prijs_excl} disabled={alleenLezen} onWaarde={(n) => zet(i, { prijs_excl: n })} /></td>
                  <td className="px-1 py-1"><GetalInvoer className={`${cel} text-right`} waarde={r.btw_pct} leeg={btw} min={0} max={100} disabled={alleenLezen} onWaarde={(n) => zet(i, { btw_pct: n })} /></td>
                  <td className="px-1 py-1"><GetalInvoer className={`${cel} text-right`} waarde={r.korting_pct} min={0} max={100} disabled={alleenLezen} onWaarde={(n) => zet(i, { korting_pct: n })} /></td>
                  <td className="px-1 py-1 text-right tabular-nums">{formatEuro(b.excl)}</td>
                  <td className="px-1 py-1 text-right tabular-nums text-gray-500">{formatEuro(b.btw)}</td>
                  <td className="px-1 py-1 text-right tabular-nums font-medium">{formatEuro(b.incl)}</td>
                  <td className="px-1 py-1">
                    {!alleenLezen && (
                      <div className="flex items-center justify-end gap-0.5">
                        <button type="button" onClick={() => onChange(verplaatsRegel(regels, i, i - 1))} disabled={i === 0} className="h-6 w-6 rounded hover:bg-gray-100 disabled:opacity-30 flex items-center justify-center" title="Omhoog"><ArrowUp className="h-3 w-3" /></button>
                        <button type="button" onClick={() => onChange(verplaatsRegel(regels, i, i + 1))} disabled={i === regels.length - 1} className="h-6 w-6 rounded hover:bg-gray-100 disabled:opacity-30 flex items-center justify-center" title="Omlaag"><ArrowDown className="h-3 w-3" /></button>
                        <button type="button" onClick={() => onChange(dupliceerRegel(regels, i))} className="h-6 w-6 rounded hover:bg-gray-100 flex items-center justify-center" title="Dupliceren"><Copy className="h-3 w-3" /></button>
                        <button type="button" onClick={() => onChange(verwijderRegel(regels, i))} className="h-6 w-6 rounded hover:bg-red-50 text-red-500 flex items-center justify-center" title="Verwijderen"><Trash2 className="h-3 w-3" /></button>
                      </div>
                    )}
                  </td>
                </tr>
              )
            })}
            {regels.length === 0 && <tr><td colSpan={12} className="px-2 py-4 text-center text-gray-400">Nog geen factuurregels.</td></tr>}
          </tbody>
        </table></KaartTabel>
      </div>
      <div className="flex items-start justify-between gap-3 flex-wrap">
        {!alleenLezen && (
          <div className="flex gap-2 flex-wrap">
            <button type="button" onClick={() => onChange(hernummer([...regels, nieuweRegel({}, btw)]))} className="btn-secondary text-xs"><Plus className="h-3.5 w-3.5" />Factuurregel toevoegen</button>
            <span className="text-[11px] text-gray-400 self-center">Ook wat je doorrekent (kilometers, huur, drukwerk) is gewoon een regel.</span>
          </div>
        )}
        <div className="ml-auto text-xs text-right space-y-0.5 tabular-nums">
          {t.perBtw.map((p) => <div key={p.pct} className="text-gray-500">Btw {p.pct.toLocaleString('nl-BE')} %: {formatEuro(p.btw)}</div>)}
          <div className="text-sm">Totaal te factureren: <b>{formatEuro(t.excl)}</b> excl. · <b>{formatEuro(t.incl)}</b> incl.</div>
        </div>
      </div>
    </div>
  )
}

export function FactuurEditor({ invoiceId, standaard, onClose, onSaved }: EditorProps) {
  /**
   * Zodra een nieuwe factuur bewaard is, werkt dit venster verder met haar id:
   * zo kun je meteen interne kosten loggen (onderaanneming, freelancers,
   * materiaal) zonder de factuur opnieuw te moeten opzoeken.
   */
  const [id, setId] = useState<string | null>(invoiceId ?? null)
  useEffect(() => { setId(invoiceId ?? null) }, [invoiceId])
  const nieuw = !id
  // Eén sleutel per venster: een dubbelklik of een verbinding die wegviel maakt nooit een tweede factuur of reeks.
  const aanmaakSleutel = useRef(nieuweSleutel())
  const [klanten, setKlanten] = useState<Klant[]>([])
  const [contracten, setContracten] = useState<ContractOptie[]>([])
  const [factuur, setFactuur] = useState<Factuur | null>(null)
  /** Regels uit samengevoegde facturen bij het laden: de server weigert als dat intussen veranderde. */
  const samengevoegd = useRef<string[]>([])
  /** De regels die dit venster laadde of al verstuurde: staat er intussen iets anders op de factuur, dan weigert de server. */
  const geladen = useRef<FactuurRegel[]>([])
  const [wijzigingen, setWijzigingen] = useState<Wijziging[]>([])
  const [laden, setLaden] = useState(!nieuw)
  const [laadFout, setLaadFout] = useState('')
  const [bezig, setBezig] = useState<string | null>(null)
  const [vraag, setVraag] = useState<{ naar: Verzendstatus } | null>(null)
  const [kmOk, setKmOk] = useState(false)
  const [kostOk, setKostOk] = useState(false)
  const [reden, setReden] = useState('')
  const [vraagVerwijder, setVraagVerwijder] = useState(false)
  // Interne kosten (onderaanneming, materiaal, …): enkel voor ons, nooit voor de klant.
  const [kosten, setKosten] = useState(false)
  // Opgehoogd na elke kostenwijziging, zodat de samenvatting opnieuw laadt.
  const [kostenVersie, setKostenVersie] = useState(0)
  const [toonHistoriek, setToonHistoriek] = useState(false)
  const [verzendDatum, setVerzendDatum] = useState('')

  const [kop, setKop] = useState({
    invoice_date: standaard?.invoice_date ?? vandaagBrussel(), due_date: '', payment_term_days: '30', periode: '',
    client_id: standaard?.client_id ?? '', contract_id: standaard?.contract_id ?? '', description: standaard?.description ?? '', reference: '', currency: 'EUR', note: '', vat_pct: String(DEFAULT_VAT), verantwoordelijke: '',
    // Bestelbonnummer van de klant: komt vanzelf van het contract als dat er een heeft.
    klant_referentie: '',
  })
  // Slim invullen uit het contract (enkel bij een nieuwe factuur met een contract).
  // Geopend vanuit een contract: meteen het contract lezen, zoals het voorstel voor de contractwaarde.
  // Slim invullen leest het contract: enkel met Klantovereenkomsten.
  const magContract = useMagModule()('contracts')
  const [slim, setSlim] = useState(() => !invoiceId && !!standaard?.contract_id && magContract)
  // Enkel bij een nieuwe factuur: eenmalig of maandelijks doorlopend (terugkerende definitie).
  const [herhaling, setHerhaling] = useState<'eenmalig' | 'maandelijks'>('eenmalig')
  /** Het nummer waarmee de klant deze factuur al kreeg (per mail of via Peppol). */
  const [vertrokken, setVertrokken] = useState<string | null>(null)
  const [regels, setRegels] = useState<FactuurRegel[]>(() => (nieuw ? [nieuweRegel({ artikel: standaard?.description ?? '', omschrijving: standaard?.description ?? '' })] : []))
  const [origineel, setOrigineel] = useState<string>('')

  const laad = useCallback(async () => {
    setLaadFout('')
    try {
      const [k, f] = await Promise.all([
        fetch('/api/admin/invoices/keuzes', { cache: 'no-store' }).then((r) => r.json()),
        id ? fetch(`/api/admin/invoices/${id}`, { cache: 'no-store' }).then((r) => r.json()) : Promise.resolve(null),
      ])
      // Zonder de keuzes lijkt er geen klant of contract te zijn. Laden we opnieuw na een actie, dan staan ze er al.
      if (!k.error) { setKlanten(k.klanten ?? []); setContracten(k.contracten ?? []) } else if (!geladen.current.length) throw new Error(k.error)
      if (f) {
        if (f.error) throw new Error(f.error)
        setVertrokken(f.vertrokken ?? null)
        const inv = f.factuur as Factuur
        setFactuur(inv); setWijzigingen(f.wijzigingen ?? [])
        const k2 = kopVan(inv)
        setKop(k2); setRegels(f.regels ?? []); samengevoegd.current = samengevoegdeRegels(f.regels ?? []); geladen.current = f.regels ?? []; const verzonden = dagBrussel(inv.sent_at) ?? ''
        setOrigineel(JSON.stringify({ k: k2, r: f.regels ?? [], v: verzonden })); setVerzendDatum(verzonden)
      }
    } catch (e) { const m = e instanceof Error && e.name === 'Error' ? e.message : 'De verbinding viel weg.'; toast.error(m); setLaadFout(m) } finally { setLaden(false) }
  }, [id])
  useEffect(() => { laad() }, [laad])
  // Nieuwe factuur bij een contract met een bestelbon: het nummer staat er meteen op.
  useEffect(() => {
    if (!nieuw || !kop.contract_id) return
    const b = contracten.find((c) => c.id === kop.contract_id)?.bestelbon
    if (b) setKop((k) => (k.klant_referentie ? k : { ...k, klant_referentie: b }))
  }, [nieuw, kop.contract_id, contracten])

  // Een bestaande factuur die nog niet gelezen is: dan tonen we haar niet leeg, want opslaan zou de echte wissen. Een nieuwe heeft de klanten en contracten nodig.
  const nietGelezen = nieuw ? !!laadFout : !factuur
  const btw = getal(kop.vat_pct, DEFAULT_VAT)
  // Onderneming in het buitenland: geen Belgische btw (0%). Een factuur die de klant al kreeg, blijft zoals ze was.
  const verlegd = !nietGelezen && !vertrokken && (nieuw || normaliseerVerzendstatus(factuur?.status) === 'te_versturen') && isBtwVerlegd(klanten.find((k) => k.id === kop.client_id))
  /** De klant waarvoor alles op 0% staat: enkel wie daarna een andere klant kiest, krijgt het gewone tarief terug (nooit door te markeren of te versturen). */
  const verlegdVoor = useRef('')
  useEffect(() => {
    if (verlegd) { verlegdVoor.current = kop.client_id; setRegels(regelsVerlegd); setKop((k) => (getal(k.vat_pct, DEFAULT_VAT) === 0 ? k : { ...k, vat_pct: '0' })) }
    else if (verlegdVoor.current && kop.client_id && kop.client_id !== verlegdVoor.current) { verlegdVoor.current = ''; setRegels((l) => l.map((r) => (r.btw_pct === 0 ? { ...r, btw_pct: DEFAULT_VAT } : r))); setKop((k) => ({ ...k, vat_pct: String(DEFAULT_VAT) })) }
  }, [verlegd, regels, kop.vat_pct, kop.client_id])
  const totalen = useMemo(() => berekenTotalen(regels), [regels])
  const vuil = nieuw || JSON.stringify({ k: kop, r: regels, v: verzendDatum }) !== origineel
  const magInhoud = nieuw || (factuur?.magInhoud ?? false)
  const status: Verzendstatus = factuur?.verzendstatus ? (factuur.verzendstatus === 'gecrediteerd' ? 'geannuleerd' : normaliseerVerzendstatus(factuur.verzendstatus)) : 'te_versturen'
  const contractOpties = useMemo(() => contracten.filter((c) => !kop.client_id || !c.client_id || c.client_id === kop.client_id), [contracten, kop.client_id])
  const ontbreekt: string[] = []
  if (!kop.client_id) ontbreekt.push('klant')
  if (!kop.invoice_date) ontbreekt.push('factuurdatum')
  if (regels.length === 0 || totalen.excl <= 0) ontbreekt.push('minstens één regel met een bedrag')
  if (regelZonderNaam(regels)) ontbreekt.push('een naam bij elk artikel met een bedrag')

  const zetTermijn = (t: string) => setKop((k) => ({ ...k, payment_term_days: t, due_date: t && k.invoice_date ? plusDagen(k.invoice_date, Math.max(0, Math.round(getal(t, 30)))) : k.due_date }))

  const bewaar = async () => {
    if (ontbreekt.length) { toast.error(`Vul eerst in: ${ontbreekt.join(', ')}.`); return }
    setBezig('opslaan')
    geladen.current = [...geladen.current, ...regels]
    try {
      const body = { ...naarServer(kop), regels }
      // Van een bestaande factuur gaat van de kop enkel mee wat je zelf veranderde. De vervaldatum hoort bij datum en termijn, het btw-tarief bij de regels.
      const anders = factuur ? enkelGewijzigd(naarServer(kop), naarServer(kopVan(factuur))) : body
      // Volgt ze gewoon uit die twee, dan rekent de server ze uit met wat er nu bewaard staat; enkel een dag die je zelf koos gaat mee.
      const volgt = !!kop.invoice_date && !!kop.payment_term_days && kop.due_date === plusDagen(kop.invoice_date, Math.max(0, Math.round(getal(kop.payment_term_days, 30))))
      const deel = { ...anders, ...('invoice_date' in anders || 'payment_term_days' in anders ? { due_date: volgt ? undefined : body.due_date } : {}), vat_pct: body.vat_pct, regels }
      const anderVerzonden = status === 'verstuurd' && !!verzendDatum && verzendDatum !== dagBrussel(factuur?.sent_at ?? null)
      const r = nieuw
        ? (herhaling === 'maandelijks'
          ? await fetch('/api/admin/invoices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'recurring', client_id: body.client_id, contract_id: body.contract_id, start_month: kop.invoice_date.slice(0, 7), end_month: null, description: kop.description, amount_excl: totalen.excl, vat_pct: totalen.perBtw.length === 1 ? totalen.perBtw[0].pct : btw, invoice_day: factuurdagVan(kop.invoice_date), verantwoordelijke: kop.verantwoordelijke, payment_term_days: body.payment_term_days, klant_referentie: kop.klant_referentie || null, note: kop.note || null, aanmaak_sleutel: aanmaakSleutel.current, lines: reeksLijnen(regels) }) })
          : await fetch('/api/admin/invoices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'aanmaken', aanmaak_sleutel: aanmaakSleutel.current, ...body }) }))
        : await fetch(`/api/admin/invoices/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...deel, samengevoegde_regels: samengevoegd.current, geladen_regels: geladen.current, al_vertrokken: !!vertrokken || status === 'verstuurd', ...(anderVerzonden ? { sent_at: verzendDatum } : {}) }) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      if (!nieuw && j.factuur) setFactuur(j.factuur)
      if (nieuw && j.warning) toast.warning(`Niet gelukt: ${j.warning}.`)
      // Viel het antwoord van de vorige poging weg, dan stond ze er al zoals ze toen was.
      if (nieuw && j.al_opgeslagen) toast.info('De vorige poging was toch gelukt. Kijk even na of alles erop staat.')
      toast.success(nieuw ? (herhaling === 'maandelijks' ? 'Maandelijkse facturatie aangemaakt — elke maand verschijnt ze in de lijst en de planner.' : 'Factuur aangemaakt — staat in Facturen, in de planner en op het contract.') : 'Factuur opgeslagen.')
      onSaved?.(nieuw ? j.id : id!)
      if (nieuw) {
        // Maandelijkse facturatie heeft geen enkele factuur om kosten op te hangen.
        if (herhaling === 'maandelijks' || !j.id) { onClose(); return null }
        setId(String(j.id))
        return String(j.id)
      }
      await laad()
      return id
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt'); return null } finally { setBezig(null) }
  }

  /** "Kosten loggen" op een nieuwe factuur: eerst bewaren, dan het kostenvenster. */
  const bewaarEnKosten = async () => {
    const nieuwId = await bewaar()
    if (nieuwId) setKosten(true)
  }

  const zetStatus = async (naar: Verzendstatus, redenTekst?: string) => {
    if (!id) return
    setBezig(naar)
    try {
      const r = await fetch(`/api/admin/invoices/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'status', status: naar, reden: redenTekst }) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      toast.success({ verstuurd: 'Gemarkeerd als verstuurd.', te_versturen: 'Terug op te factureren.', geannuleerd: 'Factuur geannuleerd.', gecrediteerd: 'Factuur gecrediteerd.' }[naar])
      setVraag(null); setReden('')
      onSaved?.(id); await laad()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') } finally { setBezig(null) }
  }

  const verwijder = async () => {
    if (!id) return
    setBezig('verwijderen')
    try {
      const r = await fetch(`/api/admin/invoices/${id}?gezien=${status}`, { method: 'DELETE' })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      toast.success('Factuur verwijderd.')
      setVraagVerwijder(false)
      onSaved?.(id)
      onClose()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Verwijderen mislukt') } finally { setBezig(null) }
  }

  const klantNaam = klanten.find((k) => k.id === kop.client_id)?.naam ?? factuur?.klant_naam ?? '—'
  const contractTitel = contracten.find((c) => c.id === kop.contract_id)?.titel ?? factuur?.contract_titel ?? null

  return (
    <div className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center p-0 sm:p-6 bg-black/40" role="dialog" aria-modal="true">
      <div className="bg-white sm:rounded-2xl shadow-xl w-full max-w-5xl h-dvh sm:h-auto max-h-dvh sm:max-h-[94dvh] flex flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-gray-100">
          <div className="min-w-0">
            <div className="text-[11px] text-gray-400">{nieuw ? 'Nieuwe factuur' : `Factuur F-${id!.slice(0, 8).toUpperCase()}`}</div>
            <h3 className="font-semibold text-gray-900 truncate">{klantNaam}{contractTitel ? ` · ${contractTitel}` : ''}</h3>
            {!nieuw && factuur && (
              <div className="flex items-center gap-2 mt-1 flex-wrap text-xs text-gray-500">
                <StatusChip status={status} />
                {factuur.sent_at && <span>verstuurd op {(dagBrussel(factuur.sent_at) ?? '').split('-').reverse().join('/')}{factuur.sent_by_email ? ` door ${factuur.sent_by_email.split('@')[0]}` : ''}</span>}
                {factuur.status_reden && <span className="text-red-700">reden: {factuur.status_reden}</span>}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!nieuw && factuur?.contract_id && <Link href={`/admin/contracts/${factuur.contract_id}`} className="btn-secondary text-xs"><ExternalLink className="h-3.5 w-3.5" />Contract</Link>}
            <button type="button" onClick={onClose} className="h-8 w-8 flex items-center justify-center rounded-lg hover:bg-gray-100" aria-label="Sluiten"><X className="h-4 w-4" /></button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {laden ? <div className="py-12 text-center text-gray-400"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></div> : nietGelezen && laadFout ? (
            <div className="py-12 text-center text-sm text-gray-600 space-y-3">
              <p>Deze factuur kon niet geladen worden. {laadFout}</p>
              <button type="button" onClick={() => { setLaden(true); laad() }} className="btn-secondary text-sm"><RotateCcw className="h-4 w-4" />Opnieuw proberen</button>
            </div>
          ) : (
            // Op slot zolang we bewaren en opnieuw laden: wat je dan nog zou typen, zou verdwijnen.
            <fieldset disabled={!!bezig || nietGelezen} className="space-y-5 min-w-0">
              {false && (
                <div className="rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-900 flex gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>Deze factuur is {VERZENDSTATUS[status].label.toLowerCase()}.</div>
                </div>
              )}
              {!nieuw && vertrokken && <div className="rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-900">Deze factuur is al verstuurd als {vertrokken}. Klant, artikelen, bedrag en btw liggen vast; enkel de rest kan je nog aanpassen. Klopt er iets niet, dan heb je een creditnota en een nieuwe factuur nodig.</div>}
              {!nieuw && status === 'verstuurd' && !vertrokken && <div className="rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-900">Deze factuur is al verstuurd. Je kunt alles nog aanpassen; vergeet niet dezelfde wijziging in de boekhouding door te voeren. Elke wijziging komt in de historiek.</div>}
              {ontbreekt.length > 0 && <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Nog in te vullen: {ontbreekt.join(', ')}.</div>}

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div><label className="block text-xs font-medium text-gray-600 mb-1">Geplande factuurdatum</label><input type="date" className={INP} value={kop.invoice_date} onChange={(e) => setKop((k) => ({ ...k, invoice_date: e.target.value, due_date: k.payment_term_days && e.target.value ? plusDagen(e.target.value, Math.max(0, Math.round(getal(k.payment_term_days, 30)))) : k.due_date }))} /></div>
                <div><label className="block text-xs font-medium text-gray-600 mb-1">Betaaltermijn (dagen)</label><input className={INP} inputMode="numeric" value={kop.payment_term_days} onChange={(e) => zetTermijn(e.target.value)} placeholder="30" /></div>
                <div><label className="block text-xs font-medium text-gray-600 mb-1">Vervaldatum</label><input type="date" className={INP} value={kop.due_date} onChange={(e) => setKop((k) => ({ ...k, due_date: e.target.value }))} /></div>
                <div><label className="block text-xs font-medium text-gray-600 mb-1">Factuurperiode</label><input className={INP} value={kop.periode} onChange={(e) => setKop((k) => ({ ...k, periode: e.target.value }))} placeholder="bv. 2026-09 of Q4 2026" /></div>
                <div className="col-span-2"><label className="block text-xs font-medium text-gray-600 mb-1">Klant</label>
                  <select className={INP} value={kop.client_id} onChange={(e) => setKop((k) => ({ ...k, client_id: e.target.value }))}><option value="">— Kies klant —</option>{klanten.map((k) => <option key={k.id} value={k.id}>{k.naam}</option>)}</select>
                </div>
                <div className="col-span-2"><label className="block text-xs font-medium text-gray-600 mb-1">Contract of project <span className="text-gray-400">— optioneel</span></label>
                  <select className={INP} value={kop.contract_id} onChange={(e) => {
                    const c = contracten.find((x) => x.id === e.target.value)
                    setKop((k) => ({ ...k, contract_id: e.target.value, client_id: k.client_id || c?.client_id || '', klant_referentie: k.klant_referentie || c?.bestelbon || '' }))
                  }}><option value="">— Losse factuur, geen contract —</option>{contractOpties.map((c) => <option key={c.id} value={c.id}>{c.titel} · {c.label}</option>)}</select>
                  {nieuw && kop.contract_id && !slim && magContract && (
                    <button type="button" onClick={() => setSlim(true)} className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-violet-700 hover:text-violet-900">
                      <Sparkles className="h-3.5 w-3.5" />Slim invullen uit het contract
                    </button>
                  )}
                </div>
                <div className="col-span-2 md:col-span-4"><label className="block text-xs font-medium text-gray-600 mb-1">Omschrijving</label><textarea rows={2} className={`${INP} leading-relaxed`} value={kop.description} onChange={(e) => setKop((k) => ({ ...k, description: e.target.value }))} placeholder="Wat staat er bovenaan de factuur?" /></div>
                <div><label className="block text-xs font-medium text-gray-600 mb-1">Bestelbonnummer</label><input className={INP} value={kop.klant_referentie} onChange={(e) => setKop((k) => ({ ...k, klant_referentie: e.target.value }))} placeholder="Van de klant, als er een is" /></div>
                <div><label className="block text-xs font-medium text-gray-600 mb-1">Referentie</label><input className={INP} value={kop.reference} onChange={(e) => setKop((k) => ({ ...k, reference: e.target.value }))} placeholder="Kenmerk klant" /></div>
                <div><label className="block text-xs font-medium text-gray-600 mb-1">Verantwoordelijke</label><input className={INP} list="ngm-verantwoordelijken" value={kop.verantwoordelijke} onChange={(e) => setKop((k) => ({ ...k, verantwoordelijke: e.target.value }))} placeholder="Bv. Bram Reinquin" /><datalist id="ngm-verantwoordelijken"><option value="Bram Reinquin" /><option value="Marco Castermans" /></datalist></div>
                {nieuw && (
                  <div><label className="block text-xs font-medium text-gray-600 mb-1">Herhaling</label>
                    <select className={INP} value={herhaling} onChange={(e) => setHerhaling(e.target.value as 'eenmalig' | 'maandelijks')}><option value="eenmalig">Eenmalig</option><option value="maandelijks">Maandelijks, doorlopend</option></select>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <div><label className="block text-xs font-medium text-gray-600 mb-1">Valuta</label><input className={INP} value={kop.currency} onChange={(e) => setKop((k) => ({ ...k, currency: e.target.value.toUpperCase().slice(0, 3) }))} /></div>
                  <div><label className="block text-xs font-medium text-gray-600 mb-1">Std. btw %</label><input className={INP} inputMode="decimal" value={kop.vat_pct} onChange={(e) => setKop((k) => ({ ...k, vat_pct: e.target.value }))} /></div>
                </div>
              </div>

              {slim && kop.contract_id && (
                <SlimInvullen contractId={kop.contract_id} onSluit={() => setSlim(false)}
                  onInvullen={(f, extra) => {
                    setKop((k) => ({
                      ...k, invoice_date: f.datum, due_date: k.payment_term_days ? plusDagen(f.datum, Math.max(0, Math.round(getal(k.payment_term_days, 30)))) : k.due_date,
                      periode: f.periode, description: f.titel, vat_pct: String(f.btw), client_id: k.client_id || extra.klantId || '', klant_referentie: k.klant_referentie || extra.bestelbon || '',
                    }))
                    setRegels([nieuweRegel({ artikel: f.titel, omschrijving: f.omschrijving, aantal: 1, eenheid: f.eenheid, prijs_excl: f.bedrag, btw_pct: f.btw }, f.btw)])
                    setSlim(false)
                    toast.success('Ingevuld uit het contract. Kijk het na en bewaar.')
                  }}
                  onToegevoegd={(n) => { if (n) { onSaved?.(''); onClose() } }} />
              )}

              <div>
                <div className="text-[11px] font-medium text-gray-400 mb-2">Factuurregels</div>
                <RegelsEditor regels={regels} onChange={setRegels} btw={btw} alleenLezen={false} />
              </div>

              <div><label className="block text-xs font-medium text-gray-600 mb-1">Interne notitie <span className="text-gray-400">— niet voor de klant</span></label><textarea rows={2} className={INP} value={kop.note} onChange={(e) => setKop((k) => ({ ...k, note: e.target.value }))} /></div>

              {!nieuw && id && <KostenSamenvatting invoiceId={id} versie={kostenVersie} onOpen={() => setKosten(true)} />}

              {!nieuw && factuur && (
                <div className="rounded-xl border border-gray-200 p-3 space-y-2">
                  <div className="text-[11px] font-medium text-gray-400">Status</div>
                  <div className="flex flex-wrap items-end gap-2">
                    <div>
                      <label className="block text-[11px] text-gray-500 mb-1">Status</label>
                      <select className={`${INP} w-48`} value={status} disabled={!!bezig} onChange={(e) => { const naar = e.target.value as Verzendstatus; if (naar === status) return; if (vuil) { toast.error('Sla eerst je wijzigingen op.'); return } if (naar === 'verstuurd') { setKmOk(false); setVraag({ naar }) } else if (redenVerplicht(naar)) setVraag({ naar }); else zetStatus(naar) }}>
                        {KIESBARE_STATUSSEN.map((k) => <option key={k} value={k}>{VERZENDSTATUS[k].label}</option>)}
                      </select>
                    </div>
                    {status === 'verstuurd' && (
                      <div>
                        <label className="block text-[11px] text-gray-500 mb-1">Werkelijke verzenddatum</label>
                        <input type="date" className={`${INP} w-44`} value={verzendDatum} onChange={(e) => setVerzendDatum(e.target.value)} />
                      </div>
                    )}
                    {bezig && bezig !== 'opslaan' && <Loader2 className="h-4 w-4 animate-spin text-gray-400 mb-2.5" />}
                  </div>
                  {status === 'verstuurd' && factuur.sent_by_email && <p className="text-[11px] text-gray-500">Als verstuurd gemarkeerd door {factuur.sent_by_email.split('@')[0]}.</p>}
                </div>
              )}

              {!nieuw && (
                <div>
                  <button type="button" onClick={() => setToonHistoriek((v) => !v)} className="text-xs text-gray-600 inline-flex items-center gap-1.5 hover:text-black"><History className="h-3.5 w-3.5" />Wijzigingshistoriek ({wijzigingen.length}){toonHistoriek ? ' ▲' : ' ▼'}</button>
                  {toonHistoriek && (
                    <ul className="mt-2 divide-y divide-gray-50 text-xs max-h-56 overflow-y-auto rounded-lg border border-gray-100">
                      {wijzigingen.length === 0 && <li className="px-3 py-2 text-gray-400">Nog geen wijzigingen geregistreerd.</li>}
                      {wijzigingen.map((w) => (
                        <li key={w.id} className="px-3 py-1.5 flex flex-wrap gap-x-2">
                          <span className="text-gray-400 tabular-nums">{new Date(w.created_at).toLocaleString('nl-BE', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' })}</span>
                          <span className="font-medium">{ACTIE_LABEL[w.actie] ?? w.actie}</span>
                          {w.veld && <span className="text-gray-600">{VELD_LABEL[w.veld] ?? w.veld}: <s className="text-gray-400">{w.oud || '—'}</s> → {w.nieuw || '—'}</span>}
                          {!w.veld && w.nieuw && <span className="text-gray-600">{w.nieuw}</span>}
                          {w.reden && <span className="text-gray-500">({w.reden})</span>}
                          {w.actor_email && <span className="text-gray-400 ml-auto">{w.actor_email.split('@')[0]}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </fieldset>
          )}
        </div>

        <div className="px-5 py-3 border-t border-gray-100 flex items-center gap-2 flex-wrap bg-gray-50/60">
          <div className="text-xs text-gray-600 mr-auto tabular-nums">{!nietGelezen && <>Totaal: <b>{formatEuro(totalen.excl)}</b> excl. · <b>{formatEuro(totalen.incl)}</b> incl. btw{totalen.extra.excl > 0 && <> · waarvan {formatEuro(totalen.extra.excl)} extra kosten</>}</>}</div>
          {!nieuw && factuur && (
            <button type="button" onClick={() => setVraagVerwijder(true)} disabled={!!bezig} className="btn-secondary text-sm text-red-600 hover:border-red-300" title="De factuur definitief verwijderen">
              <Trash2 className="h-4 w-4" />Verwijderen
            </button>
          )}
          <button type="button" onClick={onClose} className="btn-secondary text-sm">Sluiten</button>
          {nieuw && herhaling !== 'maandelijks' && (
            <button type="button" onClick={bewaarEnKosten} disabled={!!bezig} className="btn-secondary text-sm" title="Bewaart de factuur en opent meteen de interne kosten (onderaanneming, materiaal…)">
              <Wallet className="h-4 w-4" />Aanmaken en kosten loggen
            </button>
          )}
          <button type="button" onClick={bewaar} disabled={!!bezig || nietGelezen || (!nieuw && !vuil)} className="btn-primary text-sm">{bezig === 'opslaan' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{nieuw ? (herhaling === 'maandelijks' ? 'Maandelijkse facturatie aanmaken' : 'Factuur aanmaken (te factureren)') : 'Opslaan'}</button>
        </div>
      </div>

      {kosten && id && (
        <KostenEnWinstDialoog
          factuur={{ invoice_id: id }}
          titel={`${klantNaam} · ${dag(factuur?.invoice_date ?? kop.invoice_date).split('-').reverse().join('/')} · ${formatEuro(factuur?.amount_excl ?? totalen.excl)} excl. btw${(factuur?.description ?? kop.description) ? ` · ${factuur?.description ?? kop.description}` : ''}`}
          clientId={factuur?.client_id ?? (kop.client_id || null)}
          onClose={() => setKosten(false)} nietBewaard={vuil}
          // Kwam er enkel een kost bij, dan blijft staan wat je al typte en nog niet bewaarde.
          onChanged={(regelsAnders) => { onSaved?.(id!); setKostenVersie((v) => v + 1); if (regelsAnders || !vuil) laad() }}
        />
      )}
      {vraagVerwijder && factuur && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/30">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5 space-y-3">
            <h4 className="font-semibold">Factuur definitief verwijderen</h4>
            <p className="text-sm text-gray-600">
              Je verwijdert <b>{factuur.reference ? `${factuur.reference} · ` : ''}{klantNaam}</b> van {dag(factuur.invoice_date).split('-').reverse().join('/')} ({formatEuro(factuur.amount_incl)} incl. btw).
              De factuurregels en de wijzigingshistoriek gaan mee. Dit kan niet ongedaan gemaakt worden.
            </p>
            <p className="text-xs text-gray-500">Wil je ze enkel uit de planning halen? Zet de status dan op <b>Geannuleerd</b>; de factuur blijft dan bestaan.</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setVraagVerwijder(false)} className="btn-secondary text-sm" disabled={!!bezig}>Annuleren</button>
              <button type="button" onClick={verwijder} disabled={!!bezig} className="btn-primary text-sm bg-red-600 hover:bg-red-700 text-white border-red-600">
                {bezig === 'verwijderen' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}Definitief verwijderen
              </button>
            </div>
          </div>
        </div>
      )}
      {vraag?.naar === 'verstuurd' && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/30">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5 space-y-3">
            <h4 className="font-semibold">Markeren als verstuurd</h4>
            <KilometerCheck aan={kmOk} onChange={setKmOk} heeftKm={heeftKilometers(regels)} />
            {id ? <InterneKostCheck momentId={`inv:${id}`} onStatus={setKostOk} /> : null}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setVraag(null)} className="btn-secondary text-sm">Terug</button>
              <button type="button" disabled={!!bezig || !kmOk || (!!id && !kostOk)} onClick={() => zetStatus('verstuurd')} className="btn-primary text-sm bg-[#166534] hover:bg-[#14532d] text-white border-[#166534]">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}Markeren als verstuurd</button>
            </div>
          </div>
        </div>
      )}
      {vraag && vraag.naar !== 'verstuurd' && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/30">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5 space-y-3">
            <h4 className="font-semibold">{vraag.naar === 'gecrediteerd' ? 'Factuur crediteren' : 'Factuur annuleren'}</h4>
            <p className="text-sm text-gray-600">{vraag.naar === 'gecrediteerd' ? 'De factuur wordt als geheel gecrediteerd gemarkeerd en telt nergens meer mee als te ontvangen omzet.' : 'De factuur hoeft niet meer verstuurd te worden en telt niet meer mee als te versturen omzet.'} Geef een reden op; die komt in de historiek.</p>
            {vertrokken && <p className="text-sm text-amber-800">De klant heeft deze factuur al ({vertrokken}). Annuleren in de app volstaat niet: er moet een creditnota naar de klant en naar de boekhouding. Die maak je bij de factuur zelf, met de knop Creditnota maken.</p>}
            <textarea rows={3} className={INP} value={reden} onChange={(e) => setReden(e.target.value)} placeholder="Reden…" autoFocus />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setVraag(null); setReden('') }} className="btn-secondary text-sm">Terug</button>
              <button type="button" disabled={!!bezig || (redenVerplicht(vraag.naar) && !reden.trim())} onClick={() => zetStatus(vraag.naar, reden.trim())} className="btn-primary text-sm bg-red-600 hover:bg-red-700 text-white border-red-600">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{vraag.naar === 'gecrediteerd' ? 'Crediteren' : 'Annuleren'}</button>
            </div>
          </div>
        </div>
      )}
      {/* Bevestig wordt hergebruikt door andere schermen; hier niet nodig maar behouden voor consistente import. */}
      {false && <Bevestig titel="" tekst="" onBevestig={() => {}} onAnnuleer={() => {}} />}
    </div>
  )
}
