'use client'

import { zekerWeten } from '@/lib/bevestig'
import { KaartTabel } from '@/components/ui/kaart-tabel'

import { useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import Link from 'next/link'
import {
  Loader2, Plus, X, Trash2, Pencil, Rocket, Users, Layers, Briefcase, Settings2, CalendarRange, AlertTriangle, Archive,
  Link2, Receipt, ExternalLink, Ban, Undo2, ChevronDown, ChevronRight, Scissors, Unlink,
} from 'lucide-react'
import { formatEuro, formatDate } from '@/lib/utils'
import { dagBrussel, vandaagBrussel } from '@/lib/facturatie/planner-model'
import { ExportKnop } from '@/components/admin/export-knop'
import { vestingWerkmap } from '@/lib/excel/rapporten/vesting'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { leesGetal, getalAlsInvoer } from '@/lib/getal'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'
import { Bevestig } from '@/app/admin/instellingen/ui'
import { zoekVeld } from '@/lib/zoekveld'
import { teBeoordelen, type KandidaatContract } from '@/lib/vesting-snel'
import { naarContract } from '@/lib/vesting-rijen'
import { PrijsToevoegen, TeBeoordelen } from './prijs-toevoegen'
import {
  berekenVesting, leadInfo, leesInstellingen, pct, totaalwaarde, duurUitData, toerekeningsfactor, vastBedragVan, wamSchema,
  STATUS_LABEL, ERKENNING_LABEL, JAAR_LABEL, DIENSTEN, FREQUENTIES, TERMIJN_LABEL,
  type Contract, type WamRij, type WamKost, type WamTermijn, type WamRijBerekend, type TermijnStatus, type Frequentie,
  type ContractBerekend, type ContractStatus, type Erkenning, type VestingInstellingen,
  type ContractTermijn, type ContractTermijnBerekend, type GekoppeldeFactuur,
} from '@/lib/vesting'

/** Een contract uit de Contractenmodule, zoals de picker het toont. */
type ModuleContract = { id: string; titel: string; status: string; client_id: string | null; klant: string | null; start_date: string | null; end_date: string | null; signed_at: string | null; service_slug: string | null; waarde: number | null }
/** closer/setter = 'Klant van' en 'Appointment gezet door' uit het klantenbestand. */
type Klant = { id: string; naam: string; closer?: string | null; setter?: string | null }

const TERMIJN_STIJL: Record<TermijnStatus, string> = {
  gepland: 'bg-gray-100 text-gray-700', gefactureerd: 'bg-blue-100 text-blue-800', betaald: 'bg-green-100 text-green-800', geannuleerd: 'bg-red-100 text-red-700',
}
type Keuze = 'gepland' | 'gefactureerd' | 'betaald'
const KEUZES: { k: Keuze; aan: string }[] = [
  { k: 'gepland', aan: 'bg-gray-700 text-white' },
  { k: 'gefactureerd', aan: 'bg-blue-600 text-white' },
  { k: 'betaald', aan: 'bg-green-700 text-white' },
]
/** Eén vaste keuze per factuur: Te factureren · Gefactureerd · Betaald. Eén klik, altijd op dezelfde plek. */
function StatusKeuze({ huidig, bezig, onKies, uit }: { huidig: TermijnStatus; bezig: boolean; onKies: (s: Keuze) => void; uit?: Partial<Record<Keuze, string>> }) {
  return (
    <div className="inline-flex rounded-lg border border-gray-200 overflow-hidden" role="group" aria-label="Status van de factuur">
      {KEUZES.map(({ k, aan }) => {
        const actief = huidig === k
        const reden = uit?.[k]
        return (
          <button key={k} type="button" aria-pressed={actief} title={reden} disabled={bezig || actief || !!reden} onClick={() => onKies(k)}
            className={`px-2 py-1 text-[11px] font-medium whitespace-nowrap border-l first:border-l-0 border-gray-200 transition-colors ${actief ? aan : 'bg-white text-gray-600 hover:bg-gray-50'} ${reden ? 'opacity-40 cursor-not-allowed' : actief ? 'cursor-default' : ''} ${bezig && !actief ? 'opacity-60' : ''}`}>
            {TERMIJN_LABEL[k]}
          </button>
        )
      })}
    </div>
  )
}

const CONTRACT_STATUS_LABEL: Record<string, string> = { draft: 'Concept', sent: 'Verstuurd', viewed: 'Bekeken', signed: 'Ondertekend' }

type Tab = 'overzicht' | 'contracten' | 'wam' | 'jaren' | 'instellingen'

const n = (v: unknown): number | null => { if (v === null || v === undefined || v === '') return null; const x = Number(v); return Number.isFinite(x) ? x : null }
const d = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null)

/** Databankrijen (tekstgetallen, nulls) naar de types van de rekenkern. Contracten: naarContract, gedeeld met het overzicht. */
function naarWam(r: Record<string, unknown>): WamRij {
  const freq = FREQUENTIES.find((f) => f.key === r.frequentie)?.key ?? null
  return {
    id: String(r.id), nr: String(r.nr ?? ''), klant: String(r.klant ?? ''),
    client_id: (r.client_id as string | null) ?? null,
    contract_id: (r.contract_id as string | null) ?? null,
    contractwaarde: n(r.contractwaarde) ?? 0, netto_ontvangen: n(r.netto_ontvangen) ?? 0,
    status: (['actief', 'voltooid', 'stopgezet', 'niet_betaler'].includes(String(r.status)) ? r.status : 'actief') as ContractStatus,
    betalingen_op_schema: r.betalingen_op_schema !== false, notitie: (r.notitie as string | null) ?? null,
    start_datum: d(r.start_datum), contract_maanden: n(r.contract_maanden), bedrag_per_factuur: n(r.bedrag_per_factuur),
    frequentie: freq, btw_pct: n(r.btw_pct) ?? 21, omschrijving: (r.omschrijving as string | null) ?? null,
  }
}
function naarTermijn(r: Record<string, unknown>): WamTermijn {
  return {
    id: String(r.id), wam_id: String(r.wam_id), volgnr: n(r.volgnr) ?? 0, periode: String(r.periode ?? '').slice(0, 7),
    factuurdatum: d(r.factuurdatum) ?? '', bedrag_excl: n(r.bedrag_excl) ?? 0, btw_pct: n(r.btw_pct) ?? 21,
    status: (['gepland', 'gefactureerd', 'betaald', 'geannuleerd'].includes(String(r.status)) ? r.status : 'gepland') as TermijnStatus,
    betaald_op: d(r.betaald_op), invoice_id: (r.invoice_id as string | null) ?? null,
    clickup_task_id: (r.clickup_task_id as string | null) ?? null, notitie: (r.notitie as string | null) ?? null,
  }
}
function naarContractTermijn(r: Record<string, unknown>): ContractTermijn {
  return {
    id: String(r.id), contract_id: String(r.contract_id), volgnr: n(r.volgnr) ?? 0, periode: String(r.periode ?? '').slice(0, 7),
    factuurdatum: d(r.factuurdatum) ?? '', bedrag_excl: n(r.bedrag_excl) ?? 0, btw_pct: n(r.btw_pct) ?? 21,
    status: (['gepland', 'gefactureerd', 'betaald', 'geannuleerd'].includes(String(r.status)) ? r.status : 'gepland') as TermijnStatus,
    betaald_op: d(r.betaald_op), invoice_id: (r.invoice_id as string | null) ?? null,
    in_contract: r.in_contract !== false, notitie: (r.notitie as string | null) ?? null,
  }
}
function naarModuleContract(r: Record<string, unknown>): ModuleContract {
  const c = r.clients as { company_name?: string | null } | { company_name?: string | null }[] | null | undefined
  const klant = Array.isArray(c) ? (c[0]?.company_name ?? null) : (c?.company_name ?? null)
  return {
    id: String(r.id), titel: String(r.title ?? 'Contract'), status: String(r.status ?? 'draft'),
    client_id: (r.client_id as string | null) ?? null, klant: klant ?? null,
    start_date: d(r.start_date), end_date: d(r.end_date), signed_at: dagBrussel(r.signed_at), service_slug: (r.service_slug as string | null) ?? null,
    waarde: n(r.contract_waarde_excl),
  }
}
function naarKost(r: Record<string, unknown>): WamKost {
  return { id: String(r.id), datum: d(r.datum), omschrijving: String(r.omschrijving ?? ''), bedrag: n(r.bedrag) ?? 0 }
}

const ERKENNING_STIJL: Record<Erkenning, string> = {
  voorlopig: 'bg-amber-100 text-amber-800', definitief: 'bg-green-100 text-green-800',
  uitgesloten: 'bg-red-100 text-red-700', onvolledig: 'bg-gray-100 text-gray-600',
}

