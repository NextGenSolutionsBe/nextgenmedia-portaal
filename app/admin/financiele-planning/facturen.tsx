'use client'

import { useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { ExternalLink, FileSignature, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'
import { BTW_KEUZES, VIA_LABEL, factuurSleutel, sorteerFacturen, type PlanFactuur, type PotentieelContract } from '@/lib/financieel/planning/detail'
import { statusInfo } from '@/lib/contract-status'
import { STATUS_INFO } from '@/lib/facturatie/planner-model'
import { periodeNaam, type Ctx } from './opbouw'
import { Info, Kaart, e0, e2, datumKort, maandLabel } from './gedeeld'

const BADGE: Record<PlanFactuur['via'], string> = {
  peppol: 'bg-green-100 text-green-800',
  app: 'bg-green-100 text-green-800',
  open: 'bg-gray-100 text-gray-600',
  hand: 'bg-blue-100 text-blue-800',
}

/** Eén factuur in een lijst: klant, wat, nummer, waar ze vandaan komt en het bedrag. */
export function FactuurRegel({ c, f, rechts }: { c: Ctx; f: PlanFactuur; rechts?: React.ReactNode }) {
  const klant = f.klant || c.data.klanten[f.client_id ?? ''] || 'Zonder klant'
  return (
    <div className="flex items-start gap-3 py-2 text-sm">
      <div className="w-16 shrink-0 text-xs text-gray-500 tabular-nums pt-0.5">{f.datum ? datumKort(f.datum) : maandLabel(f.maand)}</div>
      <div className="min-w-0 flex-1">
        <div className="font-medium truncate">{klant}</div>
        <div className="text-xs text-gray-500 truncate">
          {f.omschrijving || (f.bron === 'recurring' ? 'Maand van een reeks' : 'Factuur')}{f.nummer ? ` · ${f.nummer}` : ''}{f.bron === 'recurring' ? ' · maandreeks' : ''}{f.contract ? ` · ${f.contract}` : ''}
        </div>
        {f.wacht && <div className="text-xs text-blue-800">{STATUS_INFO.wacht_op_oplevering.label}</div>}
      </div>
      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${BADGE[f.via]}`}>{VIA_LABEL[f.via]}</span>
      <div className="text-right shrink-0">
        <div className="tabular-nums font-semibold">{e2(f.bedrag)}</div>
        {f.btw ? <div className="text-[11px] text-gray-400 tabular-nums">+ {e2(f.btw)} btw</div> : null}
      </div>
      {rechts ?? (f.bron !== 'hand' && (
        <Link href={f.bron === 'invoice' ? `/admin/invoices?factuur=${f.id}` : `/admin/invoices?maand=${f.maand}`} className="shrink-0 text-gray-400 hover:text-gray-900 mt-0.5" aria-label="Openen in Facturen"><ExternalLink className="h-4 w-4" /></Link>
      ))}
    </div>
  )
}

type Invoer = { factuurnummer: string; factuurdatum: string; klant: string; omschrijving: string; bedrag_excl: number | null; btw_pct: number }
const LEEG: Invoer = { factuurnummer: '', factuurdatum: '', klant: '', omschrijving: '', bedrag_excl: null, btw_pct: 21 }

async function post(body: Record<string, unknown>) {
  const r = await fetch('/api/admin/financiele-planning', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Dat lukte niet.')
  return j
}

function Formulier({ id, begin, klanten, onKlaar }: { id: string | null; begin: Invoer; klanten: string[]; onKlaar: () => void }) {
  const router = useRouter()
  const [v, setV] = useState<Invoer>(begin)
  /** Zoals het venster openging: bij aanpassen gaat enkel mee wat je zelf veranderde. */
  const was = useRef(begin)
  const [bezig, setBezig] = useState(false)
  const zet = <K extends keyof Invoer>(k: K, w: Invoer[K]) => setV((x) => ({ ...x, [k]: w }))
  const btw = Math.round((v.bedrag_excl ?? 0) * v.btw_pct) / 100

  const bewaar = async (e: React.FormEvent) => {
    e.preventDefault()
    setBezig(true)
    try {
      await post({ actie: 'factuur.bewaar', id, factuur: id ? enkelGewijzigd(v, was.current) : v })
      toast.success(id ? 'Aangepast.' : `${v.factuurnummer} staat erin.`)
      router.refresh()
      if (id) onKlaar()
      else setV((x) => ({ ...LEEG, factuurdatum: x.factuurdatum, btw_pct: x.btw_pct }))
    } catch (err) { toast.error(err instanceof Error ? err.message : 'Dat lukte niet.') } finally { setBezig(false) }
  }

  return (
    <form onSubmit={bewaar} className="rounded-2xl border border-gray-200 bg-gray-50 p-3 sm:p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold text-sm">{id ? 'Factuur aanpassen' : 'Factuur van vóór de app'}</h3>
        <button type="button" onClick={onKlaar} className="text-gray-400 hover:text-gray-900" aria-label="Sluiten"><X className="h-4 w-4" /></button>
      </div>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
        <label className="block text-sm"><span className="text-xs text-gray-500">Factuurnummer</span>
          <input className="input-base mt-1" value={v.factuurnummer} onChange={(e) => zet('factuurnummer', e.target.value)} placeholder="2027-0012" required autoFocus />
        </label>
        <label className="block text-sm"><span className="text-xs text-gray-500">Factuurdatum</span>
          <input type="date" className="input-base mt-1" value={v.factuurdatum} onChange={(e) => zet('factuurdatum', e.target.value)} required />
        </label>
        <label className="block text-sm"><span className="text-xs text-gray-500">Klant</span>
          <input className="input-base mt-1" value={v.klant} onChange={(e) => zet('klant', e.target.value)} list="planning-klanten" />
          <datalist id="planning-klanten">{klanten.map((k) => <option key={k} value={k} />)}</datalist>
        </label>
        <label className="block text-sm sm:col-span-2 lg:col-span-1"><span className="text-xs text-gray-500">Omschrijving (mag leeg)</span>
          <input className="input-base mt-1" value={v.omschrijving} onChange={(e) => zet('omschrijving', e.target.value)} />
        </label>
        <label className="block text-sm"><span className="text-xs text-gray-500">Bedrag excl. btw</span>
          <GetalInvoer className="input-base mt-1" waarde={v.bedrag_excl} onWaarde={(n) => zet('bedrag_excl', n)} placeholder="0,00" required />
        </label>
        <label className="block text-sm"><span className="text-xs text-gray-500">Btw</span>
          <select className="input-base mt-1" value={v.btw_pct} onChange={(e) => zet('btw_pct', Number(e.target.value))}>
            {BTW_KEUZES.map((p) => <option key={p} value={p}>{p}%</option>)}
          </select>
        </label>
      </div>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <span className="text-xs text-gray-500 tabular-nums">Btw {e2(btw)} · incl. btw {e2((v.bedrag_excl ?? 0) + btw)}</span>
        <button type="submit" disabled={bezig} className="btn-primary inline-flex items-center gap-1.5">
          {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{id ? 'Bewaren' : 'Toevoegen'}
        </button>
      </div>
    </form>
  )
}

/**
 * De omzet van de BV factuur per factuur, in volgorde: wat uit de app vertrok
 * (vanaf de eerste factuur via Peppol), wat zelf ingevoerd werd en wat nog te
 * factureren is, met wat het samen al is.
 */
type Deel = 'gefactureerd' | 'te_factureren' | 'potentieel'

export function Facturen({ c }: { c: Ctx }) {
  const [deel, setDeel] = useState<Deel>('gefactureerd')
  const lopend = c.data.vandaag.slice(0, 7)
  const inPeriode = (m: string) => !c.maand || m === c.maand
  const som = (xs: { bedrag: number }[]) => xs.reduce((t, f) => t + f.bedrag, 0)
  const alle = c.data.facturen.filter((f) => inPeriode(f.maand))
  const gef = alle.filter((f) => f.gefactureerd)
  const kantoor = Object.entries(c.data.kantoorOmzet).filter(([m, b]) => b > 0 && inPeriode(m)).reduce((t, [, b]) => t + b, 0)
  const open = alle.filter((f) => !f.gefactureerd && f.maand >= lopend)
  // Enkel wat in dit boekjaar (of deze maand) valt, zoals bij de andere tabbladen. Zonder facturen telt de waarde.
  const maanden = c.maand ? [c.maand] : c.data.boekjaar.maanden
  const potentieel = c.data.potentieel
    .map((p) => ({ ...p, zonder: !p.facturen.length, facturen: p.facturen.filter((f) => maanden.includes(f.datum.slice(0, 7))) }))
    .filter((p) => p.facturen.length > 0 || (!c.maand && p.zonder))
  const potSom = potentieel.reduce((t, p) => t + (p.facturen.length ? som(p.facturen) : p.waarde ?? 0), 0)
  const tabs: { key: Deel; label: string; bedrag: number }[] = [
    { key: 'gefactureerd', label: 'Gefactureerd', bedrag: som(gef) + kantoor },
    { key: 'te_factureren', label: 'Nog te factureren', bedrag: som(open) },
    { key: 'potentieel', label: 'Potentiële opdrachten', bedrag: potSom },
  ]
  return (
    <div className="space-y-4">
      {/* Op een gsm passen de drie tabbladen niet naast elkaar: opzij schuiven. */}
      <div className="overflow-x-auto -mx-1 px-1"><div className="tab-strook" role="tablist">
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={deel === t.key} onClick={() => setDeel(t.key)} className={`tab-pil ${deel === t.key ? 'actief' : ''}`}>
            {t.label} <span className="tabular-nums opacity-80">{e0(t.bedrag)}</span>
          </button>
        ))}
      </div></div>
      {deel === 'gefactureerd' && <Gefactureerd c={c} />}
      {deel === 'te_factureren' && <TeFactureren c={c} open={open} />}
      {deel === 'potentieel' && <Potentieel c={c} lijst={potentieel} totaal={potSom} />}
    </div>
  )
}

/** Wat nog gefactureerd wordt, deze maand en later, per klant (met het contract erbij). */
function TeFactureren({ c, open }: { c: Ctx; open: PlanFactuur[] }) {
  const lopend = c.data.vandaag.slice(0, 7)
  const klantVan = (f: PlanFactuur) => f.klant || c.data.klanten[f.client_id ?? ''] || 'Zonder klant'
  const groepen = new Map<string, PlanFactuur[]>()
  for (const f of sorteerFacturen(open)) groepen.set(klantVan(f), [...(groepen.get(klantVan(f)) ?? []), f])
  const rijen = Array.from(groepen.entries()).sort((a, b) => b[1].reduce((t, f) => t + f.bedrag, 0) - a[1].reduce((t, f) => t + f.bedrag, 0))
  const totaal = open.reduce((t, f) => t + f.bedrag, 0)
  const achter = c.data.facturen.filter((f) => !f.gefactureerd && f.maand < lopend && (!c.maand || f.maand === c.maand))
  return (
    <Kaart titel="Nog te factureren" sub={periodeNaam(c)}
      info={<p>Facturen bij Te factureren, deze maand en later: vooral uit lopende contracten en maandreeksen. Excl. btw.</p>}>
      <Groot label="Verwachte omzet" cijfer={e0(totaal)} voet={`${open.length} ${open.length === 1 ? 'factuur' : 'facturen'} · ${rijen.length} ${rijen.length === 1 ? 'klant' : 'klanten'}`} />
      {rijen.length === 0 ? <p className="text-sm text-gray-500 py-4">Niets meer te factureren in deze periode.</p> : (
        <div className="space-y-3">
          {rijen.map(([klant, fs]) => (
            <details key={klant} className="rounded-xl border border-gray-200 px-3 py-2" open={rijen.length <= 3}>
              <summary className="flex items-center justify-between gap-3 cursor-pointer text-sm">
                <span className="font-medium min-w-0 truncate">{klant}</span>
                <span className="tabular-nums whitespace-nowrap"><b>{e0(fs.reduce((t, f) => t + f.bedrag, 0))}</b> <span className="text-xs text-gray-500">{fs.length} {fs.length === 1 ? 'factuur' : 'facturen'}</span></span>
              </summary>
              <div className="divide-y divide-gray-100 mt-1">{fs.map((f) => <FactuurRegel key={factuurSleutel(f)} c={c} f={f} />)}</div>
            </details>
          ))}
        </div>
      )}
      {achter.length > 0 && (
        <div className="mt-3 flex items-center gap-2 text-xs text-gray-500">
          <span>{achter.length} {achter.length === 1 ? 'factuur' : 'facturen'} van voorbije maanden ({e0(achter.reduce((t, f) => t + f.bedrag, 0))}) tellen niet mee</span>
          <Info><p>Ze staan nog bij Te factureren, maar een maand die voorbij is telt enkel wat gefactureerd is.</p><p><Link href="/admin/invoices">Naar Facturen</Link></p></Info>
        </div>
      )}
    </Kaart>
  )
}

/** Verstuurde contracten die nog niet getekend zijn: wat we zouden factureren als ze getekend worden. */
function Potentieel({ c, lijst, totaal }: { c: Ctx; lijst: PotentieelContract[]; totaal: number }) {
  const klantVan = (p: PotentieelContract) => p.klant || c.data.klanten[p.client_id ?? ''] || 'Zonder klant'
  return (
    <Kaart titel="Potentiële opdrachten" sub={periodeNaam(c)}
      info={<>
        <p>Contracten die verstuurd zijn maar nog niet getekend: zo veel kunnen we factureren als ze getekend worden. Het telt niet mee in de omzet of de winst.</p>
        <p>Staan de facturen al klaar, dan zie je die. Anders rekent de app ze uit het contract alsof het vandaag getekend wordt. Na het tekenen komen ze bij Nog te factureren.</p>
        <p>Verlopen tekenlinks en contracten die we zelf tekenen staan er niet bij, en een contract dat nog niet verstuurd is enkel als er al facturen klaarstaan.</p>
      </>}>
      <Groot label="Als alles getekend wordt" cijfer={e0(totaal)} voet={`${lijst.length} ${lijst.length === 1 ? 'contract' : 'contracten'}, excl. btw`} />
      {lijst.length === 0 ? <p className="text-sm text-gray-500 py-4">Geen contracten die op een handtekening wachten{c.maand ? ' met een factuur in deze maand' : ''}.</p> : (
        <div className="space-y-3">
          {lijst.map((p) => {
            const bedrag = p.facturen.length ? p.facturen.reduce((t, f) => t + f.bedrag, 0) : p.waarde
            return (
              <div key={p.id} className="rounded-xl border border-gray-200 px-3 py-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-sm truncate">{klantVan(p)}</div>
                    <div className="text-xs text-gray-500 truncate">{p.titel}</div>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {p.nietVerstuurd ? <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-medium text-gray-600">{statusInfo('klaar_voor_verzenden').label}</span> : <>
                        {p.verstuurd && <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[10px] font-medium text-gray-600">Verstuurd {datumKort(p.verstuurd)}</span>}
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${p.geopend ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-500'}`}>{p.geopend ? `Geopend ${datumKort(p.geopend)}` : 'Nog niet geopend'}</span>
                      </>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right">
                      <div className="tabular-nums font-semibold">{bedrag !== null ? e2(bedrag) : '—'}</div>
                      <div className="text-[11px] text-gray-400">{bedrag === null ? 'waarde ontbreekt' : p.waardeIsVoorstel ? 'voorstel' : 'excl. btw'}</div>
                    </div>
                    <Link href={`/admin/contracts/${p.id}`} className="text-gray-400 hover:text-gray-900" aria-label="Contract openen"><FileSignature className="h-4 w-4" /></Link>
                  </div>
                </div>
                {p.facturen.length > 0 ? (
                  <div className="mt-2 divide-y divide-gray-100 border-t border-gray-100">
                    {p.facturen.map((f, i) => (
                      <div key={`${p.id}-${i}`} className="flex items-center justify-between gap-3 py-1.5 text-xs">
                        <span className="w-16 shrink-0 text-gray-500 tabular-nums">{datumKort(f.datum)}</span>
                        <span className="min-w-0 flex-1 truncate">{f.titel}</span>
                        <span className="tabular-nums">{e2(f.bedrag)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-gray-500">{p.deelGefactureerd
                    ? <>Al een deel gefactureerd<Info><p>Er vertrok al een factuur, dus na het tekenen zet de app de rest niet vanzelf klaar. Dat doe je bij het contract, met Facturen genereren.</p></Info></>
                    : <>Nog geen facturen te plannen<Info><p>In het contract staan geen frequentie of looptijd. Na het tekenen leest de app het contract en plant ze de facturen.</p></Info></>}</div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </Kaart>
  )
}

/**
 * De omzet van de BV factuur per factuur, in volgorde: wat uit de app vertrok
 * (vanaf de eerste factuur via Peppol) en wat zelf ingevoerd werd, met wat het
 * samen al is.
 */
function Gefactureerd({ c }: { c: Ctx }) {

  const router = useRouter()
  const [nieuw, setNieuw] = useState(false)
  const [bewerk, setBewerk] = useState<string | null>(null)

  const lijst = useMemo(() => sorteerFacturen(c.data.facturen.filter((f) => f.gefactureerd && (!c.maand || f.maand === c.maand))), [c.data.facturen, c.maand])
  const som = (xs: PlanFactuur[]) => xs.reduce((t, f) => t + f.bedrag, 0)
  const zelf = som(lijst.filter((f) => f.via === 'hand'))
  const app = som(lijst.filter((f) => f.via === 'peppol' || f.via === 'app'))
  const kantoor = Object.entries(c.data.kantoorOmzet).filter(([m, b]) => b > 0 && (!c.maand || m === c.maand)).reduce((t, [, b]) => t + b, 0)
  const klanten = useMemo(() => Array.from(new Set([...Object.values(c.data.klanten), ...c.data.facturen.map((f) => f.klant ?? '')].filter(Boolean))).sort((a, b) => a.localeCompare(b, 'nl')), [c.data])
  const start = c.data.peppolStart ? datumKort(c.data.peppolStart.slice(0, 10)) : null

  const weg = async (f: PlanFactuur) => {
    try {
      await post({ actie: 'factuur.weg', id: f.id })
      router.refresh()
      toast(`${f.nummer} is weggehaald.`, {
        action: { label: 'Ongedaan maken', onClick: () => { post({ actie: 'factuur.terug', id: f.id }).then(() => router.refresh()).catch((e) => toast.error(e instanceof Error ? e.message : 'Dat lukte niet.')) } },
      })
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Dat lukte niet.') }
  }

  let totaal = 0
  return (
    <Kaart titel="Gefactureerd" sub={periodeNaam(c)}
      info={start ? <>
        <p>Vanaf {start} (de eerste factuur via Peppol) telt wat uit de app vertrok. Wat daarvoor uit de oude boekhouding kwam, voer je hier zelf in.</p>
        {c.data.uitgesloten.aantal > 0 && <p>In de app staan daarvan nog {c.data.uitgesloten.aantal} facturen ({e0(c.data.uitgesloten.bedrag)}); die tellen niet mee.</p>}
        <p>Excl. btw. Onder elke factuur staat wat het samen al is.</p>
      </> : <p>Excl. btw. Onder elke factuur staat wat het samen al is.</p>}
      rechts={!nieuw && <button type="button" onClick={() => { setNieuw(true); setBewerk(null) }} className="btn-primary inline-flex items-center gap-1.5"><Plus className="h-4 w-4" />Factuur toevoegen</button>}>
      <Groot label="Omzet, gefactureerd" cijfer={e0(zelf + app + kantoor)} groen={zelf + app + kantoor > 0}
        voet={`${e0(zelf)} zelf ingevoerd · ${e0(app)} uit de app${kantoor > 0 ? ` · ${e0(kantoor)} Kantoor` : ''}`} />

      {nieuw && <div className="mb-3"><Formulier id={null} begin={c.maand ? { ...LEEG, factuurdatum: '' } : LEEG} klanten={klanten} onKlaar={() => setNieuw(false)} /></div>}

      {lijst.length === 0 ? (
        <p className="text-sm text-gray-500 py-4">Nog niets gefactureerd in deze periode.</p>
      ) : (
        <div className="divide-y divide-gray-100">
          {lijst.map((f) => {
            totaal += f.bedrag
            if (bewerk === f.id && f.bron === 'hand') {
              return (
                <div key={f.id} className="py-2">
                  <Formulier id={f.id} klanten={klanten} onKlaar={() => setBewerk(null)}
                    begin={{ factuurnummer: f.nummer ?? '', factuurdatum: f.datum ?? '', klant: f.klant ?? '', omschrijving: f.omschrijving, bedrag_excl: f.bedrag, btw_pct: f.btwPct ?? 21 }} />
                </div>
              )
            }
            const hier = totaal
            return (
              <div key={factuurSleutel(f)}>
                <FactuurRegel c={c} f={f} rechts={f.bron === 'hand' ? (
                  <span className="shrink-0 flex items-center gap-1 mt-0.5">
                    <button type="button" onClick={() => { setBewerk(f.id); setNieuw(false) }} className="text-gray-400 hover:text-gray-900" aria-label="Aanpassen"><Pencil className="h-4 w-4" /></button>
                    <button type="button" onClick={() => weg(f)} className="text-gray-400 hover:text-red-600" aria-label="Weghalen"><Trash2 className="h-4 w-4" /></button>
                  </span>
                ) : undefined} />
                <div className="-mt-1.5 pb-1.5 text-right text-[11px] text-gray-400 tabular-nums">Samen {e0(hier)}</div>
              </div>
            )
          })}
        </div>
      )}
      {kantoor > 0 && <p className="text-xs text-gray-500 mt-2">Plus {e0(kantoor)} uit samenwerkingen in het Kantoor.</p>}
    </Kaart>
  )
}

/** Het grote cijfer bovenaan een lijst. */
function Groot({ label, cijfer, voet, groen }: { label: string; cijfer: string; voet?: string; groen?: boolean }) {
  return (
    <div className="mb-4">
      <div className="label-mono">{label}</div>
      <div className={`text-3xl sm:text-[36px] leading-none font-bold tracking-tight tabular-nums mt-2 ${groen ? 'text-green-700' : 'text-gray-900'}`}>{cijfer}</div>
      {voet && <div className="text-xs text-gray-500 mt-1.5 tabular-nums">{voet}</div>}
    </div>
  )
}