export function VestingClient({ instellingenRij, contractRijen, wamRijen, kostRijen, oudeRegistraties, termijnRijen = [], moduleContracten = [], klanten = [], contractTermijnRijen = [], facturen = [], nietMeetellen = [], wamGekoppeld = [] }: {
  /** Getekende contracten die bewust niet meetellen. */
  nietMeetellen?: string[]
  /** Contracten die al aan een WAM-klant hangen. */
  wamGekoppeld?: string[]
  contractTermijnRijen?: Record<string, unknown>[]
  facturen?: GekoppeldeFactuur[]
  instellingenRij: Record<string, unknown> | null
  contractRijen: Record<string, unknown>[]
  wamRijen: Record<string, unknown>[]
  kostRijen: Record<string, unknown>[]
  oudeRegistraties: Record<string, unknown>[]
  termijnRijen?: Record<string, unknown>[]
  moduleContracten?: Record<string, unknown>[]
  klanten?: Klant[]
}) {
  const router = useRouter()
  const [tab, setTab] = useState<Tab>('overzicht')
  const [contractDialoog, setContractDialoog] = useState<Contract | 'nieuw' | null>(null)
  const [prijsDialoog, setPrijsDialoog] = useState<KandidaatContract | 'nieuw' | null>(null)
  const [wamDialoog, setWamDialoog] = useState<WamRij | 'nieuw' | null>(null)
  const [kostDialoog, setKostDialoog] = useState<WamKost | 'nieuw' | null>(null)
  const [openWam, setOpenWam] = useState<string | null>(null)
  const [openContract, setOpenContract] = useState<string | null>(null)
  const [extraTermijn, setExtraTermijn] = useState<WamRij | null>(null)
  const [koppelVoor, setKoppelVoor] = useState<{ resource: 'contract' | 'wam'; id: string; titel: string; huidig: string | null; client_id: string | null } | null>(null)
  const [teVerwijderen, setTeVerwijderen] = useState<{ resource: 'contract' | 'wam' | 'kost'; id: string; naam: string; gevolgen: string } | null>(null)
  const [verwijderBezig, setVerwijderBezig] = useState(false)
  const [, startVerversen] = useTransition()

  const inst = useMemo(() => leesInstellingen(instellingenRij), [instellingenRij])
  const contracten = useMemo(() => contractRijen.map(naarContract), [contractRijen])
  const wam = useMemo(() => wamRijen.map(naarWam), [wamRijen])
  const kosten = useMemo(() => kostRijen.map(naarKost), [kostRijen])
  const termijnen = useMemo(() => termijnRijen.map(naarTermijn), [termijnRijen])
  const module = useMemo(() => moduleContracten.map(naarModuleContract), [moduleContracten])
  const modulePerId = useMemo(() => new Map(module.map((m) => [m.id, m])), [module])
  const contractTermijnen = useMemo(() => contractTermijnRijen.map(naarContractTermijn), [contractTermijnRijen])
  // Getekend in Contracten/Projecten maar nog niet in Vesting (en niet afgewezen).
  const kandidaten = useMemo(() => teBeoordelen(
    module.map((m) => ({ id: m.id, titel: m.titel, status: m.status, client_id: m.client_id, klant: m.klant, signed_at: m.signed_at, start_date: m.start_date, waarde: m.waarde })),
    new Set([...contracten.map((c) => c.contract_id).filter((x): x is string => !!x), ...wamGekoppeld]),
    new Set(nietMeetellen),
  ), [module, contracten, wamGekoppeld, nietMeetellen])
  const v = useMemo(() => berekenVesting(contracten, wam, kosten, inst, termijnen, contractTermijnen, facturen), [contracten, wam, kosten, inst, termijnen, contractTermijnen, facturen])

  // Verwijderen gaat altijd via een bevestiging die zegt wat er gebeurt.
  const GEVOLGEN: Record<'contract' | 'wam' | 'kost', string> = {
    contract: 'Het vestingcontract verdwijnt uit de berekening. Marco\'s aandeel en de goedkope schijf worden herberekend voor alle contracten die erna ondertekend zijn. Het contract in de Contractenmodule en de facturen blijven bestaan. Wil je de historiek bewaren, zet de status dan op "Vroegtijdig stopgezet" in plaats van te verwijderen.',
    wam: 'De WAM-klant en al zijn geplande termijnen verdwijnen; de historiek telt niet meer mee voor het WAM-aandeel. Een WAM-klant met facturen kan niet verwijderd worden — zet die op stopgezet.',
    kost: 'De kost telt niet meer als aftrek bij WAM; het netto meetellende bedrag en het WAM-aandeel worden herberekend.',
  }
  const verwijder = (resource: 'contract' | 'wam' | 'kost', id: string, naam: string) =>
    setTeVerwijderen({ resource, id, naam, gevolgen: GEVOLGEN[resource] })
  const bevestigVerwijderen = async () => {
    if (!teVerwijderen) return
    setVerwijderBezig(true)
    try {
      const r = await fetch(`/api/admin/vesting?resource=${teVerwijderen.resource}&id=${teVerwijderen.id}`, { method: 'DELETE' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? 'Verwijderen mislukt')
      toast.success('Verwijderd.')
      setTeVerwijderen(null)
      startVerversen(() => router.refresh())
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Verwijderen mislukt') } finally { setVerwijderBezig(false) }
  }

  const TABS: { key: Tab; label: string; icon: React.ElementType }[] = [
    { key: 'overzicht', label: 'Overzicht', icon: Rocket },
    { key: 'contracten', label: `Contracten (${contracten.length})`, icon: Briefcase },
    // WAM loopt sinds 4 nov 2026 via "Inkomst registreren" in het overzicht; geen aparte tab meer.
    { key: 'jaren', label: 'Per contractjaar', icon: CalendarRange },
    { key: 'instellingen', label: 'Instellingen', icon: Settings2 },
  ]

  const balk = Math.min(100, (v.marcoVoorlopig / inst.max_aandeel_marco) * 100)
  const balkDef = Math.min(100, (v.marcoDefinitief / inst.max_aandeel_marco) * 100)

  // Oude registraties die niet in het register terugkomen. Ze tellen niet mee;
  // de klantnaam is de enige brug, dus dit is een hint en geen zekerheid.
  // "TM Technics BV" en "TM Technics" zijn hetzelfde bedrijf: rechtsvorm en
  // leestekens tellen niet mee bij het vergelijken.
  const kern = (naam: string) => naam.toLowerCase()
    .replace(/\b(bvba|bv|nv|vof|comm\.?v|cv|srl|sprl|sa|gcv|vzw)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim()
  const klantenInRegister = new Set(contracten.map((c) => kern(c.klant)))
  const nietOvergenomen = oudeRegistraties.filter((r) => !klantenInRegister.has(kern(String(r.client_name ?? ''))))

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <a href="/admin/vesting" className="text-xs text-gray-500 hover:text-black">← Terug naar het overzicht</a>
          <h1 className="text-xl sm:text-2xl font-semibold">Vesting · uitgebreid</h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Uitsluitend informatief: dit wijzigt geen aandelen.
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <ExportKnop werkmap={() => vestingWerkmap({ v, inst, kosten, tab: TABS.find((t) => t.key === tab)?.label })} />
          <button onClick={() => setPrijsDialoog('nieuw')} className="btn-primary text-sm">
            <Plus className="h-4 w-4" />Prijs toevoegen
          </button>
        </div>
      </div>

      <div className="border-b border-gray-200 -mb-px overflow-x-auto">
        <div className="flex gap-1 min-w-max">
          {TABS.map((t) => (
            <button key={t.key} onClick={() => setTab(t.key)}
              className={`px-3 py-2.5 text-sm font-medium border-b-2 whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                tab === t.key ? 'border-black text-black' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
              <t.icon className="h-3.5 w-3.5" />{t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ══ OVERZICHT ══════════════════════════════════════════════════════ */}
      {(tab === 'overzicht' || tab === 'contracten') && (
        <TeBeoordelen lijst={kandidaten} onToevoegen={(c) => setPrijsDialoog(c)} onVerwerkt={() => startVerversen(() => router.refresh())} />
      )}

      {prijsDialoog && (
        <PrijsToevoegen kandidaat={prijsDialoog === 'nieuw' ? null : prijsDialoog} kandidaten={kandidaten} klanten={klanten}
          onClose={() => setPrijsDialoog(null)}
          onBewaard={() => { setPrijsDialoog(null); startVerversen(() => router.refresh()) }}
          onUitgebreid={() => { setPrijsDialoog(null); setTab('contracten'); setContractDialoog('nieuw') }} />
      )}

      {tab === 'overzicht' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <Kpi label="Meetellende contractwaarde" value={formatEuro(v.meetellendeWaarde)} sub="WAM netto + contracten" />
            <Kpi label="Marco voorlopig" value={pct(v.marcoVoorlopig)} sub={`van maximaal ${pct(inst.max_aandeel_marco)}`} color="text-amber-700" />
            <Kpi label="Marco definitief" value={pct(v.marcoDefinitief)} sub="volledig betaalde of voltooide contracten" color="text-green-700" />
            <Kpi label="Uitgevallen waarde" value={formatEuro(v.uitgevallenWaarde)} sub="enkel stopgezet, niet-betalers, WAM-kosten" color="text-red-600" />
            <Kpi label="Nog binnen te komen" value={formatEuro(v.nogBinnen.totaal)} sub={`lopende klanten · WAM ${formatEuro(v.nogBinnen.wam)} · contracten ${formatEuro(v.nogBinnen.contracten)}`} color="text-blue-700" />
          </div>

          {/* Contracten: getekend vs effectief gefactureerd */}
          <div className="card-base">
            <h2 className="font-semibold mb-1 flex items-center gap-2"><Receipt className="h-4 w-4" />Contracten — getekend vs. gefactureerd</h2>
            <p className="text-xs text-gray-400 mb-3">De getekende waarde telt voor de vesting (aan het tarief van het jaar van ondertekening); ze wordt definitief zodra alles uit het contract betaald is.</p>
            <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
              <Box label="Getekende contractwaarde" value={formatEuro(v.contractTotalen.getekend)} sub="100%, contracten die meetellen; bij een stop het betaalde bedrag" />
              <Box label="Waar Marco recht op heeft" value={formatEuro(v.contractTotalen.marcoRecht)} sub="netto × appointment/closing" color="text-amber-700" />
              <Box label="Gefactureerd" value={formatEuro(v.contractTotalen.gefactureerd)} color="text-blue-700" />
              <Box label="Betaald" value={formatEuro(v.contractTotalen.betaald)} color="text-green-700" />
              <Box label="Openstaand" value={formatEuro(v.contractTotalen.openstaand)} sub="gefactureerd, niet betaald" color={v.contractTotalen.openstaand > 0 ? 'text-amber-700' : undefined} />
              <Box label="Nog te factureren" value={formatEuro(v.contractTotalen.nogTeFactureren)} sub={v.contractTotalen.extraGefactureerd > 0 ? `+ ${formatEuro(v.contractTotalen.extraGefactureerd)} extra buiten contract` : undefined} />
            </div>
          </div>

          {/* Aandeelhouders */}
          <div>
            <div className="text-xs font-medium text-gray-500 mb-2 flex items-center gap-1.5"><Users className="h-3.5 w-3.5" />Actuele aandelenverdeling (voorlopig)</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="stat-card"><div className="font-semibold mb-1">Bram Reinquin</div><div className="text-2xl font-bold">{pct(v.bram)}</div><div className="text-xs text-gray-400 mt-1">start {pct(inst.startaandeel_bram)} · krijgt wat Marco niet verwerft</div></div>
              <div className="stat-card"><div className="font-semibold mb-1">Chiara Walmagh</div><div className="text-2xl font-bold">{pct(v.chiara)}</div><div className="text-xs text-gray-400 mt-1">vast — wijzigt nooit</div></div>
              <div className="stat-card border-gray-900"><div className="font-semibold mb-1">Marco Castermans</div><div className="text-2xl font-bold">{pct(v.marcoVoorlopig)}</div><div className="text-xs text-gray-400 mt-1">definitief {pct(v.marcoDefinitief)} · maximum {pct(inst.max_aandeel_marco)}</div></div>
            </div>
          </div>

          {/* Voortgang */}
          <div className="card-base">
            <h2 className="font-semibold mb-1 flex items-center gap-2"><Rocket className="h-4 w-4 text-gray-500" />Vestigingsprogressie Marco</h2>
            <p className="text-xs text-gray-400 mb-4">
              WAM {pct(v.wam.voorlopig)} + contracten {pct(Math.max(0, v.marcoVoorlopig - v.wam.voorlopig))}. Hele procenten, afgekapt — zo staat het in de overeenkomst.
            </p>
            <div className="h-3 bg-gray-100 rounded-full overflow-hidden relative">
              <div className="h-full bg-gray-900 rounded-full absolute left-0 top-0" style={{ width: `${balk}%` }} />
              <div className="h-full bg-green-500 rounded-full absolute left-0 top-0" style={{ width: `${balkDef}%` }} />
            </div>
            <div className="flex justify-between text-[11px] text-gray-400 mt-1"><span>0%</span><span>{pct(inst.max_aandeel_marco)}</span></div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
              <Box label="Voorlopig" value={pct(v.marcoVoorlopig)} />
              <Box label="Definitief" value={pct(v.marcoDefinitief)} color="text-green-700" />
              <Box label="Nog te verwerven" value={pct(Math.max(0, inst.max_aandeel_marco - v.marcoVoorlopig))} />
              <Box label="Tot de volgende %"
                value={v.volgendeProcent ? formatEuro(v.volgendeProcent.nodig) : 'Maximum'}
                sub={v.volgendeProcent ? `aan ${formatEuro(v.volgendeProcent.tarief)} per %` : undefined} color="text-amber-700" />
            </div>
            <p className="text-[11px] text-gray-500 mt-3">
              Legenda: groen = definitief (volledig betaald of voltooid), geel = voorlopig (getekend, nog niet alles betaald).
            </p>
          </div>

          {/* Per contractjaar, kort */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="card-base">
              <h2 className="font-semibold mb-3">Samenvatting per contractjaar</h2>
              <div className="table-wrap"><KaartTabel><table className="w-full text-sm">
                <thead><tr className="border-b border-gray-100">
                  <th className="table-th">Jaar</th><th className="table-th text-right">Meetellend</th><th className="table-th text-right">Tarief &gt;{pct(inst.einde_goedkope_schijf)}</th><th className="table-th text-right">Ruwe vesting</th><th className="table-th text-right">#</th>
                </tr></thead>
                <tbody className="divide-y divide-gray-50">
                  {v.perJaar.map((j) => (
                    <tr key={j.jaar}>
                      <td className="table-td font-medium">{j.label}</td>
                      <td className="table-td text-right tabular">{formatEuro(j.meetellend)}</td>
                      <td className="table-td text-right tabular text-gray-500">{j.tarief ? formatEuro(j.tarief) : '—'}</td>
                      <td className="table-td text-right tabular">{pct(j.ruweVesting, 2)}</td>
                      <td className="table-td text-right tabular">{j.aantal}</td>
                    </tr>
                  ))}
                </tbody>
              </table></KaartTabel></div>
            </div>
            <div className="card-base">
              <h2 className="font-semibold mb-3">WAM-portefeuille</h2>
              <div className="grid grid-cols-2 gap-3">
                <Box label="Prognose omzet" value={formatEuro(v.wam.prognose)} sub={v.wam.openstaand > 0 ? `${formatEuro(v.wam.openstaand)} openstaand` : undefined} />
                <Box label="Effectief ontvangen" value={formatEuro(v.wam.nettoOntvangen)} color="text-green-700" />
                <Box label="Nog binnen te komen" value={formatEuro(v.wam.nogBinnen)} sub="geplande en openstaande facturen" color="text-blue-700" />
                <Box label="Kosten bij WAM" value={formatEuro(v.wam.kosten)} color="text-red-600" />
                <Box label="Netto meetellend" value={formatEuro(v.wam.nettoMeetellend)} />
                <Box label="Aandeel via WAM" value={`${pct(v.wam.voorlopig)} · def. ${pct(v.wam.definitief)}`} />
              </div>
              <p className="text-[11px] text-gray-500 mt-3">
                Elke volle {formatEuro(inst.wam_bedrag_per_pct)} netto = 1%, tot {pct(inst.wam_max_aandeel)}.{' '}
                {v.wam.volgendeDrempel !== null
                  ? <>Volgende drempel: {formatEuro(v.wam.volgendeDrempel)} netto.</>
                  : <>Maximum bereikt.</>}
              </p>
            </div>
          </div>

          {/* Oude registraties */}
          {nietOvergenomen.length > 0 && (
            <div className="card-base border-amber-200 bg-amber-50/40">
              <h2 className="font-semibold mb-1 flex items-center gap-2 text-amber-900"><Archive className="h-4 w-4" />Oude registraties die niet in het contractenregister staan</h2>
              <p className="text-xs text-amber-800 mb-3">
                Uit de vorige versie van dit scherm. Ze tellen <b>niet</b> mee. Hoort er een thuis in het register, voeg hem dan toe als contract met de juiste ondertekeningsdatum en status.
              </p>
              <div className="table-wrap"><KaartTabel><table className="w-full text-sm">
                <thead><tr className="border-b border-amber-200/60">
                  <th className="table-th">Datum</th><th className="table-th">Klant</th><th className="table-th">Dienst</th><th className="table-th text-right">Omzet</th><th className="table-th text-right">Toerekening</th>
                </tr></thead>
                <tbody className="divide-y divide-amber-100">
                  {nietOvergenomen.map((r) => (
                    <tr key={String(r.id)}>
                      <td className="table-td text-gray-500">{formatDate(String(r.entry_date ?? ''))}</td>
                      <td className="table-td font-medium">{String(r.client_name ?? '—')}</td>
                      <td className="table-td text-gray-500">{String(r.service_slug ?? '—')}</td>
                      <td className="table-td text-right tabular">{formatEuro(Number(r.net_revenue ?? 0))}</td>
                      <td className="table-td text-right tabular">{Number(r.attribution_pct ?? 0)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table></KaartTabel></div>
            </div>
          )}

          <div className="card-base bg-amber-50/40 border-amber-200/60">
            <p className="text-sm text-amber-800"><strong>Disclaimer.</strong> Dit scherm is uitsluitend informatief en wijzigt geen echte aandelen. Het toont enkel de berekening van het vestigingsprincipe uit de samenwerkingsovereenkomst.</p>
          </div>
        </div>
      )}

      {/* ══ CONTRACTEN ═════════════════════════════════════════════════════ */}
      {tab === 'contracten' && (
        <div className="space-y-3">
          <p className="text-sm text-gray-500">
            De ondertekeningsdatum bepaalt het contractjaar en vergrendelt het tarief (vóór {formatDate(inst.jaar1_start)} = jaar 1, na {formatDate(inst.jaar3_eind)} telt niet meer).
            De volledige getekende waarde telt mee: voorlopig tot alles uit het contract betaald is, dan definitief. Vroegtijdig stopgezet = werkelijk betaald × Marco's percentage. Niet-betaler = €0.
            Klik een contract open voor de facturen per maand.
          </p>
          <div className="card-base p-0 overflow-hidden">
            {v.contracten.length === 0 ? (
              <div className="empty-state text-sm">Nog geen contracten.</div>
            ) : (
              <div className="table-wrap">
                <KaartTabel><table className="w-full text-sm">
                  <thead><tr className="border-b border-gray-100">
                    <th className="table-th w-6"></th>
                    <th className="table-th">Contract</th>
                    <th className="table-th">Ondertekend</th>
                    <th className="table-th">Dienst</th>
                    <th className="table-th text-right">Netto</th>
                    <th className="table-th text-right">Factor</th>
                    <th className="table-th text-right">Meetellend</th>
                    <th className="table-th text-right">Vesting</th>
                    <th className="table-th text-right">Gefactureerd</th>
                    <th className="table-th">Status</th>
                    <th className="table-th w-16"></th>
                  </tr></thead>
                  <tbody className="divide-y divide-gray-50">
                    {v.contracten.map((c) => (
                      <tr key={c.id} className={`cursor-pointer ${openContract === c.id ? 'bg-gray-100' : 'hover:bg-gray-50'}`} onClick={() => setOpenContract(openContract === c.id ? null : c.id)}>
                        <td className="table-td text-gray-400">{openContract === c.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                        <td className="table-td">
                          <div className="font-medium">{c.klant}</div>
                          <div className="text-[11px] text-gray-500 font-mono">{c.nr}</div>
                          {c.contract_id && (
                            <Link href={`/admin/contracts/${c.contract_id}`} onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 text-[11px] text-blue-700 hover:underline mt-0.5" title="Open in de Contractenmodule">
                              <Link2 className="h-3 w-3" />{modulePerId.get(c.contract_id)?.titel ?? 'Contract'}
                              {modulePerId.get(c.contract_id)?.status && <span className="text-gray-400">· {CONTRACT_STATUS_LABEL[modulePerId.get(c.contract_id)!.status] ?? modulePerId.get(c.contract_id)!.status}</span>}
                            </Link>
                          )}
                          {!c.contract_id && (
                            <button type="button" onClick={(e) => { e.stopPropagation(); setKoppelVoor({ resource: 'contract', id: c.id, titel: `${c.nr} — ${c.klant}`, huidig: null, client_id: c.client_id ?? null }) }}
                              className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-amber-700 hover:text-black underline"><Link2 className="h-3 w-3" />Contract koppelen</button>
                          )}
                        </td>
                        <td className="table-td">
                          <div className="text-gray-700 whitespace-nowrap">{formatDate(c.ondertekend_op)}</div>
                          <span className={`status-badge mt-0.5 ${c.jaar === 'buiten' ? 'bg-red-100 text-red-700' : 'bg-gray-100 text-gray-700'}`}>{JAAR_LABEL[c.jaar]}</span>
                        </td>
                        <td className="table-td text-gray-600">
                          {c.dienst ?? '—'}
                          <div className="text-[11px] text-gray-400 whitespace-nowrap">
                            {c.facturatiemodel === 'maandcontract' ? `${formatEuro(c.maandbedrag ?? 0)} × ${c.duur ?? '?'} mnd` : 'eenmalig'}
                          </div>
                        </td>
                        <td className="table-td text-right tabular whitespace-nowrap">
                          {c.netto === null ? <span className="text-red-600">ontbreekt</span> : formatEuro(c.netto)}
                          {c.totaal !== null && c.netto !== null && c.totaal !== c.netto && (
                            <div className="text-[11px] text-gray-400">van {formatEuro(c.totaal)} − {formatEuro(c.kostenAftrek)} kosten{(c.directe_kosten_facturen ?? 0) > 0 && (c.directe_kosten_facturen ?? 0) >= c.uitgesloten_kosten ? ' (uit facturen)' : ''}</div>
                          )}
                          {c.kostenWaarschuwing && (
                            <div className="text-[11px] text-amber-700 whitespace-normal max-w-[180px]" title={c.kostenWaarschuwing}>⚠ {c.kostenWaarschuwing}</div>
                          )}
                        </td>
                        <td className="table-td text-right tabular">{Math.round(c.factor * 100)}%{c.verdeling?.length ? <div className="text-[10px] text-gray-400">per dienst</div> : c.toerekening_pct !== null && c.toerekening_pct !== undefined && <div className="text-[10px] text-gray-400">eigen %</div>}</td>
                        <td className="table-td text-right tabular font-semibold whitespace-nowrap"
                          title={`Goedkope schijf ${formatEuro(c.goedkopeSchijf)} · jaarschijf ${formatEuro(c.jaarschijf)} · cumulatief vóór dit contract ${formatEuro(c.cumulatiefVoor)}`}>
                          {formatEuro(c.meetellend)}
                          {c.opBetaaldBedrag && (
                            <div className="text-[11px] text-gray-500 font-normal">{Math.round(c.factor * 100)}% van {formatEuro(c.betaald_bij_stop ?? 0)} betaald</div>
                          )}
                          {c.opVastBedrag && <div className="text-[11px] text-gray-500 font-normal">vastgelegd bedrag, klant vroeger gestopt</div>}
                          {!c.opBetaaldBedrag && !c.opVastBedrag && c.totaal !== null && c.meetellend > 0 && c.factor < 1 && (
                            <div className="text-[11px] text-gray-500 font-normal">{Math.round(c.factor * 100)}% van {formatEuro(c.totaal)}{c.kostenAftrek > 0 ? <> − {Math.round(c.factor * 100)}% van {formatEuro(c.kostenAftrek)} kosten</> : null}</div>
                          )}
                          {c.jaarschijf > 0 && <div className="text-[11px] text-gray-400 font-normal">{formatEuro(c.jaarschijf)} aan jaartarief</div>}
                        </td>
                        <td className="table-td text-right tabular">{pct(c.ruweVesting, 2)}</td>
                        <td className="table-td text-right tabular whitespace-nowrap">
                          <div className="text-blue-800">{formatEuro(c.gefactureerd)}</div>
                          <div className="text-[11px] text-green-700">{formatEuro(c.betaald)} betaald</div>
                          {c.termijnen.length === 0 && <div className="text-[11px] text-gray-400">nog geen facturen</div>}
                        </td>
                        <td className="table-td">
                          <span className={`status-badge ${ERKENNING_STIJL[c.erkenning]}`}>{ERKENNING_LABEL[c.erkenning]}</span>
                          <div className="text-[11px] text-gray-500 mt-0.5">{STATUS_LABEL[c.status]}{!c.betalingen_op_schema && ' · betalingen achter'}</div>
                          {c.status !== 'actief' && c.status !== 'voltooid' && c.uitgevallen > 0 && (
                            <div className="text-[11px] text-red-600">{formatEuro(c.uitgevallen)} uitgevallen{c.opBetaaldBedrag ? ` · ${formatEuro(c.betaald_bij_stop ?? 0)} betaald` : c.opVastBedrag ? '' : c.status === 'stopgezet' ? ' · betaald bedrag ontbreekt' : c.betaaldeMaanden !== null ? ` · ${c.betaaldeMaanden} mnd betaald` : ' · stopinfo ontbreekt'}</div>
                          )}
                        </td>
                        <td className="table-td" onClick={(e) => e.stopPropagation()}>
                          <div className="flex gap-1 justify-end">
                            <button onClick={() => setContractDialoog(c)} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-gray-400" title="Wijzigen"><Pencil className="h-3.5 w-3.5" /></button>
                            <button onClick={() => verwijder('contract', c.id, `${c.nr} ${c.klant}`)} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-red-50 text-red-500 hover:text-red-700" title="Verwijderen"><Trash2 className="h-3.5 w-3.5" /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table></KaartTabel>
              </div>
            )}
          </div>
          {openContract && (() => {
            const c = v.contracten.find((x) => x.id === openContract)
            return c ? (
              <div className="card-base space-y-4">
                <SnelBewerken key={c.id} c={c} module={modulePerId.get(c.contract_id ?? '') ?? null} onAlles={() => setContractDialoog(c)}
                  onKoppel={() => setKoppelVoor({ resource: 'contract', id: c.id, titel: `${c.nr} — ${c.klant}`, huidig: c.contract_id, client_id: c.client_id ?? null })} />
                <ContractTermijnen c={c} facturen={facturen.filter((f) => !!c.contract_id && f.contract_id === c.contract_id)} />
              </div>
            ) : null
          })()}
        </div>
      )}

      {/* ══ WAM ════════════════════════════════════════════════════════════ */}
      {tab === 'wam' && (
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <p className="text-sm text-gray-500 max-w-2xl">
              Marco's eigen klanten van vóór de samenwerking. Elke volledige {formatEuro(inst.wam_bedrag_per_pct)} netto ontvangen levert 1% op,
              met maximaal {pct(inst.wam_max_aandeel)}. Kosten bij WAM worden hiervan afgetrokken.
            </p>
            <div className="flex gap-2">
              <button onClick={() => setKostDialoog('nieuw')} className="btn-secondary text-sm"><Plus className="h-4 w-4" />Kost</button>
              <button onClick={() => setWamDialoog('nieuw')} className="btn-primary text-sm"><Plus className="h-4 w-4" />WAM-klant</button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Box label="Prognose omzet" value={formatEuro(v.wam.prognose)} sub="historiek + alle termijnen" />
            <Box label="Gefactureerd" value={formatEuro(v.wam.gefactureerd)} sub="termijnen met een factuur" color="text-blue-700" />
            <Box label="Effectief ontvangen" value={formatEuro(v.wam.nettoOntvangen)} sub="historiek + betaalde termijnen — dit telt" color="text-green-700" />
            <Box label="Openstaand" value={formatEuro(v.wam.openstaand)} sub="gefactureerd, nog niet betaald" color={v.wam.openstaand > 0 ? 'text-amber-700' : undefined} />
            <Box label="Nog binnen te komen" value={formatEuro(v.wam.nogBinnen)} sub="lopende klanten: gepland + openstaand, niet uitgevallen" color="text-blue-700" />
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Box label="Kosten bij WAM" value={formatEuro(v.wam.kosten)} color="text-red-600" />
            <Box label="Netto meetellend" value={formatEuro(v.wam.nettoMeetellend)} />
            <Box label="Voorlopig aandeel" value={pct(v.wam.voorlopig)} color="text-amber-700" />
            <Box label="Definitief aandeel" value={pct(v.wam.definitief)} color="text-green-700" />
            <Box label="Volgende drempel" value={v.wam.volgendeDrempel === null ? 'Maximum' : formatEuro(v.wam.volgendeDrempel)} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="card-base p-0 overflow-hidden lg:col-span-2">
              <div className="px-4 py-3 border-b border-gray-100 text-sm font-semibold flex items-center justify-between">
                <span>Klanten</span>
                <span className="text-[11px] font-normal text-gray-400">Klik een klant open voor de termijnen en facturen.</span>
              </div>
              {v.wam.rijen.length === 0 ? <div className="empty-state text-sm">Nog geen WAM-klanten.</div> : (
                <div className="table-wrap"><KaartTabel><table className="w-full text-sm">
                  <thead><tr className="border-b border-gray-100">
                    <th className="table-th w-6"></th><th className="table-th">Klant</th><th className="table-th text-right">Prognose</th><th className="table-th text-right">Gefactureerd</th><th className="table-th text-right">Ontvangen</th><th className="table-th text-right">Meetellend</th><th className="table-th">Status</th><th className="table-th w-16"></th>
                  </tr></thead>
                  <tbody className="divide-y divide-gray-50">
                    {v.wam.rijen.map((r) => {
                      const open = openWam === r.id
                      const freq = FREQUENTIES.find((f) => f.key === r.frequentie)
                      return (
                        <WamRijen key={r.id}>
                          <tr className={`cursor-pointer ${open ? 'bg-gray-100' : 'hover:bg-gray-50'}`} onClick={() => setOpenWam(open ? null : r.id)}>
                            <td className="table-td text-gray-400">{open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                            <td className="table-td">
                              <div className="font-medium">{r.klant}</div>
                              <div className="text-[11px] text-gray-500">
                                <span className="font-mono">{r.nr}</span>
                                {freq && r.bedrag_per_factuur ? <> · {formatEuro(r.bedrag_per_factuur)} {freq.label.toLowerCase()}{r.contract_maanden ? ` · ${r.contract_maanden} mnd` : ''}</> : <> · geen facturatieschema</>}
                              </div>
                              {r.contract_id ? (
                                <Link href={`/admin/contracts/${r.contract_id}`} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 text-[11px] text-blue-700 hover:underline mt-0.5"><Link2 className="h-3 w-3" />{modulePerId.get(r.contract_id)?.titel ?? 'Contract'}</Link>
                              ) : (
                                <button type="button" onClick={(e) => { e.stopPropagation(); setKoppelVoor({ resource: 'wam', id: r.id, titel: `${r.nr} — ${r.klant}`, huidig: null, client_id: r.client_id }) }}
                                  className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-gray-500 hover:text-black underline"><Link2 className="h-3 w-3" />Contract koppelen</button>
                              )}
                            </td>
                            <td className="table-td text-right tabular">{formatEuro(r.prognose > 0 ? r.prognose : r.contractwaarde)}</td>
                            <td className="table-td text-right tabular text-blue-800">{formatEuro(r.gefactureerd)}{r.openstaand > 0 && <div className="text-[11px] text-amber-700">{formatEuro(r.openstaand)} open</div>}</td>
                            <td className="table-td text-right tabular text-green-800">{formatEuro(r.ontvangen)}{r.netto_ontvangen > 0 && r.betaald > 0 && <div className="text-[11px] text-gray-400">waarvan {formatEuro(r.netto_ontvangen)} historiek</div>}</td>
                            <td className="table-td text-right tabular font-semibold">{formatEuro(r.meetellend)}</td>
                            <td className="table-td"><span className={`status-badge ${ERKENNING_STIJL[r.erkenning]}`}>{ERKENNING_LABEL[r.erkenning]}</span><div className="text-[11px] text-gray-500 mt-0.5">{STATUS_LABEL[r.status]}</div></td>
                            <td className="table-td" onClick={(e) => e.stopPropagation()}>
                              <div className="flex gap-1 justify-end">
                                <button onClick={() => setWamDialoog(r)} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-gray-400" title="Wijzigen"><Pencil className="h-3.5 w-3.5" /></button>
                                <button onClick={() => verwijder('wam', r.id, `${r.nr} ${r.klant}`)} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-red-50 text-red-500 hover:text-red-700" title="Verwijderen"><Trash2 className="h-3.5 w-3.5" /></button>
                              </div>
                            </td>
                          </tr>
                        </WamRijen>
                      )
                    })}
                  </tbody>
                </table></KaartTabel></div>
              )}
            </div>
            <div className="card-base p-0 overflow-hidden">
              <div className="px-4 py-3 border-b border-gray-100 text-sm font-semibold">Kosten bij WAM</div>
              {kosten.length === 0 ? <div className="empty-state text-sm">Geen kosten.</div> : (
                <div className="table-wrap"><KaartTabel><table className="w-full text-sm">
                  <tbody className="divide-y divide-gray-50">
                    {kosten.map((k) => (
                      <tr key={k.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => setKostDialoog(k)}>
                        <td className="table-td"><div>{k.omschrijving}</div><div className="text-[11px] text-gray-500">{k.datum ? formatDate(k.datum) : '—'}</div></td>
                        <td className="table-td text-right tabular text-red-600">{formatEuro(k.bedrag)}</td>
                        <td className="table-td" onClick={(e) => e.stopPropagation()}>
                          <div className="flex gap-1 justify-end">
                            <button onClick={() => setKostDialoog(k)} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-gray-400" title="Wijzigen"><Pencil className="h-3.5 w-3.5" /></button>
                            <button onClick={() => verwijder('kost', k.id, k.omschrijving)} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-red-50 text-red-500 hover:text-red-700" title="Verwijderen"><Trash2 className="h-3.5 w-3.5" /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table></KaartTabel></div>
              )}
            </div>
          </div>

          {openWam && (() => {
            const r = v.wam.rijen.find((x) => x.id === openWam)
            return r ? (
              <div className="card-base space-y-3">
                <div className="flex items-center gap-2 flex-wrap text-sm">
                  <Link2 className="h-4 w-4 text-gray-400" />
                  {r.contract_id
                    ? <>Gekoppeld aan <Link href={`/admin/contracts/${r.contract_id}`} className="text-blue-700 hover:underline">{modulePerId.get(r.contract_id)?.titel ?? 'contract'}</Link></>
                    : <span className="text-gray-500">Geen contract gekoppeld</span>}
                  <button type="button" onClick={() => setKoppelVoor({ resource: 'wam', id: r.id, titel: `${r.nr} — ${r.klant}`, huidig: r.contract_id ?? null, client_id: r.client_id })} className="btn-secondary text-xs">{r.contract_id ? 'Ander contract' : 'Contract koppelen'}</button>
                  <button type="button" onClick={() => setWamDialoog(r)} className="btn-secondary text-xs ml-auto"><Pencil className="h-3.5 w-3.5" />Alles wijzigen</button>
                </div>
                <Termijnen rij={r} onExtra={() => setExtraTermijn(r)} />
              </div>
            ) : null
          })()}
        </div>
      )}

      {/* ══ PER CONTRACTJAAR ═══════════════════════════════════════════════ */}
      {tab === 'jaren' && (
        <div className="space-y-4">
          <p className="text-sm text-gray-500">
            De ondertekeningsdatum bepaalt definitief onder welk jaar een opdracht valt. De uitvoerings- of facturatiedatum verandert het tarief niet.
          </p>
          <div className="card-base p-0 overflow-hidden">
            <div className="table-wrap"><KaartTabel><table className="w-full text-sm">
              <thead><tr className="border-b border-gray-100">
                <th className="table-th">Contractjaar</th><th className="table-th">Periode ondertekening</th><th className="table-th text-right">Tarief boven {pct(inst.einde_goedkope_schijf)}</th><th className="table-th text-right">Meetellende omzet</th><th className="table-th text-right">Ruwe vesting</th><th className="table-th text-right">Contracten</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {v.perJaar.map((j) => (
                  <tr key={j.jaar}>
                    <td className="table-td font-medium">{j.label}</td>
                    <td className="table-td text-gray-600">{j.periode ? `${formatDate(j.periode.van)} t.e.m. ${formatDate(j.periode.tot)}` : '—'}</td>
                    <td className="table-td text-right tabular">{j.tarief ? formatEuro(j.tarief) : '—'}</td>
                    <td className="table-td text-right tabular font-semibold">{formatEuro(j.meetellend)}</td>
                    <td className="table-td text-right tabular">{pct(j.ruweVesting, 2)}</td>
                    <td className="table-td text-right tabular">{j.aantal}</td>
                  </tr>
                ))}
              </tbody>
            </table></KaartTabel></div>
          </div>
          <div className="card-base p-0 overflow-hidden">
            <div className="table-wrap"><KaartTabel><table className="w-full text-sm">
              <thead><tr className="border-b border-gray-100">
                <th className="table-th">Nr.</th><th className="table-th">Klant</th><th className="table-th">Ondertekend</th><th className="table-th">Jaar</th><th className="table-th">Dienst</th><th className="table-th">Model</th><th className="table-th text-right">Maandbedrag</th><th className="table-th text-right">Duur</th><th className="table-th text-right">Totaal</th><th className="table-th text-right">Factor</th><th className="table-th text-right">Meetellend</th><th className="table-th">Erkenning</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {v.contracten.map((c) => (
                  <tr key={c.id}>
                    <td className="table-td font-mono text-xs">{c.nr}</td><td className="table-td font-medium">{c.klant}</td>
                    <td className="table-td text-gray-600">{formatDate(c.ondertekend_op)}</td><td className="table-td">{JAAR_LABEL[c.jaar]}</td>
                    <td className="table-td text-gray-600">{c.dienst ?? '—'}</td><td className="table-td text-gray-600">{c.facturatiemodel === 'maandcontract' ? 'Maandcontract' : 'Eenmalig project'}</td>
                    <td className="table-td text-right tabular">{c.maandbedrag !== null ? formatEuro(c.maandbedrag) : '—'}</td>
                    <td className="table-td text-right tabular">{c.duur ?? '—'}</td>
                    <td className="table-td text-right tabular">{c.totaal !== null ? formatEuro(c.totaal) : '—'}</td>
                    <td className="table-td text-right tabular">{Math.round(c.factor * 100)}%</td>
                    <td className="table-td text-right tabular font-semibold">{formatEuro(c.meetellend)}</td>
                    <td className="table-td"><span className={`status-badge ${ERKENNING_STIJL[c.erkenning]}`}>{ERKENNING_LABEL[c.erkenning]}</span></td>
                  </tr>
                ))}
              </tbody>
            </table></KaartTabel></div>
          </div>
        </div>
      )}

      {/* ══ INSTELLINGEN ═══════════════════════════════════════════════════ */}
      {tab === 'instellingen' && <Instellingen inst={inst} />}

      {contractDialoog && (
        <ContractDialoog contract={contractDialoog === 'nieuw' ? null : contractDialoog} inst={inst} module={module} klanten={klanten}
          onClose={() => setContractDialoog(null)} />
      )}
      {wamDialoog && <WamDialoog rij={wamDialoog === 'nieuw' ? null : wamDialoog} klanten={klanten} module={module} onClose={() => setWamDialoog(null)} />}
      {koppelVoor && <KoppelContract doel={koppelVoor} module={module} onClose={() => setKoppelVoor(null)} />}
      {extraTermijn && <ExtraTermijnDialoog rij={extraTermijn} onClose={() => setExtraTermijn(null)} />}
      {kostDialoog && <KostDialoog rij={kostDialoog === 'nieuw' ? null : kostDialoog} onClose={() => setKostDialoog(null)} />}
      {teVerwijderen && (
        <Bevestig titel={`"${teVerwijderen.naam}" verwijderen?`} gevaarlijk bezig={verwijderBezig} bevestigLabel="Definitief verwijderen"
          tekst={<><p>{teVerwijderen.gevolgen}</p><p className="mt-2 font-medium">Dit is niet terug te draaien.</p></>}
          onBevestig={bevestigVerwijderen} onAnnuleer={() => setTeVerwijderen(null)} />
      )}
    </div>
  )
}

// ── Contractformulier ────────────────────────────────────────────────────────

function ContractDialoog({ contract, inst, module, klanten, onClose }: { contract: Contract | null; inst: VestingInstellingen; module: ModuleContract[]; klanten: Klant[]; onClose: () => void }) {
  const sluit = useSluitNaVerversen(onClose)
  const vandaag = vandaagBrussel()
  const [f, setF] = useState({
    nr: contract?.nr ?? '', klant: contract?.klant ?? '', client_id: contract?.client_id ?? '', contract_id: contract?.contract_id ?? '',
    ondertekend_op: contract?.ondertekend_op ?? vandaag,
    start_dienst: contract?.start_dienst ?? '', einde_dienst: contract?.einde_dienst ?? '',
    dienst: contract?.dienst ?? 'Social media management',
    facturatiemodel: contract?.facturatiemodel ?? 'maandcontract',
    maandbedrag: contract?.maandbedrag?.toString() ?? '', duur_maanden: contract?.duur_maanden?.toString() ?? '',
    handmatige_totaalwaarde: contract?.handmatige_totaalwaarde?.toString() ?? '',
    uitgesloten_kosten: contract?.uitgesloten_kosten?.toString() ?? '0',
    status: contract?.status ?? 'actief',
    betalingen_op_schema: contract?.betalingen_op_schema ?? true,
    appointment_door_marco: contract?.appointment_door_marco ?? true,
    closed_door_marco: contract?.closed_door_marco ?? false,
    toerekening_pct: contract?.toerekening_pct !== null && contract?.toerekening_pct !== undefined ? String(contract.toerekening_pct).replace('.', ',') : '',
    laatste_betaalde_maand: contract?.laatste_betaalde_maand ?? '',
    betaald_bij_stop: getalAlsInvoer(contract?.betaald_bij_stop, 2),
    reden_stop: contract?.reden_stop ?? '', notitie: contract?.notitie ?? '',
  })
  const [bezig, setBezig] = useState(false)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }))

  // Meelezen: wat wordt dit contract waard, en hoeveel telt er mee?
  const totaal = totaalwaarde({
    facturatiemodel: f.facturatiemodel as 'maandcontract' | 'eenmalig',
    maandbedrag: leesGetal(f.maandbedrag), duur_maanden: leesGetal(f.duur_maanden), handmatige_totaalwaarde: leesGetal(f.handmatige_totaalwaarde),
    start_dienst: f.start_dienst || null, einde_dienst: f.einde_dienst || null,
  })
  // Ook wat enkel in het overzicht aangeduid wordt telt: de soort lead, de opsplitsing per dienst en een vastgelegd bedrag.
  const factor = toerekeningsfactor({ appointment_door_marco: f.appointment_door_marco, closed_door_marco: f.closed_door_marco, toerekening_pct: f.toerekening_pct.trim() === '' ? null : n(f.toerekening_pct.replace(',', '.')), lead_soort: contract?.lead_soort, verdeling: contract?.verdeling })
  const perDienst = !!contract?.verdeling?.length, lead = leadInfo(contract?.lead_soort)
  const vast = vastBedragVan({ status: f.status, meetellend_vast: contract?.meetellend_vast })
  const netto = totaal === null ? null : Math.max(0, totaal - Math.max(leesGetal(f.uitgesloten_kosten) ?? 0, contract?.directe_kosten_facturen ?? 0))
  const afgeleideDuur = duurUitData(f.start_dienst || null, f.einde_dienst || null)
  const gestopt = f.status === 'stopgezet' || f.status === 'niet_betaler'
  // Vroegtijdig stopgezet: Marco's deel = werkelijk betaald × toerekening.
  const betaaldBijStop = f.status === 'stopgezet' ? leesGetal(f.betaald_bij_stop) : null
  const meetellendLive = vast !== null ? vast : netto === null && betaaldBijStop === null ? null
    : f.status === 'stopgezet' ? (betaaldBijStop === null ? 0 : Math.max(0, betaaldBijStop) * factor)
    : gestopt || !f.betalingen_op_schema ? 0 : (netto ?? 0) * factor
  const betaaldVolgensFacturen = contract && 'betaald' in contract ? (contract as ContractBerekend).betaald : 0
  const gekoppeld = module.find((m) => m.id === f.contract_id) ?? null

  // Koppelen aan een contract uit de Contractenmodule: wat daar al ingevuld is,
  // nemen we over — maar nooit over iets heen dat hier al is ingetypt.
  // Nieuw contract: appointment/closed door Marco volgen uit de klantfiche
  // ("appointment gezet door" / "klant van"), als die ingevuld is. Een bestaand
  // contract passen we nooit stil aan.
  const uitKlant = (clientId: string) => {
    const k = contract ? null : klanten.find((x) => x.id === clientId)
    if (!k) return {}
    return {
      ...(k.setter ? { appointment_door_marco: k.setter.toLowerCase().startsWith('marco') } : {}),
      ...(k.closer ? { closed_door_marco: k.closer.toLowerCase().startsWith('marco') } : {}),
    }
  }
  const koppel = (id: string) => {
    const m = module.find((x) => x.id === id)
    setF((p) => ({
      ...p, contract_id: id,
      ...(!p.client_id && m?.client_id ? uitKlant(m.client_id) : {}),
      klant: p.klant || m?.klant || '',
      client_id: p.client_id || m?.client_id || '',
      ondertekend_op: m?.signed_at && (!contract || !p.ondertekend_op || p.ondertekend_op === vandaag) ? m.signed_at : p.ondertekend_op,
      start_dienst: p.start_dienst || m?.start_date || '',
      einde_dienst: p.einde_dienst || m?.end_date || '',
    }))
  }
  const moduleOpties = [{ v: '', l: '— Geen koppeling —' }, ...module
    .slice().sort((a, b) => (a.klant ?? '').localeCompare(b.klant ?? '') || a.titel.localeCompare(b.titel))
    .map((m) => ({ v: m.id, l: `${m.klant ? m.klant + ' · ' : ''}${m.titel} (${CONTRACT_STATUS_LABEL[m.status] ?? m.status}${m.signed_at ? `, ${formatDate(m.signed_at)}` : ''})` }))]

  // Zoals het venster openging: bij een bestaand contract gaat enkel mee wat je zelf veranderde.
  const [begin] = useState(f)
  const bewaar = async () => {
    setBezig(true)
    try {
      const velden = (x: typeof f) => ({
        ...x, nr: x.nr || undefined, client_id: x.client_id || null, contract_id: x.contract_id || null,
        toerekening_pct: x.toerekening_pct.trim() === '' ? null : x.toerekening_pct.replace(',', '.'),
        betaald_bij_stop: x.betaald_bij_stop.trim() === '' ? null : x.betaald_bij_stop,
      })
      const body = contract ? { resource: 'contract', id: contract.id, ...enkelGewijzigd(velden(f), velden(begin)) } : { resource: 'contract', ...velden(f) }
      const r = await fetch('/api/admin/vesting', { method: contract ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      toast.success(contract ? 'Contract bijgewerkt.' : 'Contract toegevoegd.')
      sluit()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt'); setBezig(false) }
  }

  return (
    <Dialoog titel={contract ? `${contract.nr} — ${contract.klant}` : 'Nieuw contract'} onClose={onClose} onSave={bewaar} bezig={bezig} breed>
      <div className="rounded-xl border border-blue-100 bg-blue-50/50 p-3 space-y-2">
        <Keuze label="Contract uit de Contractenmodule" value={f.contract_id} onChange={koppel} opties={moduleOpties} />
        <p className="text-[11px] text-gray-500 flex items-center gap-1.5 flex-wrap">
          <Link2 className="h-3 w-3" />
          {gekoppeld ? (
            <>Gekoppeld aan <Link href={`/admin/contracts/${gekoppeld.id}`} className="text-blue-700 hover:underline inline-flex items-center gap-0.5">{gekoppeld.titel}<ExternalLink className="h-3 w-3" /></Link>
              {gekoppeld.klant ? ` van ${gekoppeld.klant}` : ''} — klant, ondertekening en looptijd worden overgenomen als ze hier nog leeg zijn.</>
          ) : <>Koppel dit vestingcontract aan het echte contract, zodat status, ondertekening en facturen op één plek te volgen zijn.</>}
        </p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Keuze label="Klant uit het klantenbestand" value={f.client_id}
          onChange={(id) => { const k = klanten.find((x) => x.id === id); setF((p) => ({ ...p, ...uitKlant(id), client_id: id, klant: k ? k.naam : p.klant })) }}
          opties={[{ v: '', l: '— Niet gekoppeld —' }, ...klanten.map((k) => ({ v: k.id, l: k.naam }))]} />
        <Veld label="Klant (naam) *" value={f.klant} onChange={(v) => set('klant', v)} hint="Wordt ingevuld vanuit het klantenbestand; vrij aanpasbaar." />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Veld label="Contractnr." value={f.nr} onChange={(v) => set('nr', v)} placeholder="automatisch" />
        <Veld label="Ondertekend op *" type="date" value={f.ondertekend_op} onChange={(v) => set('ondertekend_op', v)}
          hint="Bepaalt het contractjaar en vergrendelt het tarief." />
        <Keuze label="Dienst" value={f.dienst} onChange={(v) => set('dienst', v)} opties={DIENSTEN.map((x) => ({ v: x, l: x }))} />
        <Veld label="Start dienst" type="date" value={f.start_dienst} onChange={(v) => set('start_dienst', v)} />
        <Veld label="Einde dienst" type="date" value={f.einde_dienst} onChange={(v) => set('einde_dienst', v)} />
      </div>

      <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3 space-y-3">
        <Schakel label="Facturatiemodel" value={f.facturatiemodel}
          opties={[{ v: 'maandcontract', l: 'Maandcontract' }, { v: 'eenmalig', l: 'Eenmalig project' }]}
          onChange={(v) => set('facturatiemodel', v as 'maandcontract' | 'eenmalig')} />
        {f.facturatiemodel === 'maandcontract' ? (
          <div className="grid grid-cols-2 gap-3">
            <Veld label="Maandbedrag (€ excl. btw)" value={f.maandbedrag} onChange={(v) => set('maandbedrag', v)} inputMode="decimal" />
            <Veld label="Duur (maanden)" value={f.duur_maanden} onChange={(v) => set('duur_maanden', v)} inputMode="decimal"
              placeholder={afgeleideDuur !== null ? `${afgeleideDuur} uit de data` : ''} hint="Leeg = afgeleid uit start en einde." />
          </div>
        ) : (
          <Veld label="Totaalwaarde (€ excl. btw)" value={f.handmatige_totaalwaarde} onChange={(v) => set('handmatige_totaalwaarde', v)} inputMode="decimal" />
        )}
        <Veld label="Uitgesloten kosten (€)" value={f.uitgesloten_kosten} onChange={(v) => set('uitgesloten_kosten', v)} inputMode="decimal"
          hint={contract?.directe_kosten_facturen != null
            ? `Doorgerekende kosten die niet als omzet tellen. Uit de gekoppelde facturen: ${formatEuro(contract.directe_kosten_facturen)} (${contract.facturen_gekoppeld ?? 0} facturen, ${contract.kostenstatus_facturen ?? 'onbekend'}). Het hoogste van beide telt; nooit de som.`
            : 'Doorgerekende kosten die niet als omzet tellen. Koppel het contract aan de Contractenmodule om de directe kosten uit de facturen automatisch te laten meetellen.'} />
      </div>

      <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3 space-y-3">
        <div className="text-xs font-semibold text-gray-700">Aandeel van Marco in het binnenhalen</div>
        <div className="grid grid-cols-2 gap-3">
          <JaNee label="Appointment door Marco?" value={f.appointment_door_marco} onChange={(v) => set('appointment_door_marco', v)} />
          <JaNee label="Closed door Marco?" value={f.closed_door_marco} onChange={(v) => set('closed_door_marco', v)} />
        </div>
        <div className="grid grid-cols-2 gap-3 items-end">
          <Veld label="Eigen percentage (%)" value={f.toerekening_pct} onChange={(v) => set('toerekening_pct', v)} inputMode="decimal" placeholder="automatisch"
            hint={perDienst ? 'Opgesplitst per dienst: dat gaat voor.' : lead ? `Leeg = ${lead.kort}: ${lead.pct}%.` : 'Leeg = 50% afspraak + 50% closen.'} />
          <p className="text-[11px] text-gray-500 pb-2">Toerekening: <b>{Math.round(factor * 100)}%</b>{f.toerekening_pct.trim() !== '' && !perDienst ? ' (eigen percentage)' : ''}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Keuze label="Status contract" value={f.status} onChange={(v) => set('status', v as ContractStatus)}
          opties={(Object.keys(STATUS_LABEL) as ContractStatus[]).map((k) => ({ v: k, l: STATUS_LABEL[k] }))} />
        <JaNee label="Betalingen op schema?" value={f.betalingen_op_schema} onChange={(v) => set('betalingen_op_schema', v)} />
      </div>
      {f.status === 'stopgezet' && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3 space-y-3">
          <div className="text-xs font-semibold text-amber-900 flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5" />Vroegtijdig stopgezet — Marco's vesting telt op wat de klant werkelijk betaalde</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Veld label="Werkelijk betaald door de klant (€ excl. btw)" value={f.betaald_bij_stop} onChange={(v) => set('betaald_bij_stop', v)} inputMode="decimal" placeholder="bv. 3.000"
              hint={betaaldVolgensFacturen > 0 ? `Volgens de gekoppelde facturen: ${formatEuro(betaaldVolgensFacturen)} betaald.` : 'Leeg = telt voor €0 tot het ingevuld is.'} />
            <Veld label="Reden stop" value={f.reden_stop} onChange={(v) => set('reden_stop', v)} />
          </div>
          <StopBerekening totaal={totaal} betaald={betaaldBijStop} factor={factor} vast={vast} />
        </div>
      )}
      {f.status === 'niet_betaler' && (
        <div className="rounded-xl border border-red-200 bg-red-50/60 p-3 space-y-3">
          <div className="text-xs font-semibold text-red-800 flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5" />Niet-betaler — de waarde wordt €0 in de aandelenpot</div>
          <div className="grid grid-cols-2 gap-3">
            <Veld label="Laatste betaalde maand" type="date" value={f.laatste_betaalde_maand} onChange={(v) => set('laatste_betaalde_maand', v)} hint="Bepaalt wat er werkelijk ontvangen is." />
            <Veld label="Reden wanbetaling" value={f.reden_stop} onChange={(v) => set('reden_stop', v)} />
          </div>
        </div>
      )}
      <Veld label="Notitie" value={f.notitie} onChange={(v) => set('notitie', v)} />

      {/* Wat dit contract oplevert, live. */}
      <div className="rounded-lg bg-gray-50 border border-gray-200 p-3 text-sm grid grid-cols-1 min-[420px]:grid-cols-3 gap-3">
        <div><div className="text-[11px] text-gray-500">Totaal</div><div className="font-semibold">{totaal === null ? '—' : formatEuro(totaal)}</div></div>
        <div><div className="text-[11px] text-gray-500">Netto kwalificerend</div><div className="font-semibold">{netto === null ? '—' : formatEuro(netto)}</div></div>
        <div><div className="text-[11px] text-gray-500">Meetellend</div><div className="font-semibold">{meetellendLive === null ? '—' : formatEuro(meetellendLive)}</div></div>
        {totaal !== null && netto !== null && factor < 1 && !gestopt && f.betalingen_op_schema && (
          <div className="col-span-3 text-[11px] text-gray-600">
            Marco {Math.round(factor * 100)}%: {formatEuro(totaal * factor)} omzet{totaal - netto > 0 ? <> − {formatEuro((totaal - netto) * factor)} kosten ({Math.round(factor * 100)}% van {formatEuro(totaal - netto)})</> : null} = {formatEuro(netto * factor)}
          </div>
        )}
      </div>
      <p className="text-[11px] text-gray-500">Jaartarieven: Jaar 1 {formatEuro(inst.jaar1_tarief)}, Jaar 2 {formatEuro(inst.jaar2_tarief)}, Jaar 3 {formatEuro(inst.jaar3_tarief)} per procent boven {pct(inst.einde_goedkope_schijf)}.</p>
    </Dialoog>
  )
}

function WamDialoog({ rij, klanten, module, onClose }: { rij: WamRij | null; klanten: Klant[]; module: ModuleContract[]; onClose: () => void }) {
  const sluit = useSluitNaVerversen(onClose)
  const [f, setF] = useState({
    nr: rij?.nr ?? '', klant: rij?.klant ?? '', client_id: rij?.client_id ?? '', contract_id: rij?.contract_id ?? '',
    contractwaarde: rij?.contractwaarde?.toString() ?? '',
    netto_ontvangen: rij?.netto_ontvangen?.toString() ?? '', status: rij?.status ?? 'actief',
    betalingen_op_schema: rij?.betalingen_op_schema ?? true, notitie: rij?.notitie ?? '',
    start_datum: rij?.start_datum ?? '', contract_maanden: rij?.contract_maanden?.toString() ?? '',
    bedrag_per_factuur: rij?.bedrag_per_factuur?.toString() ?? '', frequentie: (rij?.frequentie ?? 'maandelijks') as Frequentie,
    btw_pct: rij?.btw_pct?.toString() ?? '21', omschrijving: rij?.omschrijving ?? '',
  })
  const [bezig, setBezig] = useState(false)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }))

  // Klant uit het klantenbestand kiezen vult de naam in; een vrije naam mag ook.
  const kiesKlant = (id: string) => {
    const k = klanten.find((x) => x.id === id)
    setF((p) => ({ ...p, client_id: id, klant: k ? k.naam : p.klant }))
  }

  // Meelezen: hoeveel termijnen levert dit schema op, en wat is de prognose?
  const schema = wamSchema({
    start_datum: f.start_datum || null, contract_maanden: leesGetal(f.contract_maanden), bedrag_per_factuur: leesGetal(f.bedrag_per_factuur),
    frequentie: f.frequentie, btw_pct: leesGetal(f.btw_pct) ?? 21,
  })
  const prognoseSchema = schema.reduce((t, x) => t + x.bedrag_excl, 0)
  const historiek = leesGetal(f.netto_ontvangen) ?? 0
  const gefactureerdeTermijnen = rij ? null : 0 // enkel informatief bij nieuw

  const [begin] = useState(f)
  const bewaar = async () => {
    setBezig(true)
    try {
      const velden = (x: typeof f): Record<string, unknown> => ({ ...x, nr: x.nr || undefined, client_id: x.client_id || null, contract_id: x.contract_id || null })
      const body: Record<string, unknown> = rij ? { resource: 'wam', id: rij.id, ...enkelGewijzigd(velden(f), velden(begin)) } : { resource: 'wam', ...velden(f) }
      // Zonder schema geen prognose: contractwaarde = wat het schema oplevert, tenzij bewust anders ingevuld.
      if (!f.contractwaarde && prognoseSchema > 0) body.contractwaarde = prognoseSchema + historiek
      const r = await fetch('/api/admin/vesting', { method: rij ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      toast.success(rij ? 'WAM-klant bijgewerkt — de geplande termijnen volgen het schema.' : 'WAM-klant toegevoegd met facturatieschema.')
      sluit()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt'); setBezig(false) }
  }
  return (
    <Dialoog titel={rij ? `${rij.nr} — ${rij.klant}` : 'Nieuwe WAM-klant'} onClose={onClose} onSave={bewaar} bezig={bezig} breed>
      <div className="grid grid-cols-2 gap-3">
        <Keuze label="Klant uit het klantenbestand" value={f.client_id} onChange={kiesKlant}
          opties={[{ v: '', l: '— Niet gekoppeld —' }, ...klanten.map((k) => ({ v: k.id, l: k.naam }))]} />
        <Veld label="Naam op de factuur *" value={f.klant} onChange={(v) => set('klant', v)} hint="Wordt ingevuld vanuit het klantenbestand; vrij aanpasbaar." />
        <div className="col-span-2">
          <Keuze label="Contract uit de Contractenmodule" value={f.contract_id} onChange={(v) => set('contract_id', v)}
            opties={[{ v: '', l: '— Geen koppeling —' }, ...module.slice().sort((a, b) => (a.klant ?? '').localeCompare(b.klant ?? '') || a.titel.localeCompare(b.titel)).map((m) => ({ v: m.id, l: `${m.klant ? m.klant + ' · ' : ''}${m.titel} (${CONTRACT_STATUS_LABEL[m.status] ?? m.status})` }))]} />
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3 space-y-3">
        <div className="text-xs font-semibold text-gray-700 flex items-center gap-1.5"><Receipt className="h-3.5 w-3.5" />Facturatieschema</div>
        <div className="grid grid-cols-2 gap-3">
          <Veld label="Start facturatie" type="date" value={f.start_datum} onChange={(v) => set('start_datum', v)} hint="Datum van de eerste factuur." />
          <Veld label="Lengte contract (maanden)" value={f.contract_maanden} onChange={(v) => set('contract_maanden', v)} inputMode="decimal" placeholder={f.frequentie === 'eenmalig' ? 'n.v.t.' : 'bv. 12'} />
          <Veld label="Prijs per factuur (€ excl. btw)" value={f.bedrag_per_factuur} onChange={(v) => set('bedrag_per_factuur', v)} inputMode="decimal" />
          <Keuze label="Frequentie facturatie" value={f.frequentie} onChange={(v) => set('frequentie', v as Frequentie)} opties={FREQUENTIES.map((x) => ({ v: x.key, l: x.label }))} />
          <Veld label="Btw %" value={f.btw_pct} onChange={(v) => set('btw_pct', v)} inputMode="decimal" />
          <Veld label="Omschrijving op de factuur" value={f.omschrijving} onChange={(v) => set('omschrijving', v)} placeholder="bv. Websitebeheer" />
        </div>
        <div className="rounded-lg bg-white border border-gray-200 p-2.5 text-xs text-gray-600">
          {schema.length === 0 ? (
            <>Vul start, prijs en frequentie in (en de looptijd, tenzij eenmalig) — dan maakt de app de termijnen aan.</>
          ) : (
            <><b>{schema.length}</b> {schema.length === 1 ? 'termijn' : 'termijnen'} van {formatEuro(schema[0].bedrag_excl)} excl. btw, van {formatDate(schema[0].factuurdatum)} t.e.m. {formatDate(schema[schema.length - 1].factuurdatum)} — prognose <b>{formatEuro(prognoseSchema)}</b>{historiek > 0 ? <> + {formatEuro(historiek)} historiek = <b>{formatEuro(prognoseSchema + historiek)}</b></> : null}.
              {rij && <span className="block text-gray-400 mt-1">Termijnen die al gefactureerd of betaald zijn, blijven ongewijzigd.</span>}</>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Veld label="Al ontvangen vóór de app (€)" value={f.netto_ontvangen} onChange={(v) => set('netto_ontvangen', v)} inputMode="decimal" hint="Historiek: betalingen van vóór de facturatie via de app. Telt mee voor het aandeel." />
        <Veld label="Contractwaarde (€)" value={f.contractwaarde} onChange={(v) => set('contractwaarde', v)} inputMode="decimal" placeholder={prognoseSchema > 0 ? `${Math.round(prognoseSchema + historiek)} uit het schema` : ''} hint="Leeg = afgeleid uit het schema." />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Keuze label="Status" value={f.status} onChange={(v) => set('status', v as ContractStatus)}
          opties={(Object.keys(STATUS_LABEL) as ContractStatus[]).map((k) => ({ v: k, l: STATUS_LABEL[k] }))} />
        <JaNee label="Betalingen op schema?" value={f.betalingen_op_schema} onChange={(v) => set('betalingen_op_schema', v)} />
      </div>
      <Veld label="Notitie" value={f.notitie} onChange={(v) => set('notitie', v)} />
      {gefactureerdeTermijnen === 0 && null}
    </Dialoog>
  )
}

/** De termijnen van één WAM-klant: factuur aanmaken, betaald zetten, annuleren. */
function Termijnen({ rij, onExtra }: { rij: WamRijBerekend; onExtra: () => void }) {
  const router = useRouter()
  const [bezig, setBezig] = useState<string | null>(null)
  const [bewerk, setBewerk] = useState<WamTermijn | null>(null)
  const [weg, setWeg] = useState<WamTermijn | null>(null)
  // De pagina ververst server-side; dat duurt even. De knop blijft draaien
  // tot de nieuwe data er echt staat, anders lijkt de klik niets te doen.
  const [ververst, startVerversen] = useTransition()
  useEffect(() => { if (!ververst) setBezig(null) }, [ververst])

  const klaar = () => startVerversen(() => router.refresh())
  const patch = async (t: WamTermijn, body: Record<string, unknown>, melding: string) => {
    setBezig(t.id)
    try {
      const r = await fetch('/api/admin/vesting', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resource: 'termijn', id: t.id, ...body }) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      toast.success(melding); klaar()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt'); setBezig(null) }
  }
  const factureer = async (t: WamTermijn) => {
    if (!(await zekerWeten(`Factuur aanmaken voor ${rij.klant} — termijn ${t.volgnr} (${t.periode}, ${formatEuro(t.bedrag_excl)} excl. btw)?\n\nDe factuur komt in Facturen.`))) return
    setBezig(t.id)
    try {
      const r = await fetch('/api/admin/vesting', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resource: 'termijn', action: 'factuur', id: t.id }) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      if (j.warning) toast.warning(j.warning)
      toast.success('Factuur aangemaakt — staat in Facturen en in de planner.'); klaar()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Factuur aanmaken mislukt'); setBezig(null) }
  }
  const verwijder = async (t: WamTermijn) => {
    setBezig(t.id)
    try {
      const r = await fetch(`/api/admin/vesting?resource=termijn&id=${t.id}`, { method: 'DELETE' })
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? 'Verwijderen mislukt')
      toast.success('Termijn verwijderd.'); setWeg(null); klaar()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt'); setBezig(null) }
  }

  const knop = 'inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors disabled:opacity-50'
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="font-semibold text-gray-900">Termijnen — {rij.klant}</div>
        <div className="flex items-center gap-3 flex-wrap text-[11px] text-gray-500">
          <span>Prognose <b className="text-gray-800">{formatEuro(rij.prognose)}</b></span>
          <span>Gefactureerd <b className="text-blue-800">{formatEuro(rij.gefactureerd)}</b></span>
          <span>Betaald <b className="text-green-800">{formatEuro(rij.betaald)}</b></span>
          {rij.openstaand > 0 && <span>Open <b className="text-amber-700">{formatEuro(rij.openstaand)}</b></span>}
          <button onClick={onExtra} className={`${knop} bg-white border-gray-200 text-gray-700 hover:border-gray-400`}><Plus className="h-3 w-3" />Extra termijn</button>
        </div>
      </div>
      {rij.termijnen.length === 0 ? (
        <div className="text-xs text-gray-500 py-2">Nog geen termijnen. Vul het facturatieschema in bij <button onClick={onExtra} className="underline">een losse termijn</button> of via <b>Wijzigen</b>.</div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
          <div className="table-wrap"><KaartTabel><table className="w-full text-sm">
            <thead><tr className="border-b border-gray-100">
              <th className="table-th">#</th><th className="table-th whitespace-nowrap">Periode</th><th className="table-th whitespace-nowrap">Factuurdatum</th><th className="table-th text-right whitespace-nowrap">Excl. btw</th><th className="table-th text-right whitespace-nowrap">Incl. btw</th><th className="table-th">Status</th><th className="table-th">Factuur</th><th className="table-th text-right">Actie</th>
            </tr></thead>
            <tbody className="divide-y divide-gray-50">
              {rij.termijnen.map((t) => {
                const incl = Math.round(t.bedrag_excl * (1 + t.btw_pct / 100) * 100) / 100
                const b = bezig === t.id
                return (
                  <tr key={t.id} className={t.status === 'geannuleerd' ? 'opacity-60' : ''}>
                    <td className="table-td font-mono">{t.volgnr}</td>
                    <td className="table-td whitespace-nowrap">{t.periode}{t.notitie && <div className="text-[10px] text-gray-400 whitespace-normal max-w-[220px]">{t.notitie}</div>}</td>
                    <td className="table-td whitespace-nowrap">{formatDate(t.factuurdatum)}</td>
                    <td className="table-td text-right tabular">{formatEuro(t.bedrag_excl)}</td>
                    <td className="table-td text-right tabular text-gray-500">{formatEuro(incl)}</td>
                    <td className="table-td">
                      {t.status === 'geannuleerd'
                        ? <span className={`status-badge ${TERMIJN_STIJL[t.status]}`}>{TERMIJN_LABEL[t.status]}</span>
                        : <StatusKeuze huidig={t.status} bezig={b} onKies={(s) => patch(t, { status: s }, `Op “${TERMIJN_LABEL[s]}” gezet.`)}
                            uit={t.invoice_id ? { gepland: 'Er bestaat al een factuur. Annuleer de termijn of pas de factuur aan in Facturen.' } : undefined} />}
                      {t.status === 'betaald' && t.betaald_op && <div className="text-[10px] text-gray-400 mt-0.5">betaald op {formatDate(t.betaald_op)}</div>}
                    </td>
                    <td className="table-td">
                      {t.invoice_id ? (
                        <div className="flex items-center gap-2">
                          <Link href={`/admin/invoices?maand=${t.periode}`} className="text-blue-700 hover:underline inline-flex items-center gap-0.5"><Receipt className="h-3 w-3" />Facturen</Link>
                        </div>
                      ) : <span className="text-gray-400">—</span>}
                    </td>
                    <td className="table-td whitespace-nowrap">
                      <div className="flex gap-1 justify-end items-center">
                        {b && <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400" />}
                        {t.status === 'gepland' && (
                          <>
                            <button disabled={b} onClick={() => factureer(t)} className={`${knop} bg-black text-white border-black hover:bg-gray-800`} title="Factuur aanmaken in Facturen"><Receipt className="h-3 w-3" />Factuur maken</button>
                            <button disabled={b} onClick={() => setWeg(t)} className={`${knop} bg-white border-red-200 text-red-600 hover:bg-red-50 hover:border-red-400`} title="Verwijderen"><Trash2 className="h-3 w-3" /></button>
                          </>
                        )}
                        {t.status === 'gefactureerd' && (
                          <button disabled={b} onClick={async () => { if ((await zekerWeten('Termijn annuleren? De factuur wordt mee geannuleerd.'))) patch(t, { status: 'geannuleerd' }, 'Termijn en factuur geannuleerd.') }} className={`${knop} bg-white border-gray-200 text-gray-500 hover:text-red-600 hover:border-red-300`}><Ban className="h-3 w-3" />Annuleer</button>
                        )}
                        {t.status === 'geannuleerd' && (
                          <button disabled={b} onClick={() => patch(t, { status: t.invoice_id ? 'gefactureerd' : 'gepland' }, 'Termijn hersteld.')} className={`${knop} bg-white border-gray-200 text-gray-500 hover:border-gray-400`}><Undo2 className="h-3 w-3" />Herstel</button>
                        )}
                        <button disabled={b} onClick={() => setBewerk(t)} className={`${knop} bg-white border-gray-200 text-gray-600 hover:border-gray-400`} title="Wijzigen"><Pencil className="h-3 w-3" /></button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table></KaartTabel></div>
        </div>
      )}
      {bewerk && <TermijnDialoog termijn={bewerk} klant={rij.klant} onClose={() => setBewerk(null)} />}
      {weg && (
        <Bevestig titel={`Termijn ${weg.volgnr} (${weg.periode}) verwijderen?`} gevaarlijk bezig={bezig === weg.id} bevestigLabel="Verwijderen"
          tekst={<>
            <p>De geplande termijn van {formatEuro(weg.bedrag_excl)} excl. btw verdwijnt uit de prognose van {rij.klant}. Er bestaat nog geen factuur voor, dus in Facturen verandert niets.</p>
            <p className="mt-2 text-gray-500">Let op: hoort de termijn bij het facturatieschema, dan maakt de volgende wijziging van de WAM-klant hem opnieuw aan. Wil je het schema zelf korter, pas dan de looptijd aan.</p>
          </>}
          onBevestig={() => verwijder(weg)} onAnnuleer={() => setWeg(null)} />
      )}
    </div>
  )
}

/**
 * Eén termijn wijzigen: factuurdatum, bedrag, btw, betaaldatum en notitie.
 * Met een factuur volgt de termijn de factuur — dan kan enkel de notitie (en
 * de betaaldatum); bedrag en datum pas je aan in Facturen.
 */
function TermijnDialoog({ termijn: t, klant, onClose }: { termijn: WamTermijn; klant: string; onClose: () => void }) {
  const sluit = useSluitNaVerversen(onClose)
  const metFactuur = !!t.invoice_id
  const [f, setF] = useState({ factuurdatum: t.factuurdatum, bedrag_excl: t.bedrag_excl as number | null, btw_pct: t.btw_pct as number | null, betaald_op: t.betaald_op ?? '', notitie: t.notitie ?? '' })
  const [bezig, setBezig] = useState(false)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }))
  const [begin] = useState(f)
  const bewaar = async () => {
    if (!metFactuur) {
      if (!f.factuurdatum) { toast.error('De factuurdatum is verplicht.'); return }
      if (!f.bedrag_excl || f.bedrag_excl <= 0) { toast.error('Het bedrag moet groter zijn dan nul.'); return }
    }
    const velden = (x: typeof f) => ({
      notitie: x.notitie,
      ...(metFactuur ? {} : { factuurdatum: x.factuurdatum, periode: x.factuurdatum.slice(0, 7), bedrag_excl: x.bedrag_excl, btw_pct: x.btw_pct ?? 21 }),
      ...(t.status === 'betaald' ? { betaald_op: x.betaald_op || null } : {}),
    })
    const body = { resource: 'termijn', id: t.id, ...enkelGewijzigd(velden(f), velden(begin)) }
    setBezig(true)
    try {
      const r = await fetch('/api/admin/vesting', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? 'Opslaan mislukt')
      toast.success('Termijn bijgewerkt.'); sluit()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt'); setBezig(false) }
  }
  return (
    <Dialoog titel={`Termijn ${t.volgnr} — ${klant}`} onClose={onClose} onSave={bewaar} bezig={bezig}>
      {metFactuur ? (
        <div className="rounded-xl border border-blue-100 bg-blue-50/60 p-3 text-xs text-blue-900">
          Voor deze termijn bestaat al een factuur. Bedrag, btw en datum volgen die factuur — pas ze aan in{' '}
          <Link href={`/admin/invoices?maand=${t.periode}`} className="underline">Facturen</Link>. Hier kan je de notitie{t.status === 'betaald' ? ' en de betaaldatum' : ''} wijzigen.
        </div>
      ) : t.status === 'gepland' ? (
        <p className="text-[11px] text-gray-500">Een geplande termijn die je hier aanpast, volgt het facturatieschema niet meer: een latere wijziging van de WAM-klant laat hem ongemoeid.</p>
      ) : null}
      <Veld label="Factuurdatum *" type="date" value={f.factuurdatum} onChange={(v) => set('factuurdatum', v)} disabled={metFactuur} />
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs font-medium text-gray-600">
          Bedrag (€ excl. btw) *
          <GetalInvoer className="input-base mt-1" waarde={f.bedrag_excl} onWaarde={(v) => set('bedrag_excl', v)} min={0} disabled={metFactuur} />
        </label>
        <label className="block text-xs font-medium text-gray-600">
          Btw %
          <GetalInvoer className="input-base mt-1" waarde={f.btw_pct} onWaarde={(v) => set('btw_pct', v)} leeg={21} min={0} max={100} disabled={metFactuur} />
        </label>
      </div>
      {t.status === 'betaald' && (
        <Veld label="Betaald op" type="date" value={f.betaald_op} onChange={(v) => set('betaald_op', v)} hint="Leeg = vandaag." />
      )}
      <Veld label="Notitie" value={f.notitie} onChange={(v) => set('notitie', v)} placeholder="bv. extra pagina's" />
    </Dialoog>
  )
}

/** Een losse termijn buiten het schema (bv. een extra prestatie). */
function ExtraTermijnDialoog({ rij, onClose }: { rij: WamRij; onClose: () => void }) {
  const sluit = useSluitNaVerversen(onClose)
  const [f, setF] = useState({ factuurdatum: vandaagBrussel(), bedrag_excl: rij.bedrag_per_factuur?.toString() ?? '', btw_pct: rij.btw_pct.toString(), notitie: '' })
  const [bezig, setBezig] = useState(false)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }))
  const bewaar = async () => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/vesting', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resource: 'termijn', wam_id: rij.id, ...f, periode: f.factuurdatum.slice(0, 7) }) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      toast.success('Termijn toegevoegd.'); sluit()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt'); setBezig(false) }
  }
  return (
    <Dialoog titel={`Extra termijn — ${rij.klant}`} onClose={onClose} onSave={bewaar} bezig={bezig}>
      <Veld label="Factuurdatum *" type="date" value={f.factuurdatum} onChange={(v) => set('factuurdatum', v)} />
      <div className="grid grid-cols-2 gap-3">
        <Veld label="Bedrag (€ excl. btw) *" value={f.bedrag_excl} onChange={(v) => set('bedrag_excl', v)} inputMode="decimal" />
        <Veld label="Btw %" value={f.btw_pct} onChange={(v) => set('btw_pct', v)} inputMode="decimal" />
      </div>
      <Veld label="Notitie" value={f.notitie} onChange={(v) => set('notitie', v)} placeholder="bv. extra pagina's" />
    </Dialoog>
  )
}

/**
 * De facturen (termijnen) van één vestingcontract: per maand zien of er al een
 * factuur is en of die betaald is; extra facturen buiten het contract loggen;
 * een factuur splitsen (bv. voorschot + saldo); een factuur uit Facturen
 * koppelen — dan volgt de status die factuur.
 */
function ContractTermijnen({ c, facturen }: { c: ContractBerekend; facturen: GekoppeldeFactuur[] }) {
  const router = useRouter()
  const [bezig, setBezig] = useState<string | null>(null)
  const [bewerk, setBewerk] = useState<ContractTermijnBerekend | 'nieuw' | null>(null)
  const [splits, setSplits] = useState<ContractTermijnBerekend | null>(null)
  const [weg, setWeg] = useState<ContractTermijnBerekend | null>(null)
  const [ververst, startVerversen] = useTransition()
  useEffect(() => { if (!ververst) setBezig(null) }, [ververst])
  const klaar = () => startVerversen(() => router.refresh())

  const verzend = async (sleutel: string, method: string, body: Record<string, unknown> | null, melding: string, url = '/api/admin/vesting') => {
    setBezig(sleutel)
    try {
      const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? 'Mislukt')
      toast.success(typeof j.gekoppeld === 'number' ? (j.gekoppeld ? `${j.gekoppeld} factuur/facturen gekoppeld.` : 'Geen nieuwe facturen om te koppelen.') : melding); klaar()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt'); setBezig(null) }
  }
  const patch = (t: ContractTermijnBerekend, body: Record<string, unknown>, melding: string) =>
    verzend(t.id, 'PATCH', { resource: 'contracttermijn', id: t.id, ...body }, melding)

  /**
   * Gekoppelde factuur: de status staat in Facturen, dus daar passen we hem aan,
   * via dezelfde acties als in de Facturen-module (met historiek en logboek).
   * Te factureren = te versturen · Gefactureerd = verstuurd, niet betaald · Betaald = verstuurd én betaald.
   */
  const zetFactuur = async (t: ContractTermijnBerekend, doel: Keuze) => {
    const f = t.factuur
    if (!f) return
    setBezig(t.id)
    const post = async (body: Record<string, unknown>) => {
      const r = await fetch(`/api/admin/invoices/${f.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? 'De factuur aanpassen in Facturen is mislukt.')
    }
    try {
      let verstuurd = f.verstuurd !== false
      const betaald = f.betaald
      // Een betaling registreren of wissen kan enkel op een verstuurde factuur.
      if ((doel !== 'gepland' || betaald) && !verstuurd) { await post({ action: 'status', status: 'verstuurd' }); verstuurd = true }
      if (doel === 'betaald' && !betaald) await post({ action: 'betaling', betaalstatus: 'betaald' })
      if (doel !== 'betaald' && betaald) await post({ action: 'betaling', betaalstatus: 'niet_betaald' })
      if (doel === 'gepland' && verstuurd) await post({ action: 'status', status: 'te_versturen' })
      toast.success(`Factuur ${f.referentie ?? ''} staat nu op “${TERMIJN_LABEL[doel]}”, ook in Facturen.`)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
    klaar()
  }

  const gebruikt = new Set(c.termijnen.map((t) => t.invoice_id).filter(Boolean) as string[])
  const losseFacturen = facturen.filter((f) => !gebruikt.has(f.id) && !f.geannuleerd)
  const knop = 'inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors disabled:opacity-50'

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="font-semibold text-gray-900">Facturen — {c.nr} {c.klant}</div>
        <div className="flex items-center gap-2 flex-wrap">
          {c.contract_id && (
            <button disabled={bezig === 'koppel'} onClick={() => verzend('koppel', 'POST', { resource: 'contracttermijn', action: 'koppel', contract_id: c.id }, '')} className={`${knop} bg-white border-gray-200 text-gray-700 hover:border-gray-400`} title="Facturen uit Facturen van dit contract automatisch koppelen op maand">
              {bezig === 'koppel' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />}Facturen koppelen
            </button>
          )}
          <button onClick={() => setBewerk('nieuw')} className={`${knop} bg-black text-white border-black hover:bg-gray-800`}><Plus className="h-3 w-3" />Factuur toevoegen</button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
        <Box label="Getekende waarde" value={c.totaal === null ? '—' : formatEuro(c.totaal)} sub={`Marco: ${formatEuro(c.meetellend)}`} />
        <Box label="Gefactureerd" value={formatEuro(c.gefactureerd)} color="text-blue-700" />
        <Box label="Betaald" value={formatEuro(c.betaald)} color="text-green-700" />
        <Box label="Openstaand" value={formatEuro(c.openstaand)} color={c.openstaand > 0 ? 'text-amber-700' : undefined} />
        <Box label="Nog te factureren" value={formatEuro(c.nogTeFactureren)} sub={c.extraGefactureerd > 0 ? `+ ${formatEuro(c.extraGefactureerd)} extra` : undefined} />
      </div>
      {c.volledigBetaald && <div className="text-xs text-green-800 bg-green-50 border border-green-200 rounded-lg px-3 py-2">Alles uit het contract is betaald — de waarde telt <b>definitief</b>.</div>}
      {c.termijnVerschil !== null && (
        <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          ⚠ De facturen in het contract ({formatEuro(c.inContract)}) wijken {c.termijnVerschil > 0 ? 'naar boven' : 'naar onder'} af van de getekende waarde ({formatEuro(c.totaal ?? 0)}). Voor de vesting telt de getekende waarde.
        </div>
      )}
      {!c.contract_id && <p className="text-[11px] text-gray-500">Koppel dit vestingcontract aan het contract in de Contractenmodule (via Wijzigen) om facturen uit Facturen automatisch te laten meelopen. Zonder koppeling duid je gefactureerd/betaald hier zelf aan.</p>}

      {c.termijnen.length === 0 ? (
        <div className="text-xs text-gray-500 py-2">Nog geen facturen. Vul maandbedrag en duur (of de totaalwaarde) in via <b>Wijzigen</b>, dan maakt de app ze per maand aan — of voeg er zelf één toe.</div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
          <div className="table-wrap"><KaartTabel><table className="w-full text-sm">
            <thead><tr className="border-b border-gray-100">
              <th className="table-th">#</th><th className="table-th whitespace-nowrap">Maand</th><th className="table-th whitespace-nowrap">Factuurdatum</th><th className="table-th text-right whitespace-nowrap">Excl. btw</th><th className="table-th">In contract</th><th className="table-th">Status</th><th className="table-th">Factuur</th><th className="table-th text-right">Actie</th>
            </tr></thead>
            <tbody className="divide-y divide-gray-50">
              {c.termijnen.map((t) => {
                const b = bezig === t.id
                const viaFactuur = !!t.factuur
                return (
                  <tr key={t.id} className={t.effectief === 'geannuleerd' ? 'opacity-60' : ''}>
                    <td className="table-td font-mono">{t.volgnr}</td>
                    <td className="table-td whitespace-nowrap">{t.periode}{t.notitie && <div className="text-[10px] text-gray-400 whitespace-normal max-w-[220px]">{t.notitie}</div>}</td>
                    <td className="table-td whitespace-nowrap">{formatDate(t.factuurdatum)}</td>
                    <td className="table-td text-right tabular">{formatEuro(t.bedrag_excl)}</td>
                    <td className="table-td">
                      <button disabled={b} onClick={() => patch(t, { in_contract: !t.in_contract }, t.in_contract ? 'Gemarkeerd als extra (buiten contract).' : 'Gemarkeerd als deel van het contract.')}
                        className={`status-badge ${t.in_contract ? 'bg-gray-100 text-gray-700' : 'bg-purple-100 text-purple-800'}`} title="Klik om te wisselen">
                        {t.in_contract ? 'In contract' : 'Extra'}
                      </button>
                    </td>
                    <td className="table-td">
                      {t.effectief === 'geannuleerd'
                        ? <span className={`status-badge ${TERMIJN_STIJL[t.effectief]}`}>{TERMIJN_LABEL[t.effectief]}</span>
                        : <StatusKeuze huidig={t.effectief} bezig={b} onKies={(s) => (viaFactuur ? zetFactuur(t, s) : patch(t, { status: s }, `Op “${TERMIJN_LABEL[s]}” gezet.`))} />}
                      {t.effectief === 'betaald' && (t.factuur?.betaald_op ?? t.betaald_op) && <div className="text-[10px] text-gray-400 mt-0.5">betaald op {formatDate((t.factuur?.betaald_op ?? t.betaald_op)!)}</div>}
                      {viaFactuur && <div className="text-[10px] text-gray-400 mt-0.5">past ook Facturen aan</div>}
                    </td>
                    <td className="table-td">
                      {t.factuur ? (
                        <Link href={`/admin/invoices?maand=${t.factuur.maand ?? t.periode}`} className="text-blue-700 hover:underline inline-flex items-center gap-0.5 whitespace-nowrap"><Receipt className="h-3 w-3" />{t.factuur.referentie ?? 'Factuur'}</Link>
                      ) : t.invoice_id ? <span className="text-[11px] text-gray-400">factuur niet gevonden</span> : <span className="text-gray-400">—</span>}
                    </td>
                    <td className="table-td whitespace-nowrap">
                      <div className="flex gap-1 justify-end items-center">
                        {b && <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400" />}
                        {viaFactuur && (
                          <button disabled={b} onClick={() => patch(t, { invoice_id: null, status: 'gepland' }, 'Factuur ontkoppeld.')} className={`${knop} bg-white border-gray-200 text-gray-500 hover:border-gray-400`} title="Factuur ontkoppelen"><Unlink className="h-3 w-3" /></button>
                        )}
                        {!t.invoice_id && t.effectief !== 'geannuleerd' && (
                          <button disabled={b} onClick={() => setSplits(t)} className={`${knop} bg-white border-gray-200 text-gray-600 hover:border-gray-400`} title="Factuur splitsen (bv. voorschot + saldo)"><Scissors className="h-3 w-3" /></button>
                        )}
                        {t.effectief !== 'geannuleerd' && !viaFactuur && t.effectief !== 'betaald' && (
                          <button disabled={b} onClick={() => patch(t, { status: 'geannuleerd' }, 'Factuur geannuleerd.')} className={`${knop} bg-white border-gray-200 text-gray-500 hover:text-red-600 hover:border-red-300`} title="Annuleren"><Ban className="h-3 w-3" /></button>
                        )}
                        {t.status === 'geannuleerd' && (
                          <button disabled={b} onClick={() => patch(t, { status: 'gepland' }, 'Hersteld.')} className={`${knop} bg-white border-gray-200 text-gray-500 hover:border-gray-400`}><Undo2 className="h-3 w-3" />Herstel</button>
                        )}
                        <button disabled={b} onClick={() => setBewerk(t)} className={`${knop} bg-white border-gray-200 text-gray-600 hover:border-gray-400`} title="Wijzigen"><Pencil className="h-3 w-3" /></button>
                        <button disabled={b} onClick={() => setWeg(t)} className={`${knop} bg-white border-red-200 text-red-600 hover:bg-red-50 hover:border-red-400`} title="Verwijderen"><Trash2 className="h-3 w-3" /></button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table></KaartTabel></div>
        </div>
      )}
      {losseFacturen.length > 0 && (
        <p className="text-[11px] text-gray-500">
          Nog niet gekoppeld uit Facturen: {losseFacturen.map((f) => `${f.referentie ?? 'factuur'} (${f.maand ?? '?'}, ${formatEuro(f.bedrag_excl)})`).join(' · ')} — koppel via ✎ bij de juiste maand of met “Facturen koppelen”.
        </p>
      )}
      {bewerk && <ContractTermijnDialoog c={c} termijn={bewerk === 'nieuw' ? null : bewerk} facturen={facturen} gebruikt={gebruikt} onClose={() => setBewerk(null)} />}
      {splits && <SplitsDialoog termijn={splits} onClose={() => setSplits(null)} />}
      {weg && (
        <Bevestig titel={`Factuur ${weg.volgnr} (${weg.periode}) verwijderen?`} gevaarlijk bezig={bezig === weg.id} bevestigLabel="Verwijderen"
          tekst={<>
            <p>De termijn van {formatEuro(weg.bedrag_excl)} verdwijnt uit het overzicht van {c.klant}. Een gekoppelde factuur in Facturen blijft bestaan.</p>
            <p className="mt-2 text-gray-500">Hoort de termijn bij het maandschema, dan maakt de volgende wijziging van het contract hem opnieuw aan. Wil je het contract korter, pas dan de duur aan.</p>
          </>}
          onBevestig={async () => { await verzend(weg.id, 'DELETE', null, 'Verwijderd.', `/api/admin/vesting?resource=contracttermijn&id=${weg.id}`); setWeg(null) }} onAnnuleer={() => setWeg(null)} />
      )}
    </div>
  )
}

/** Eén factuur van een contract toevoegen of wijzigen. */
function ContractTermijnDialoog({ c, termijn: t, facturen, gebruikt, onClose }: { c: ContractBerekend; termijn: ContractTermijnBerekend | null; facturen: GekoppeldeFactuur[]; gebruikt: Set<string>; onClose: () => void }) {
  const sluit = useSluitNaVerversen(onClose)
  const vandaag = vandaagBrussel()
  const [f, setF] = useState({
    factuurdatum: t?.factuurdatum ?? vandaag, bedrag_excl: (t?.bedrag_excl ?? c.maandbedrag ?? null) as number | null,
    in_contract: t?.in_contract ?? false, status: (t?.status ?? 'gefactureerd') as TermijnStatus,
    betaald_op: t?.betaald_op ?? '', invoice_id: t?.invoice_id ?? '', notitie: t?.notitie ?? '',
  })
  const [bezig, setBezig] = useState(false)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }))
  const keuzes = facturen.filter((x) => !x.geannuleerd && (!gebruikt.has(x.id) || x.id === t?.invoice_id))
  const [begin] = useState(f)
  const bewaar = async () => {
    if (!f.factuurdatum) { toast.error('De factuurdatum is verplicht.'); return }
    if (!f.bedrag_excl || f.bedrag_excl <= 0) { toast.error('Het bedrag moet groter zijn dan nul.'); return }
    const velden = (x: typeof f) => ({
      factuurdatum: x.factuurdatum, periode: x.factuurdatum.slice(0, 7), bedrag_excl: x.bedrag_excl,
      in_contract: x.in_contract, invoice_id: x.invoice_id || null, notitie: x.notitie,
      ...(f.invoice_id ? {} : { status: x.status, ...(f.status === 'betaald' ? { betaald_op: x.betaald_op || null } : {}) }),
    })
    const body = { resource: 'contracttermijn', ...(t ? { id: t.id, ...enkelGewijzigd(velden(f), velden(begin)) } : { contract_id: c.id, ...velden(f) }) }
    setBezig(true)
    try {
      const r = await fetch('/api/admin/vesting', { method: t ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? 'Opslaan mislukt')
      toast.success(t ? 'Factuur bijgewerkt.' : 'Factuur toegevoegd.'); sluit()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt'); setBezig(false) }
  }
  return (
    <Dialoog titel={t ? `Factuur ${t.volgnr} — ${c.klant}` : `Factuur toevoegen — ${c.klant}`} onClose={onClose} onSave={bewaar} bezig={bezig}>
      <div className="grid grid-cols-2 gap-3">
        <Veld label="Factuurdatum *" type="date" value={f.factuurdatum} onChange={(v) => set('factuurdatum', v)} />
        <label className="block text-xs font-medium text-gray-600">
          Bedrag (€ excl. btw) *
          <GetalInvoer className="input-base mt-1" waarde={f.bedrag_excl} onWaarde={(v) => set('bedrag_excl', v)} min={0} />
        </label>
      </div>
      <JaNee label="Staat deze factuur in het contract?" value={f.in_contract} onChange={(v) => set('in_contract', v)} />
      <p className="text-[11px] text-gray-500 -mt-1">Ja = deel van de getekende contractwaarde. Nee = extra (meerwerk): wordt gelogd, telt niet mee voor de vesting.</p>
      {c.contract_id && (
        <Keuze label="Factuur uit Facturen koppelen" value={f.invoice_id} onChange={(v) => set('invoice_id', v)}
          opties={[{ v: '', l: '— Geen (status hier zelf aanduiden) —' }, ...keuzes.map((x) => ({ v: x.id, l: `${x.referentie ?? 'zonder nr.'} · ${x.maand ?? '?'} · ${formatEuro(x.bedrag_excl)}${x.betaald ? ' · betaald' : ''}` }))]} />
      )}
      {!f.invoice_id && (
        <div className="grid grid-cols-2 gap-3">
          <Keuze label="Status" value={f.status} onChange={(v) => set('status', v as TermijnStatus)}
            opties={(['gepland', 'gefactureerd', 'betaald', 'geannuleerd'] as TermijnStatus[]).map((k) => ({ v: k, l: TERMIJN_LABEL[k] }))} />
          {f.status === 'betaald' && <Veld label="Betaald op" type="date" value={f.betaald_op} onChange={(v) => set('betaald_op', v)} hint="Leeg = vandaag." />}
        </div>
      )}
      {f.invoice_id && <p className="text-[11px] text-blue-800 bg-blue-50 border border-blue-100 rounded-lg px-3 py-2">Gekoppeld: gefactureerd en betaald volgen de factuur in Facturen.</p>}
      <Veld label="Notitie" value={f.notitie} onChange={(v) => set('notitie', v)} placeholder="bv. voorschot 50%" />
    </Dialoog>
  )
}

/** Een factuur in twee delen splitsen (bv. 50% voorschot + 50% bij oplevering). */
function SplitsDialoog({ termijn: t, onClose }: { termijn: ContractTermijnBerekend; onClose: () => void }) {
  const sluit = useSluitNaVerversen(onClose)
  const [deel, setDeel] = useState<number | null>(Math.round(t.bedrag_excl * 50) / 100)
  const [datumRest, setDatumRest] = useState(t.factuurdatum)
  const [bezig, setBezig] = useState(false)
  const rest = deel === null ? null : Math.round((t.bedrag_excl - deel) * 100) / 100
  const bewaar = async () => {
    if (deel === null || deel <= 0 || deel >= t.bedrag_excl) { toast.error(`Kies een bedrag tussen €0 en ${formatEuro(t.bedrag_excl)}.`); return }
    setBezig(true)
    try {
      const r = await fetch('/api/admin/vesting', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resource: 'contracttermijn', action: 'splits', id: t.id, bedrag_excl: deel, factuurdatum_rest: datumRest }) })
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? 'Splitsen mislukt')
      toast.success('Factuur gesplitst.'); sluit()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Splitsen mislukt'); setBezig(false) }
  }
  return (
    <Dialoog titel={`Factuur ${t.volgnr} splitsen (${formatEuro(t.bedrag_excl)})`} onClose={onClose} onSave={bewaar} bezig={bezig}>
      <label className="block text-xs font-medium text-gray-600">
        Deel 1 (€ excl. btw) — blijft op {formatDate(t.factuurdatum)}
        <GetalInvoer className="input-base mt-1" waarde={deel} onWaarde={setDeel} min={0} />
      </label>
      <Veld label={`Deel 2: ${rest === null ? '—' : formatEuro(rest)} — factuurdatum`} type="date" value={datumRest} onChange={setDatumRest} />
      <p className="text-[11px] text-gray-500">Beide delen houden dezelfde “in contract”-aanduiding. Samen blijven ze {formatEuro(t.bedrag_excl)}.</p>
    </Dialoog>
  )
}

/** Fragment-wrapper zodat een klant twee tabelrijen mag zijn (rij + termijnen). */
// ── Snel bewerken: alles wat aan een vestingcontract hangt, zonder dialoog ────

function useBewaar() {
  const router = useRouter()
  const [, start] = useTransition()
  const [bezig, setBezig] = useState<string | null>(null)
  const rij = useRef<Promise<unknown>>(Promise.resolve())
  /** Eén bewaring tegelijk: wat je intussen invult, gaat meteen daarna. */
  const bewaar = (sleutel: string, body: Record<string, unknown>, melding: string) => {
    setBezig(sleutel)
    const deze: Promise<boolean> = rij.current.then(async () => {
      try {
        const r = await fetch('/api/admin/vesting', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(j.error || 'Opslaan mislukt')
        toast.success(melding)
        start(() => router.refresh())
        return true
      } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt'); return false } finally { if (rij.current === deze) setBezig(null) }
    })
    rij.current = deze
    return deze
  }
  return { bezig, bewaar }
}

/** Een invoerveld: [tekst, typen, veld verlaten]. Het volgt enkel zijn eigen bewaarde waarde, en niet terwijl je erin typt. */
function useVeld(bewaard: string) {
  const [tekst, setTekst] = useState(bewaard)
  const typt = useRef(false)
  useEffect(() => { if (!typt.current) setTekst(bewaard) }, [bewaard])
  return [tekst, (t: string) => { typt.current = true; setTekst(t) }, () => { typt.current = false }] as const
}

function SnelBewerken({ c, module, onAlles, onKoppel }: { c: ContractBerekend; module: ModuleContract | null; onAlles: () => void; onKoppel: () => void }) {
  const { bezig, bewaar } = useBewaar()
  const eigen = c.toerekening_pct !== null && c.toerekening_pct !== undefined
  const [pctInvoer, setPctInvoer, uitPct] = useVeld(eigen ? String(c.toerekening_pct).replace('.', ',') : '')
  const [kosten, setKosten, uitKosten] = useVeld(String(c.uitgesloten_kosten ?? 0).replace('.', ','))
  const [notitie, setNotitie, uitNotitie] = useVeld(c.notitie ?? '')
  const [betaaldInvoer, setBetaaldInvoer, uitBetaald] = useVeld(getalAlsInvoer(c.betaald_bij_stop, 2))
  const bewaarBetaald = (tekst: string) => {
    const t = tekst.trim()
    const v = t === '' ? null : leesGetal(t)
    if (t !== '' && (v === null || v < 0)) { toast.error('Geef een geldig bedrag.'); return }
    if ((v ?? null) === (c.betaald_bij_stop ?? null)) return
    zet('betaald', { betaald_bij_stop: v }, v === null ? 'Betaald bedrag gewist: telt voor €0.' : `Betaald bij stop: ${formatEuro(v)}.`)
  }
  const zet = (sleutel: string, velden: Record<string, unknown>, melding = 'Bewaard.') => bewaar(sleutel, { resource: 'contract', id: c.id, ...velden }, melding)
  const standaard = Math.round(toerekeningsfactor({ ...c, toerekening_pct: null }) * 100)
  const lead = leadInfo(c.lead_soort)
  const kn = (aan: boolean) => `px-2.5 py-1.5 text-xs font-medium border-l first:border-l-0 border-gray-200 transition-colors ${aan ? 'bg-black text-white' : 'bg-white hover:bg-gray-50'}`
  const bewaarPct = () => {
    const t = pctInvoer.trim()
    if (t === '') { if (eigen) zet('pct', { toerekening_pct: null }, `Toerekening terug automatisch (${standaard}%).`); return }
    const v = Number(t.replace(',', '.'))
    if (!Number.isFinite(v) || v < 0 || v > 100) { toast.error('Geef een percentage tussen 0 en 100.'); return }
    if (eigen && Number(c.toerekening_pct) === v) return
    zet('pct', { toerekening_pct: v }, `Toerekening: ${v}%.`)
  }
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50/60 p-3 space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <h3 className="text-sm font-semibold flex-1 min-w-[160px]">{c.nr} — {c.klant}</h3>
        {bezig && <Loader2 className="h-4 w-4 animate-spin text-gray-400" />}
        <button type="button" onClick={onAlles} className="btn-secondary text-xs"><Pencil className="h-3.5 w-3.5" />Alle gegevens wijzigen</button>
      </div>
      {/* Vroegtijdig stopgezet: vesting op het werkelijk betaalde bedrag. */}
      {c.status === 'stopgezet' && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-2.5 space-y-2">
          <div className="text-[11px] font-medium text-amber-900">Vroegtijdig stopgezet: Marco's vesting telt op wat de klant werkelijk betaalde</div>
          <div className="flex items-end gap-2 flex-wrap">
            <label className="text-[11px] text-gray-600">Werkelijk betaald (€ excl. btw)
              <input className="mt-0.5 block w-36 rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm" inputMode="decimal" placeholder="bv. 3.000" value={betaaldInvoer}
                onChange={(e) => setBetaaldInvoer(e.target.value)} onBlur={() => { uitBetaald(); bewaarBetaald(betaaldInvoer) }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} aria-label="Werkelijk betaald bedrag" />
            </label>
            {c.betaald > 0 && Math.abs(c.betaald - (c.betaald_bij_stop ?? -1)) >= 0.01 && (
              <button type="button" disabled={!!bezig} onClick={() => bewaarBetaald(String(c.betaald))} className="btn-secondary text-xs" title="Het bedrag dat volgens de gekoppelde facturen betaald is">
                {formatEuro(c.betaald)} uit de facturen overnemen
              </button>
            )}
          </div>
          <StopBerekening totaal={c.totaal} betaald={c.opBetaaldBedrag ? c.betaald_bij_stop ?? 0 : null} factor={c.factor} vast={c.opVastBedrag ? c.meetellend : null} />
        </div>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {/* Gekoppeld contract */}
        <div className="rounded-lg border border-gray-200 bg-white p-2.5 space-y-1.5">
          <div className="text-[11px] font-medium text-gray-500">Contract</div>
          <div className="flex items-center gap-2 flex-wrap text-sm">
            {c.contract_id
              ? <Link href={`/admin/contracts/${c.contract_id}`} className="text-blue-700 hover:underline inline-flex items-center gap-1 min-w-0 truncate"><Link2 className="h-3.5 w-3.5 shrink-0" />{module?.titel ?? 'Contract'}{module?.status ? <span className="text-gray-400 text-xs"> · {CONTRACT_STATUS_LABEL[module.status] ?? module.status}</span> : null}</Link>
              : <span className="text-gray-500">Niet gekoppeld</span>}
            <button type="button" onClick={onKoppel} disabled={!!bezig} className="btn-secondary text-xs ml-auto">{c.contract_id ? 'Ander contract' : 'Koppelen'}</button>
            {c.contract_id && <button type="button" disabled={!!bezig} onClick={async () => { if ((await zekerWeten('Dit vestingcontract loskoppelen van het contract? Facturen van dat contract worden ook losgemaakt van de termijnen.'))) zet('koppel', { contract_id: null }, 'Contract losgekoppeld.') }} className="btn-secondary text-xs" title="Loskoppelen"><Unlink className="h-3.5 w-3.5" /></button>}
          </div>
        </div>
        {/* Toerekening */}
        <div className="rounded-lg border border-gray-200 bg-white p-2.5 space-y-1.5">
          <div className="text-[11px] font-medium text-gray-500 flex items-center justify-between">Toerekening Marco <b className="text-gray-900 text-sm">{Math.round(c.factor * 100)}%</b></div>
          {!!c.verdeling?.length && <div className="text-[11px] text-amber-800">Opgesplitst per dienst ({c.verdeling.map((d) => d.dienst).join(', ')}). Dat gaat voor; aanpassen doe je in het contract op Vesting.</div>}
          {lead && !c.verdeling?.length && <div className="text-[11px] text-gray-600">{lead.label}: {lead.pct}%, zolang er geen eigen percentage is.</div>}
          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="inline-flex rounded-lg border border-gray-200 overflow-hidden">
              {[0, 25, 50, 75, 100].map((v) => (
                <button key={v} type="button" disabled={!!bezig} onClick={() => zet('pct', { toerekening_pct: v }, `Toerekening: ${v}%.`)} className={kn(eigen && Number(c.toerekening_pct) === v)}>{v}%</button>
              ))}
            </div>
            <input className="w-20 rounded-lg border border-gray-200 px-2 py-1.5 text-xs" inputMode="decimal" placeholder="eigen %" value={pctInvoer}
              onChange={(e) => setPctInvoer(e.target.value)} onBlur={() => { uitPct(); bewaarPct() }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} aria-label="Eigen percentage" />
            <button type="button" disabled={!!bezig || !eigen} onClick={() => zet('pct', { toerekening_pct: null }, `Toerekening terug automatisch (${standaard}%).`)} className={`text-xs underline ${eigen ? 'text-gray-700' : 'text-gray-300'}`}>automatisch ({standaard}%)</button>
          </div>
          {c.opBetaaldBedrag ? (
            <div className="text-[11px] text-gray-600">{Math.round(c.factor * 100)}% van {formatEuro(c.betaald_bij_stop ?? 0)} betaald = <b>{formatEuro(c.meetellend)}</b></div>
          ) : c.opVastBedrag ? (
            <div className="text-[11px] text-gray-600">vastgelegd bedrag = <b>{formatEuro(c.meetellend)}</b></div>
          ) : c.totaal !== null && (
            <div className="text-[11px] text-gray-600">
              {Math.round(c.factor * 100)}% van {formatEuro(c.totaal)} omzet{c.kostenAftrek > 0 ? <> − {Math.round(c.factor * 100)}% van {formatEuro(c.kostenAftrek)} kosten</> : null} = <b>{formatEuro(c.netto === null ? 0 : c.netto * c.factor)}</b>
              {c.meetellend === 0 && c.netto !== null && c.netto > 0 ? <span className="text-gray-400"> (telt nu niet mee: {ERKENNING_LABEL[c.erkenning].toLowerCase()})</span> : null}
            </div>
          )}
          <div className="flex gap-3 flex-wrap text-xs">
            <label className="inline-flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={c.appointment_door_marco} disabled={!!bezig} onChange={(e) => zet('app', { appointment_door_marco: e.target.checked })} />Appointment door Marco</label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer"><input type="checkbox" checked={c.closed_door_marco} disabled={!!bezig} onChange={(e) => zet('closed', { closed_door_marco: e.target.checked })} />Closed door Marco</label>
          </div>
        </div>
        {/* Status en betalingen */}
        <div className="rounded-lg border border-gray-200 bg-white p-2.5 space-y-1.5">
          <div className="text-[11px] font-medium text-gray-500">Status</div>
          <div className="flex items-center gap-2 flex-wrap">
            <select className="rounded-lg border border-gray-200 px-2 py-1.5 text-xs bg-white" value={c.status} disabled={!!bezig} onChange={(e) => zet('status', { status: e.target.value }, `Status: ${STATUS_LABEL[e.target.value as ContractStatus]}.`)} aria-label="Status">
              {(Object.keys(STATUS_LABEL) as ContractStatus[]).map((k) => <option key={k} value={k}>{STATUS_LABEL[k]}</option>)}
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer"><input type="checkbox" checked={c.betalingen_op_schema} disabled={!!bezig} onChange={(e) => zet('schema', { betalingen_op_schema: e.target.checked })} />Betalingen op schema</label>
          </div>
        </div>
        {/* Kosten */}
        <div className="rounded-lg border border-gray-200 bg-white p-2.5 space-y-1.5">
          <div className="text-[11px] font-medium text-gray-500">Uitgesloten kosten (€){(c.directe_kosten_facturen ?? 0) > 0 && <span className="font-normal"> · uit facturen {formatEuro(c.directe_kosten_facturen ?? 0)}</span>}</div>
          <input className="w-32 rounded-lg border border-gray-200 px-2 py-1.5 text-xs" inputMode="decimal" value={kosten} onChange={(e) => setKosten(e.target.value)} aria-label="Uitgesloten kosten"
            onBlur={() => { uitKosten(); const v = kosten.trim() ? leesGetal(kosten) : 0; if (v === null || v < 0) { toast.error('Geef een geldig bedrag.'); return } if (v !== Number(c.uitgesloten_kosten ?? 0)) zet('kosten', { uitgesloten_kosten: v }) }}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
        </div>
      </div>
      <textarea className="w-full rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs bg-white" rows={2} placeholder="Notitie" value={notitie} onChange={(e) => setNotitie(e.target.value)}
        onBlur={() => { uitNotitie(); if ((notitie.trim() || null) !== (c.notitie ?? null)) zet('notitie', { notitie: notitie.trim() || null }, 'Notitie bewaard.') }} aria-label="Notitie" />
    </div>
  )
}

/** Een contract uit de Contractenmodule koppelen aan een vestingcontract of WAM-klant: zoeken, één klik. */
function KoppelContract({ doel, module, onClose }: { doel: { resource: 'contract' | 'wam'; id: string; titel: string; huidig: string | null; client_id: string | null }; module: ModuleContract[]; onClose: () => void }) {
  const router = useRouter()
  const [, start] = useTransition()
  const [zoek, setZoek] = useState('')
  const [bezig, setBezig] = useState<string | null>(null)
  const q = zoek.trim().toLowerCase()
  const lijst = module
    .filter((m) => !q || `${m.titel} ${m.klant ?? ''}`.toLowerCase().includes(q))
    .sort((a, b) => Number(b.client_id === doel.client_id && !!doel.client_id) - Number(a.client_id === doel.client_id && !!doel.client_id) || (a.klant ?? '').localeCompare(b.klant ?? '') || a.titel.localeCompare(b.titel))
    .slice(0, 80)
  const koppel = async (contractId: string | null) => {
    if (bezig) return
    setBezig(contractId ?? 'los')
    try {
      const r = await fetch('/api/admin/vesting', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resource: doel.resource, id: doel.id, contract_id: contractId }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Koppelen mislukt')
      toast.success(contractId ? (doel.resource === 'contract' ? 'Contract gekoppeld — facturen van dat contract worden automatisch aan de termijnen gekoppeld.' : 'Contract gekoppeld.') : 'Contract losgekoppeld.')
      start(() => { router.refresh(); onClose() })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Koppelen mislukt'); setBezig(null) }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40" role="dialog" aria-modal="true">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[85dvh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 space-y-2">
          <div className="flex items-center justify-between gap-2"><h3 className="font-semibold truncate">Contract koppelen · {doel.titel}</h3><button type="button" onClick={onClose} className="h-8 w-8 flex items-center justify-center rounded-lg hover:bg-gray-100" aria-label="Sluiten"><X className="h-4 w-4" /></button></div>
          <input {...zoekVeld()} autoFocus className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" placeholder="Zoek op klant of contracttitel" value={zoek} onChange={(e) => setZoek(e.target.value)} />
        </div>
        <ul className="flex-1 overflow-y-auto divide-y divide-gray-100 text-sm">
          {lijst.map((m) => (
            <li key={m.id} className={`px-5 py-2.5 flex items-center gap-3 ${m.id === doel.huidig ? 'bg-gray-100' : ''}`}>
              <div className="flex-1 min-w-0">
                <div className="truncate font-medium">{m.titel}</div>
                <div className="text-[11px] text-gray-500 truncate">{m.klant ?? 'geen klant'} · {CONTRACT_STATUS_LABEL[m.status] ?? m.status}{m.signed_at ? ` · getekend ${formatDate(m.signed_at)}` : ''}{m.client_id && m.client_id === doel.client_id ? ' · zelfde klant' : ''}</div>
              </div>
              {m.id === doel.huidig
                ? <span className="text-xs text-gray-500">gekoppeld</span>
                : <button type="button" disabled={!!bezig} onClick={() => koppel(m.id)} className="btn-primary text-xs">{bezig === m.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Link2 className="h-3.5 w-3.5" />}Koppelen</button>}
            </li>
          ))}
          {lijst.length === 0 && <li className="px-5 py-4 text-xs text-gray-400">Geen contract gevonden.</li>}
        </ul>
        <div className="px-5 py-3 border-t border-gray-100 flex justify-between gap-2">
          {doel.huidig ? <button type="button" disabled={!!bezig} onClick={() => koppel(null)} className="btn-secondary text-sm"><Unlink className="h-4 w-4" />Loskoppelen</button> : <span />}
          <button type="button" onClick={onClose} className="btn-secondary text-sm">Sluiten</button>
        </div>
      </div>
    </div>
  )
}

function WamRijen({ children }: { children: React.ReactNode }) { return <>{children}</> }

function KostDialoog({ rij, onClose }: { rij: WamKost | null; onClose: () => void }) {
  const sluit = useSluitNaVerversen(onClose)
  const [f, setF] = useState({ datum: rij?.datum ?? vandaagBrussel(), omschrijving: rij?.omschrijving ?? '', bedrag: rij?.bedrag?.toString() ?? '' })
  const [bezig, setBezig] = useState(false)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((p) => ({ ...p, [k]: v }))
  const [begin] = useState(f)
  const bewaar = async () => {
    setBezig(true)
    try {
      const body = { resource: 'kost', ...(rij ? { id: rij.id, ...enkelGewijzigd(f, begin) } : f) }
      const r = await fetch('/api/admin/vesting', { method: rij ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      toast.success('Opgeslagen.'); sluit()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt'); setBezig(false) }
  }
  return (
    <Dialoog titel={rij ? 'Kost wijzigen' : 'Kost bij WAM'} onClose={onClose} onSave={bewaar} bezig={bezig}>
      <Veld label="Datum" type="date" value={f.datum} onChange={(v) => set('datum', v)} />
      <Veld label="Omschrijving *" value={f.omschrijving} onChange={(v) => set('omschrijving', v)} placeholder="bv. Afsluitkosten boekhouding" />
      <Veld label="Bedrag (€)" value={f.bedrag} onChange={(v) => set('bedrag', v)} inputMode="decimal" />
    </Dialoog>
  )
}

function Instellingen({ inst }: { inst: VestingInstellingen }) {
  const router = useRouter()
  const [f, setF] = useState<Record<string, string>>(Object.fromEntries(Object.entries(inst).map(([k, v]) => [k, String(v)])))
  const begin = useRef(f)
  const [bezig, setBezig] = useState(false)
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }))
  const bewaar = async () => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/vesting', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ resource: 'instellingen', ...enkelGewijzigd(f, begin.current) }) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      begin.current = f
      toast.success('Instellingen opgeslagen.'); router.refresh()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt') } finally { setBezig(false) }
  }
  const P = (k: string, label: string, hint?: string) => (
    <Veld label={label} value={f[k]} onChange={(v) => set(k, v)} inputMode="decimal" hint={hint} />
  )
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 space-y-4">
        <div className="card-base space-y-3">
          <h2 className="font-semibold">Aandelen</h2>
          <div className="grid grid-cols-2 gap-3">
            {P('max_aandeel_marco', 'Maximaal aandeel Marco (fractie)', '0,33 = 33%')}
            {P('vast_aandeel_chiara', 'Vast aandeel Chiara')}
            {P('startaandeel_marco', 'Startaandeel Marco')}
            {P('startaandeel_bram', 'Startaandeel Bram')}
          </div>
        </div>
        <div className="card-base space-y-3">
          <h2 className="font-semibold">Tarieven</h2>
          <div className="grid grid-cols-2 gap-3">
            {P('wam_bedrag_per_pct', 'WAM: € netto per 1%')}
            {P('wam_max_aandeel', 'Maximaal aandeel via WAM (fractie)')}
            {P('regulier_tarief', 'Regulier tarief (€ per 1%)', 'Geldt tot het totaal hieronder.')}
            {P('einde_goedkope_schijf', 'Einde goedkope schijf (fractie)', '0,10 = tot 10% in totaal, WAM inbegrepen.')}
          </div>
        </div>
        <div className="card-base space-y-3">
          <h2 className="font-semibold">Contractjaren — tarief boven de goedkope schijf</h2>
          {(['jaar1', 'jaar2', 'jaar3'] as const).map((j, i) => (
            <div key={j} className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <Veld label={`Jaar ${i + 1} — van`} type="date" value={f[`${j}_start`]} onChange={(v) => set(`${j}_start`, v)} />
              <Veld label="t.e.m." type="date" value={f[`${j}_eind`]} onChange={(v) => set(`${j}_eind`, v)} />
              <div className="col-span-2 sm:col-span-1">{P(`${j}_tarief`, '€ omzet per 1%')}</div>
            </div>
          ))}
        </div>
        <button onClick={bewaar} disabled={bezig} className="btn-primary text-sm">
          {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Instellingen opslaan
        </button>
      </div>
      <div className="card-base text-sm text-gray-700 space-y-2">
        <h2 className="font-semibold">Contractregels</h2>
        <ol className="list-decimal pl-4 space-y-1.5">
          <li>Het contractjaar wordt bepaald door de datum waarop het contract wordt ondertekend.</li>
          <li>Een contract uit Jaar 1 behoudt het tarief van Jaar 1, ook als de dienst in Jaar 2 wordt uitgevoerd.</li>
          <li>Getekend vóór de start van Jaar 1 telt mee als Jaar 1; getekend na het einde van Jaar 3 telt niet meer.</li>
          <li>De volledige netto contractwaarde op het moment van ondertekening telt mee — voorlopig zolang niet alles uit het contract betaald is.</li>
          <li>Zijn alle facturen uit het contract betaald (of staat het op ‘Voltooid’), dan is de waarde definitief.</li>
          <li>Bij ‘Vroegtijdig stopgezet’ telt enkel wat de klant werkelijk betaalde: betaald bedrag × Marco's percentage (bv. € 3.000 × 50% = € 1.500). Zolang dat bedrag niet ingevuld is, telt het contract voor €0.</li>
          <li>Bij ‘Niet-betaler’ wordt de volledige waarde automatisch €0.</li>
          <li>Toerekening: 50% voor de appointment, 50% voor het closen (samen 100%).</li>
          <li>Extra facturen buiten het contract worden gelogd maar tellen niet mee.</li>
          <li>De goedkope schijf wordt chronologisch op ondertekeningsdatum toegewezen — de app sorteert dat zelf.</li>
        </ol>
      </div>
    </div>
  )
}

// ── Bouwstenen ───────────────────────────────────────────────────────────────

/**
 * Sluit een dialoogvenster pas wanneer de server-side verversing binnen is.
 * De pagina rendert op de server; dat duurt een paar seconden. Zou het venster
 * meteen dichtgaan, dan staart de gebruiker even naar oude cijfers. Binnen één
 * transition houdt React het oude scherm vast tot de nieuwe data er is, en
 * verdwijnt het venster samen met het verschijnen van de nieuwe cijfers.
 */
function useSluitNaVerversen(onClose: () => void) {
  const router = useRouter()
  const [, start] = useTransition()
  return () => start(() => { router.refresh(); onClose() })
}

function Kpi({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div className="stat-card">
      <div className="text-xs text-gray-500 mb-2">{label}</div>
      <div className={`text-2xl font-bold ${color ?? ''}`}>{value}</div>
      {sub && <div className="text-xs text-gray-400 mt-1">{sub}</div>}
    </div>
  )
}
/** De vier cijfers bij een vroegtijdige stop: contractwaarde, betaald, percentage en wat in de vesting komt. */
function StopBerekening({ totaal, betaald, factor, vast }: { totaal: number | null; betaald: number | null; factor: number; vast: number | null }) {
  const pctTekst = `${Math.round(factor * 100)}%`
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">
      <div className="rounded-lg bg-white border border-gray-200 px-2.5 py-2"><div className="text-[11px] text-gray-500">Volledige contractwaarde</div><div className="font-semibold tabular">{totaal === null ? '—' : formatEuro(totaal)}</div></div>
      <div className="rounded-lg bg-white border border-gray-200 px-2.5 py-2"><div className="text-[11px] text-gray-500">Werkelijk betaald</div><div className="font-semibold tabular">{betaald !== null ? formatEuro(betaald) : vast !== null ? '—' : <span className="text-amber-700 font-normal text-xs">nog in te vullen</span>}</div></div>
      <div className="rounded-lg bg-white border border-gray-200 px-2.5 py-2"><div className="text-[11px] text-gray-500">Vestingpercentage Marco</div><div className="font-semibold tabular">{pctTekst}</div></div>
      <div className="rounded-lg bg-gray-900 text-white border border-gray-900 px-2.5 py-2"><div className="text-[11px] text-white/75">In Marco's vesting</div><div className="font-semibold tabular">{formatEuro(vast ?? (betaald === null ? 0 : Math.max(0, betaald) * factor))}</div>
        <div className="text-[10px] text-white/70">{vast !== null ? 'vastgelegd bedrag' : betaald === null ? 'telt voor €0 tot ingevuld' : `${formatEuro(betaald)} × ${pctTekst}`}</div></div>
    </div>
  )
}

function Box({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-gray-50/60 p-3">
      <div className="text-[11px] text-gray-500 mb-1">{label}</div>
      <div className={`text-base font-bold ${color ?? 'text-gray-900'}`}>{value}</div>
      {sub && <div className="text-[11px] text-gray-400">{sub}</div>}
    </div>
  )
}
function Veld({ label, value, onChange, type = 'text', placeholder, hint, inputMode, disabled }: {
  label: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string; hint?: string
  inputMode?: 'decimal' | 'text'; disabled?: boolean
}) {
  return (
    <label className="block text-xs font-medium text-gray-600">
      {label}
      <input type={type} className="input-base mt-1 disabled:bg-gray-50 disabled:text-gray-400" value={value} placeholder={placeholder} inputMode={inputMode}
        disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      {hint && <span className="block text-[11px] text-gray-400 font-normal mt-0.5">{hint}</span>}
    </label>
  )
}
function Keuze({ label, value, onChange, opties }: { label: string; value: string; onChange: (v: string) => void; opties: { v: string; l: string }[] }) {
  return (
    <label className="block text-xs font-medium text-gray-600">
      {label}
      <select className="input-base mt-1" value={value} onChange={(e) => onChange(e.target.value)}>
        {opties.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
      </select>
    </label>
  )
}
function Schakel({ label, value, onChange, opties }: { label: string; value: string; onChange: (v: string) => void; opties: { v: string; l: string }[] }) {
  return (
    <div>
      <div className="text-xs font-medium text-gray-600 mb-1">{label}</div>
      <div className="inline-flex rounded-lg border border-gray-200 p-0.5 bg-white">
        {opties.map((o) => (
          <button key={o.v} type="button" onClick={() => onChange(o.v)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md ${value === o.v ? 'm-pil' : 'text-gray-600 hover:text-black'}`}>{o.l}</button>
        ))}
      </div>
    </div>
  )
}
function JaNee({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <div>
      <div className="text-xs font-medium text-gray-600 mb-1">{label}</div>
      <div className="grid grid-cols-2 gap-1.5">
        {[{ v: true, l: 'Ja' }, { v: false, l: 'Nee' }].map((o) => (
          <button key={String(o.v)} type="button" onClick={() => onChange(o.v)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border ${value === o.v ? 'bg-black text-white border-black' : 'bg-white border-gray-200 text-gray-600 hover:border-gray-400'}`}>{o.l}</button>
        ))}
      </div>
    </div>
  )
}
function Dialoog({ titel, children, onClose, onSave, bezig, breed }: {
  titel: string; children: React.ReactNode; onClose: () => void; onSave: () => void; bezig: boolean; breed?: boolean
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30">
      <div className={`bg-white rounded-2xl shadow-xl w-full ${breed ? 'max-w-2xl' : 'max-w-md'} max-h-[92dvh] flex flex-col overflow-hidden`}>
        <div className="flex items-center justify-between p-5 border-b border-gray-100">
          <h3 className="font-semibold text-gray-900">{titel}</h3>
          <button onClick={onClose} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-gray-100"><X className="h-4 w-4" /></button>
        </div>
        <div className="p-5 space-y-3 overflow-y-auto">{children}</div>
        <div className="p-4 border-t border-gray-100 flex gap-2">
          <button onClick={onSave} disabled={bezig} className="btn-primary flex-1">
            {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Opslaan
          </button>
          <button onClick={onClose} className="btn-secondary">Annuleer</button>
        </div>
      </div>
    </div>
  )
}

// Onbenut maar bewust geëxporteerd: het type dat de tabellen tonen.
export type { ContractBerekend }
