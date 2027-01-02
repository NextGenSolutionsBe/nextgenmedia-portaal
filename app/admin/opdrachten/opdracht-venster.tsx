'use client'

import { zekerWeten } from '@/lib/bevestig'
import { bronNaam } from '@/lib/sales/bronnen'
import { DoorgevenKnop } from '@/components/admin/doorgeven-knop'
import { DoorverwezenDoor } from '@/components/admin/doorverwezen-door'
import { isDoorverwezen } from '@/lib/sales/doorverwijzing'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { klapUitKaart } from '@/lib/beweging'
import Link from 'next/link'
import { toast } from 'sonner'
import {
  X, Loader2, Check, Trash2, Euro, FileSignature, Receipt, Send, MessageSquare, Sparkles, Plus, ExternalLink, Building2, Lock, ChevronDown, ClipboardList, Share2,
} from 'lucide-react'
import {
  KOLOMMEN, kolomInfo, kolomVan, stapLabel, kaartKleur, DIENSTEN, dienstInfo, BRONNEN, OFFERTE_VIA, raadDiensten, normaliseerDiensten, PROJECT_VERANTWOORDELIJKEN, projectVerantwoordelijke,
  BEDRIJVEN, bedrijfVan, projectOnderwerp, ontbreektVoorFase, offerteViaLabel,
  type KolomKey, type Bron, type Bedrijf,
} from '@/lib/opdrachten-kanban'
import type { OpdrachtStatus } from '@/lib/opdrachten'
import { formatEuro } from '@/lib/utils'
import { leesGetal } from '@/lib/getal'
import { geopendTekst } from '@/lib/klant-geopend'
import { KlantKiezer, type KlantOptie } from '@/components/admin/klant-kiezer'
import { KlantKoppelen } from './klant-koppelen'
import { DicteerKnop } from '@/components/admin/dicteer-knop'
import { MailOpvolging } from './mail-opvolging'
import { KaartActiviteit, KaartTaken, useKaartTaken } from './kaart-activiteit'
import type { Gebeurtenis } from '@/lib/mail-opvolging/regels'
import { OffertesBij } from '@/components/admin/offertes-bij'
import { WerkopdrachtenBijProject } from '@/components/werkopdrachten/bij-project'
import { useMagModule } from '@/components/admin/mijn-modules'
import { VoorstelVoorbereiden } from './voorstel-voorbereiden'
import { DubbelBlok } from './dubbel-blok'
import { BtwOpzoeken } from '@/components/admin/btw-opzoeken'
import { toonVolgendeStapNaOfferte } from '@/lib/opdrachten-offerte-model'
import {
  FACTUUR_LABEL, datumKort,
  type KaartOpdracht, type Klant, type ContractOptie, type FactuurOptie,
} from './types'
import { PersoonKnop } from '@/components/admin/persoon-foto'

type Concept = {
  titel: string
  omschrijving: string
  client_id: string
  klant_vrij: string
  verantwoordelijke: string
  bedrag_excl: string
  bron: Bron | ''
  diensten: string[]
  offerte_via: string
  offerte_op: string
  contract_id: string
  invoice_id: string
  btw_nummer: string
  merk: Bedrijf | ''
  datum: string
}
type Veld = keyof Concept

const uit = (o: KaartOpdracht | null): Concept => ({
  titel: o?.titel ?? '',
  omschrijving: o?.omschrijving ?? '',
  client_id: o?.client_id ?? '',
  klant_vrij: o?.klant_vrij ?? '',
  verantwoordelijke: projectVerantwoordelijke(o?.verantwoordelijke) ?? '',
  bedrag_excl: o?.bedrag_excl !== null && o?.bedrag_excl !== undefined ? String(o.bedrag_excl) : '',
  bron: o?.bron ?? '',
  diensten: normaliseerDiensten(o?.diensten ?? []),
  offerte_via: o?.offerte_via ?? '',
  offerte_op: o?.offerte_op ?? '',
  contract_id: o?.contract_id ?? '',
  invoice_id: o?.invoice_id ?? '',
  btw_nummer: o?.btw_nummer ?? '',
  merk: o?.merk ?? '',
  datum: o?.datum ?? '',
})

const gelijk = (a: Concept[Veld], b: Concept[Veld]) => JSON.stringify(a) === JSON.stringify(b)

/** Deze velden zoals de server ze verwacht: leeg wordt null, en een klant uit de lijst gaat voor op een getypte naam. */
const voorServer = (velden: Veld[], c: Concept, body: Record<string, unknown>) => {
  for (const k of velden) {
    const v = c[k]
    if (k === 'client_id') { body.client_id = v || null; if (!v) body.klant_vrij = c.klant_vrij }
    else if (k === 'diensten') body.diensten = v
    else body[k] = typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v
  }
  if (body.client_id) delete body.klant_vrij
  return body
}

/**
 * Het venster van één kaart. Bovenaan fase en verantwoordelijke, dan **Taken**
 * en **Activiteit** (alles wat er op de kaart gebeurde, met de notitie en
 * Opvolgen bovenaan); daaronder de opvolging, het voorstel en de gegevens en
 * koppelingen als inklapbare blokken. De gegevens zijn een concept met één knop
 * Bewaren (of Cmd/Ctrl+S); de fase, taken en notities gebeuren meteen.
 */
export function OpdrachtVenster({ o, nieuwKolom, klanten, contracten, facturen, namen, ik, onClose, onOpgeslagen, onVerplaats, onStap, onVerwijder, onKlantNieuw, onVernieuw, standaardMerk = '' }: {
  o: KaartOpdracht | null
  /** Nieuwe kaart in de weergave Media of Solutions (of voor wie vastzit): dat bedrijf staat al gekozen (3 dec 2026). */
  standaardMerk?: Bedrijf | ''
  nieuwKolom: KolomKey
  klanten: Klant[]
  contracten: ContractOptie[]
  facturen: FactuurOptie[]
  namen: string[]
  ik: string | null
  onClose: () => void
  onOpgeslagen: (id: string) => void
  onVerplaats: (o: KaartOpdracht, doel: KolomKey) => void
  onStap: (o: KaartOpdracht, status: OpdrachtStatus) => void
  onVerwijder: (o: KaartOpdracht) => void
  onKlantNieuw: (k: Klant) => void
  onVernieuw?: () => void
}) {
  const magContracten = useMagModule()('contracts')
  const [c, setC] = useState<Concept>(() => (!o && standaardMerk ? { ...uit(o), merk: standaardMerk } : uit(o)))
  // Na een opvolgmail of een nieuwe taak: de activiteit opnieuw laden (er staat een regel bij).
  const [notitieVersie, setNotitieVersie] = useState(0)
  // Taken van de kaart (gedeeld door Taken en Activiteit) en de mails en meetings uit de opvolging.
  const { taken, setTaken, statusFout: takenFout, mislukt: takenMislukt, laad: laadTaken } = useKaartTaken(o?.id ?? null)
  const [gebeurtenissen, setGebeurtenissen] = useState<Gebeurtenis[]>([])
  const aangeraakt = useRef(new Set<Veld>())
  /** De verantwoordelijke die uit de gekozen klant kwam (niet zelf aangeklikt). */
  const uitKlant = useRef<string | null>(null)
  // De diensten zoals ze er stonden toen je eraan begon: de server past enkel jouw keuzes toe, die van een collega blijven.
  const dienstenGezien = useRef<string[]>([])
  // Wat er nu in de velden staat: tijdens het bewaren kan je verder typen.
  const nu = useRef(c)
  nu.current = c
  const [bezig, setBezig] = useState(false)
  // Een nieuwe kaart komt er één keer, ook met twee keer Cmd/Ctrl+S.
  const maakt = useRef(false)
  // Eén bewaring tegelijk: een volgende vertrekt pas na het antwoord op de vorige, zodat de laatste tekst blijft.
  const rij = useRef<Promise<unknown>>(Promise.resolve())
  const stuur = useCallback((body: Record<string, unknown>) => {
    const deze = rij.current.then(() => fetch('/api/admin/opdrachten', { method: 'id' in body ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }))
    rij.current = deze.catch(() => null)
    return deze
  }, [])
  const [eigenDienst, setEigenDienst] = useState('')
  const [eersteNotitie, setEersteNotitie] = useState('')
  // Een nieuwe kaart die dubbel zou zijn (23 dec 2026): de server weigert en noemt de bestaande kaart.
  const [dubbelNieuw, setDubbelNieuw] = useState<{ id: string; titel: string; melding: string } | null>(null)

  // Na een verplaatsing of herladen: velden die je niet aanraakte volgen de
  // nieuwe gegevens (bv. het offertekanaal uit de verplaatsvraag).
  useEffect(() => {
    if (!o) return
    const vers = uit(o)
    setC((huidig) => {
      const nieuw = { ...huidig }
      for (const k of Object.keys(vers) as Veld[]) if (!aangeraakt.current.has(k)) (nieuw as Record<Veld, unknown>)[k] = vers[k]
      return nieuw
    })
  }, [o])

  const zet = <K extends Veld>(k: K, v: Concept[K]) => {
    if (k === 'diensten' && !aangeraakt.current.has(k)) dienstenGezien.current = c.diensten
    aangeraakt.current.add(k); setC((p) => ({ ...p, [k]: v }))
  }
  const basis = useMemo(() => uit(o), [o])
  const gewijzigd = (Object.keys(c) as Veld[]).filter((k) => aangeraakt.current.has(k) && !gelijk(c[k], basis[k]))
  const vuil = !o ? !!c.titel.trim() : gewijzigd.length > 0

  const kleur = kaartKleur(c.diensten)
  const status: OpdrachtStatus = o?.status ?? kolomInfo(nieuwKolom).standaard
  const kolom = kolomVan(status)
  const kol = kolomInfo(kolom)
  const voorstel = c.diensten.length === 0 ? raadDiensten(c.titel) : []

  const klantOpties: KlantOptie[] = useMemo(() => klanten.map((k) => ({ id: k.id, company_name: k.naam, contact_name: k.contact_name ?? null, email: k.email ?? null })), [klanten])
  const contractOpties = useMemo(() => ({
    eigen: contracten.filter((x) => c.client_id && x.client_id === c.client_id),
    rest: contracten.filter((x) => !c.client_id || x.client_id !== c.client_id),
  }), [contracten, c.client_id])
  const factuurOpties = useMemo(() => {
    const bij = (f: FactuurOptie) => (c.contract_id && f.contract_id === c.contract_id) || (c.client_id && f.client_id === c.client_id)
    return { eigen: facturen.filter(bij), rest: facturen.filter((f) => !bij(f)) }
  }, [facturen, c.client_id, c.contract_id])
  // Waar de kaart over gaat: voor het inspreken (namen juist) en de taaknaam in ClickUp.
  const klantNaam = (c.client_id ? klanten.find((k) => k.id === c.client_id)?.naam ?? (c.client_id === o?.client_id ? o?.klant_naam : null) : c.klant_vrij) || null
  const dicteerContext = [klantNaam, c.titel, c.diensten.length ? projectOnderwerp(c.diensten) : null].filter(Boolean).join(' · ') || null
  const merkKaart = (o ? (o.merk ?? bedrijfVan(null, o.diensten)) : (c.merk || bedrijfVan(null, c.diensten))) === 'nextgensolutions' ? 'nextgensolutions' : 'nextgenmedia'
  const klantBtw = c.client_id ? klanten.find((k) => k.id === c.client_id)?.btw ?? null : null

  // Wat een dicht blok in één regel toont. Niets is verplicht behalve de verantwoordelijke:
  // wat nog ontbreekt staat er rustig bij ("nog aan te vullen").
  const nogAanTeVullen = o ? ontbreektVoorFase(kolom, { naam: klantNaam, btw: klantBtw || c.btw_nummer, diensten: c.diensten }) : []
  const waardeGetal = leesGetal(c.bedrag_excl)
  const gegevensKort = [
    c.diensten.length ? projectOnderwerp(c.diensten) : null,
    waardeGetal !== null ? formatEuro(waardeGetal) : o?.waarde ? formatEuro(o.waarde) : null,
    nogAanTeVullen.length ? `nog aan te vullen: ${nogAanTeVullen.join(', ')}` : null,
  ].filter(Boolean).join(' · ')
  const OFFERTE_STAND: Record<string, string> = { concept: 'concept', verstuurd: 'verstuurd', geaccepteerd: 'bevestigd', ingetrokken: 'ingetrokken' }
  const offerteKort = o?.offerte ? `${o.offerte.titel} · ${OFFERTE_STAND[o.offerte.status] ?? o.offerte.status}`
    : c.offerte_via ? `Prijs gedeeld: ${offerteViaLabel(c.offerte_via) ?? c.offerte_via}${c.offerte_op ? `, ${datumKort(c.offerte_op)}` : ''}` : 'Nog geen offerte'
  const contractGekozen = c.contract_id ? contracten.find((x) => x.id === c.contract_id) : null
  const contractKort = [
    contractGekozen ? `${contractGekozen.titel} · ${contractGekozen.label}` : c.contract_id ? 'Contract gekoppeld' : 'Geen contract',
    o?.facturatie?.bron ? `gefactureerd ${formatEuro(o.facturatie.gefactureerd)}${o.facturatie.totaal ? ` van ${formatEuro(o.facturatie.totaal)}` : ''}` : null,
  ].filter(Boolean).join(' · ')
  const factuurTekst = (f: FactuurOptie) => `${datumKort(f.invoice_date)} · ${formatEuro(Number(f.amount_incl) || 0)} · ${FACTUUR_LABEL[f.status] ?? f.status}${f.description ? ` · ${f.description}` : ''}${!c.client_id && f.klant_naam ? ` · ${f.klant_naam}` : ''}`

  const sluit = useCallback(async () => {
    if (vuil && !(await zekerWeten('Je wijzigingen zijn nog niet bewaard. Toch sluiten?'))) return
    onClose()
  }, [vuil, onClose])

  const bewaar = useCallback(async () => {
    if (maakt.current) return
    if (!c.titel.trim()) { toast.error('Geef de opdracht een titel.'); return }
    if (!PROJECT_VERANTWOORDELIJKEN.includes(c.verantwoordelijke as never)) { toast.error('Kies een verantwoordelijke'); return }
    if (o && !gewijzigd.length) { toast.message('Niets gewijzigd.'); return }
    setBezig(true)
    maakt.current = !o
    try {
      const body = o ? voorServer(gewijzigd, c, { id: o.id, diensten_gezien: dienstenGezien.current }) : voorServer(Object.keys(c) as Veld[], c, { status })
      if (!o && eersteNotitie.trim()) body.notitie = eersteNotitie.trim()
      const res = await stuur(body)
      const j = await res.json()
      if (!res.ok) {
        if (res.status === 409 && j.dubbel?.id) { maakt.current = false; setDubbelNieuw({ id: j.dubbel.id, titel: j.dubbel.titel ?? '', melding: j.error }); return }
        throw new Error(j.error)
      }
      setDubbelNieuw(null)
      // Bewaard is wat we verstuurden. Een veld waarin je intussen verder typte, blijft nog te bewaren.
      for (const k of [...aangeraakt.current]) if (gelijk(nu.current[k], c[k])) aangeraakt.current.delete(k)
      dienstenGezien.current = c.diensten
      toast.success(o ? 'Bewaard.' : 'Kaart toegevoegd.')
      // Een nieuwe kaart opent hierna opnieuw met wat bewaard is: wat je intussen verder typte, gaat er dus eerst nog bij.
      let al = c
      while (!o && nu.current !== al) {
        const vers = nu.current
        const later = (Object.keys(vers) as Veld[]).filter((k) => !gelijk(vers[k], al[k]))
        if (!later.length || await stuur(voorServer(later, vers, { id: j.id })).then((r) => r.ok, () => false)) al = vers
        else if (nu.current === vers) { toast.error('Wat je na het bewaren nog typte, is niet bewaard.'); break }
      }
      onOpgeslagen(o?.id ?? j.id)
    } catch (e) { maakt.current = false; toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) }
  }, [c, o, gewijzigd, status, eersteNotitie, onOpgeslagen, stuur])

  useEffect(() => {
    const toets = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (!e.repeat) void bewaar() } // ingehouden = één keer
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"][aria-label]:not([data-venster])')) sluit()
    }
    window.addEventListener('keydown', toets)
    return () => window.removeEventListener('keydown', toets)
  }, [bewaar, sluit])

  // Het venster groeit uit de kaart waar je op klikte, en gaat bij het sluiten daarnaar terug.
  const vak = useRef<HTMLElement>(null)
  useLayoutEffect(() => klapUitKaart(vak.current), [])

  const wisselDienst = (d: string) => zet('diensten', c.diensten.includes(d) ? c.diensten.filter((x) => x !== d) : normaliseerDiensten([...c.diensten, d]))
  const voegEigenDienstToe = () => { if (!eigenDienst.trim()) return; zet('diensten', normaliseerDiensten([...c.diensten, eigenDienst])); setEigenDienst('') }
  const viaVast = OFFERTE_VIA.some((v) => v.key === c.offerte_via)
  const [viaAnders, setViaAnders] = useState(!!c.offerte_via && !viaVast)

  const keuze = (actief: boolean) => `text-sm px-3 py-1.5 rounded-xl border transition-colors ${actief ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 hover:border-gray-400'}`
  const LBL = 'block text-xs font-semibold text-gray-700 mb-1.5'

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={sluit}>
      <aside ref={vak} data-venster role="dialog" aria-modal="true" aria-label={o ? o.titel : 'Nieuw project'}
        className="w-full sm:max-w-2xl h-full bg-white shadow-2xl flex flex-col" onClick={(e) => e.stopPropagation()}>
        {/* Kop in de kleur van de dienst: zo zie je meteen hoe de kaart eruitziet. */}
        <header className="px-5 pt-4 pb-4 border-b border-gray-200 bg-white">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-gray-600 flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full ring-1 ring-black/10" style={{ background: kleur.key ? kleur.rand : '#E5E7EB' }} />
              {o ? kol.label : `Nieuw · ${kol.label}`}
            </span>
            <button type="button" onClick={sluit} aria-label="Sluiten" className="h-9 w-9 rounded-lg flex items-center justify-center hover:bg-gray-100"><X className="h-5 w-5" /></button>
          </div>
          <input value={c.titel} onChange={(e) => zet('titel', e.target.value)} maxLength={200} autoFocus={!o}
            placeholder="Wat is het project? Bv. Bestickering camionette"
            className="mt-2 w-full bg-transparent text-xl font-semibold tracking-tight leading-tight outline-none rounded-lg px-1 -mx-1 focus:ring-2 focus:ring-gray-200 placeholder:text-gray-300" aria-label="Titel" />
          <p className="mt-1 text-sm flex items-center gap-1.5 text-gray-600">
            <Building2 className="h-4 w-4" />{klantNaam || 'Nog geen klant'}
            {c.diensten.length > 0 && <span className="text-gray-500">({projectOnderwerp(c.diensten)})</span>}
            {o?.created_at && <span className="opacity-70">· sinds {datumKort(o.created_at.slice(0, 10))}</span>}
          </p>
        </header>

        <div className="flex-1 overflow-y-auto">
          {/* Fase en verantwoordelijke: meteen onder de titel. */}
          <section className="px-5 py-4 border-b border-gray-100 space-y-3.5">
            {o && (
              <div>
                <p className={LBL}>Fase</p>
                <div className="flex gap-1.5 flex-wrap">
                  {KOLOMMEN.map((k) => (
                    <button key={k.key} type="button" onClick={() => k.key !== kolom && onVerplaats(o, k.key)} aria-pressed={k.key === kolom}
                      className={`shrink-0 text-xs font-semibold px-2.5 py-1.5 rounded-full border transition-colors ${k.key === kolom ? `${k.label_kleur} border-transparent` : 'bg-white text-gray-700 border-gray-200 hover:border-gray-400'}`}>
                      {k.label}
                    </button>
                  ))}
                </div>
                {kol.stappen.length > 1 && (
                  <div className="mt-2.5 flex items-center gap-2 flex-wrap">
                    <span className="text-xs text-gray-500">Stap:</span>
                    {kol.stappen.map((s) => (
                      <button key={s} type="button" onClick={() => s !== status && onStap(o, s)} className={keuze(s === status)}>{stapLabel(s)}</button>
                    ))}
                  </div>
                )}
                {o.status_bron === 'automatisch' && <p className="mt-2 text-[11px] text-gray-500">Deze fase volgde automatisch uit het gekoppelde contract of de facturen.</p>}
              </div>
            )}
            <div>
              <p className={LBL}>Verantwoordelijke <span className="text-red-600">*</span></p>
              <div className="flex gap-1.5 flex-wrap">
                {PROJECT_VERANTWOORDELIJKEN.map((n) => (
                  <PersoonKnop key={n} naam={n} klein aan={c.verantwoordelijke === n} rol="button" onClick={() => { uitKlant.current = null; zet('verantwoordelijke', n) }} />
                ))}
              </div>
              {!c.verantwoordelijke && <p className="text-[11px] text-amber-700 mt-1">Kies wie dit project opvolgt.</p>}
              {o && gewijzigd.includes('verantwoordelijke') && <p className="text-[11px] text-amber-700 mt-1">Nog niet bewaard. Klik onderaan op Bewaren.</p>}
            </div>
          </section>

          {/* Dubbele kaart (23 dec 2026): openen of samenvoegen. */}
          {o && !!o.dubbel?.length && <DubbelBlok kaartId={o.id} dubbel={o.dubbel} onOpen={(id) => onOpgeslagen(id)} onSamengevoegd={(id) => onOpgeslagen(id)} />}

          {/* Klant koppelen (21 dec 2026): een kaart heeft altijd een klant met bedrijfsnaam, btw-nummer en adres. */}
          {o && <KlantKoppelen o={o} klantOpties={klantOpties} prospect={o.client_id ? null : (o.klant_vrij ?? null)} onKlantNieuw={onKlantNieuw} onGekoppeld={() => onVernieuw?.()} />}

          {/* Offerte bevestigd: zelf beslissen of er een contract nodig is of de offerte volstaat. */}
          {o && toonVolgendeStapNaOfferte(o.offerte?.status, kolom) && (
            <OfferteBevestigd o={o} onVernieuw={onVernieuw} />
          )}

          {/* Taken en activiteit (2 dec 2026): wat moet er gebeuren en wat gebeurde er al. */}
          {o && (
            <KaartTaken opdrachtId={o.id} taken={taken} setTaken={setTaken} statusFout={takenFout} mislukt={takenMislukt} laad={laadTaken}
              merk={merkKaart} klant={klantNaam} context={dicteerContext}
              onGewijzigd={() => { setNotitieVersie((v) => v + 1); onVernieuw?.() }} />
          )}
          {o && (
            <KaartActiviteit opdrachtId={o.id} ik={ik} taken={taken} gebeurtenissen={gebeurtenissen} versie={notitieVersie}
              merk={merkKaart} klant={klantNaam} context={dicteerContext}
              onTaak={() => { void laadTaken(); onVernieuw?.() }} />
          )}

          {/* Opvolging: wat er na een meeting, offerte of contract nog moet gebeuren (uit mails en agenda). */}
          {o && <MailOpvolging opdrachtId={o.id} onNaarFase={(k) => onVerplaats(o, k)} onGebeurtenissen={setGebeurtenissen}
            contractOpen={magContracten && o.kolom === 'contract' && !!o.contract_id} offerteOpen={o.offerte?.status === 'verstuurd'} onMail={() => setNotitieVersie((v) => v + 1)} />}

          {/* Voorstel voorbereiden (2 dec 2026): wie maakt het, wat moet erin, tegen wanneer (taak in de agenda). */}
          {o && (['potentieel', 'offerte', 'geaccepteerd'] as string[]).includes(kolom) && <VoorstelVoorbereiden opdrachtId={o.id} onGewijzigd={() => { setNotitieVersie((v) => v + 1); onVernieuw?.() }} />}

          <Blok titel="Gegevens" icoon={ClipboardList} standaardOpen={!o} samenvatting={gegevensKort}>
            <div>
              <p className={LBL}>Klant</p>
              <KlantKiezer id="opdracht-klant" klanten={klantOpties} waarde={c.client_id} leegLabel="Geen klant uit de lijst (prospect)"
                onKies={(k) => {
                  zet('client_id', k?.id ?? '')
                  // "Klant van" vult de verantwoordelijke in. Kwam die van de vorige klant, dan gaat ze mee; zelf gekozen blijft staan.
                  if (c.verantwoordelijke && c.verantwoordelijke !== uitKlant.current) return
                  const wie = projectVerantwoordelijke(klanten.find((x) => x.id === k?.id)?.verantwoordelijke) ?? ''
                  if (wie !== c.verantwoordelijke) zet('verantwoordelijke', wie)
                  uitKlant.current = wie || null
                }}
                onNieuw={(k) => onKlantNieuw({ id: k.id, naam: k.company_name, contact_name: k.contact_name ?? null, email: k.email ?? null })} bron="opdracht" />
              {!c.client_id && (
                <input className="input-base mt-2" value={c.klant_vrij} onChange={(e) => zet('klant_vrij', e.target.value)} maxLength={120}
                  placeholder="Of typ de naam van een prospect" aria-label="Naam van de prospect" />
              )}
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className={LBL} htmlFor="opdracht-btw">Btw-nummer</label>
                {klantBtw ? (
                  <p className="input-base bg-gray-50 text-gray-700" title="Staat bij de klant">{klantBtw}</p>
                ) : (
                  <>
                    <input id="opdracht-btw" className="input-base" value={c.btw_nummer} onChange={(e) => zet('btw_nummer', e.target.value)} placeholder="BE0123456789" />
                    <BtwOpzoeken btw={c.btw_nummer} onNetjes={(x) => zet('btw_nummer', x)} onGevonden={(g) => { if (!c.client_id && !c.klant_vrij.trim() && g.naam) zet('klant_vrij', g.naam) }} />
                    {c.client_id && <p className="text-[11px] text-gray-500 mt-1">Wordt bij de klant bewaard.</p>}
                  </>
                )}
              </div>
              <div>
                <label className={LBL} htmlFor="opdracht-merk">Bedrijf</label>
                <select id="opdracht-merk" className="input-base" value={c.merk || bedrijfVan(null, c.diensten)} onChange={(e) => zet('merk', e.target.value as Bedrijf)}>
                  {BEDRIJVEN.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
                </select>
              </div>
              <div>
                <label className={LBL} htmlFor="opdracht-datum">Gestart op</label>
                <input id="opdracht-datum" type="date" className="input-base" value={c.datum} onChange={(e) => zet('datum', e.target.value)} />
              </div>
            </div>

            <div>
              <p className={LBL}>Diensten <span className="font-normal text-gray-400">· de eerste bepaalt de kleur van de kaart</span></p>
              <div className="flex flex-wrap gap-1.5">
                {DIENSTEN.map((d) => {
                  const aan = c.diensten.includes(d.key as string)
                  return (
                    <button key={d.key} type="button" onClick={() => wisselDienst(d.key as string)} aria-pressed={aan}
                      style={aan ? { background: d.achtergrond, borderColor: d.donker ? d.achtergrond : d.rand, color: d.tekst } : undefined}
                      className={`text-sm px-3 py-1.5 rounded-xl border-2 flex items-center gap-1.5 transition-colors ${aan ? 'font-semibold' : 'bg-white border-gray-200 hover:border-gray-400'}`}>
                      <span className="h-3 w-3 rounded-full border border-black/10" style={{ background: d.achtergrond }} />
                      {d.label}{aan && <Check className="h-3.5 w-3.5" />}
                    </button>
                  )
                })}
                {c.diensten.filter((d) => !dienstInfo(d).key).map((d) => (
                  <button key={d} type="button" onClick={() => wisselDienst(d)} className="text-sm px-3 py-1.5 rounded-xl border-2 border-gray-900 bg-gray-50 flex items-center gap-1.5 font-semibold">
                    {d}<X className="h-3.5 w-3.5" />
                  </button>
                ))}
              </div>
              <div className="mt-2 flex gap-1.5">
                <input className="input-base flex-1" value={eigenDienst} onChange={(e) => setEigenDienst(e.target.value)} maxLength={40}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); voegEigenDienstToe() } }} placeholder="Andere dienst, bv. Bestickering" aria-label="Andere dienst" />
                <button type="button" onClick={voegEigenDienstToe} className="btn-secondary text-sm" disabled={!eigenDienst.trim()}><Plus className="h-4 w-4" />Toevoegen</button>
              </div>
              {voorstel.length > 0 && (
                <button type="button" onClick={() => zet('diensten', voorstel)} className="mt-2 text-xs text-gray-700 inline-flex items-center gap-1 rounded-lg bg-gray-100 hover:bg-gray-200 px-2.5 py-1.5">
                  <Sparkles className="h-3.5 w-3.5" />Voorstel uit de titel: <b>{voorstel.map((d) => dienstInfo(d).label).join(', ')}</b> · overnemen
                </button>
              )}
            </div>

            <div>
              <label className={LBL} htmlFor="opdracht-bedrag">Waarde excl. btw</label>
              <div className="relative max-w-xs">
                <Euro className="h-4 w-4 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input id="opdracht-bedrag" inputMode="decimal" className="input-base pl-8" value={c.bedrag_excl} onChange={(e) => zet('bedrag_excl', e.target.value)} placeholder="4950" />
              </div>
              {o?.waarde_bron === 'facturen' && !c.bedrag_excl && <p className="text-[11px] text-gray-500 mt-1">Nu telt de som van de gekoppelde facturen: {formatEuro(o.waarde ?? 0)}.</p>}
            </div>

            <div>
              <div className="flex items-center justify-between gap-2"><label className={LBL} htmlFor="opdracht-omschrijving">Omschrijving</label><DicteerKnop klein context={dicteerContext} zet={(f) => { aangeraakt.current.add('omschrijving'); setC((p) => ({ ...p, omschrijving: f(p.omschrijving) })) }} /></div>
              <textarea id="opdracht-omschrijving" rows={3} className="input-base" value={c.omschrijving} onChange={(e) => zet('omschrijving', e.target.value)} maxLength={4000}
                placeholder="Wat houdt het project in? Afspraken, planning, wensen van de klant." />
            </div>
          </Blok>

          {/* Offerte: hoe en wanneer de prijs gedeeld werd. */}
          <Blok titel="Offerte" icoon={Send} standaardOpen={kolom === 'offerte' && !c.offerte_via && !o?.offerte} samenvatting={offerteKort}>
            {o && (
              <OffertesBij opdrachtId={o.id} clientId={o.client_id ?? null} klantNaam={o.client_id ? null : (o.klant_vrij ?? null)}
                merk={merkKaart} onVerstuurd={onVernieuw} />
            )}
            <p className="text-[11px] text-gray-500">{o ? 'Of hou bij hoe je de prijs anders deelde:' : 'Hoe deelde je de prijs?'}</p>
            <div className="flex flex-wrap gap-1.5">
              {OFFERTE_VIA.map((v) => (
                <button key={v.key} type="button" onClick={() => { setViaAnders(false); zet('offerte_via', c.offerte_via === v.key ? '' : v.key) }} className={keuze(c.offerte_via === v.key && !viaAnders)}>{v.label}</button>
              ))}
              <button type="button" onClick={() => { setViaAnders(true); if (viaVast) zet('offerte_via', '') }} className={keuze(viaAnders)}>Anders…</button>
            </div>
            {viaAnders && <input className="input-base" value={viaVast ? '' : c.offerte_via} onChange={(e) => zet('offerte_via', e.target.value)} maxLength={60} placeholder="Bv. op de beurs, via LinkedIn" aria-label="Ander kanaal" />}
            <div className="flex items-center gap-2">
              <label className="text-xs text-gray-600" htmlFor="opdracht-offerte-op">Gedeeld op</label>
              <input id="opdracht-offerte-op" type="date" className="input-base !w-auto" value={c.offerte_op} onChange={(e) => zet('offerte_op', e.target.value)} />
            </div>
          </Blok>

          {/* Contract en facturen. */}
          <Blok titel="Contract en facturen" icoon={FileSignature} samenvatting={contractKort}>
            <p className="text-[11px] text-gray-500 -mt-1">Contract opgemaakt → Contract verstuurd. Getekend → Contract getekend. Alles gefactureerd (ook voorschotten en maandfacturen) → Afgerond.</p>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="opdracht-contract">Contract</label>
              <select id="opdracht-contract" className="input-base" value={c.contract_id} onChange={(e) => zet('contract_id', e.target.value)}>
                <option value="">Geen contract gekoppeld</option>
                {contractOpties.eigen.length > 0 && <optgroup label="Van deze klant">{contractOpties.eigen.map((x) => <option key={x.id} value={x.id}>{x.titel} · {x.label}</option>)}</optgroup>}
                <optgroup label={contractOpties.eigen.length ? 'Andere contracten' : 'Contracten'}>{contractOpties.rest.map((x) => <option key={x.id} value={x.id}>{x.titel} · {x.label}</option>)}</optgroup>
              </select>
              <div className="mt-1.5 flex gap-3 text-xs">
                {magContracten && c.contract_id && <Link href={`/admin/contracts/${c.contract_id}`} className="text-blue-700 underline inline-flex items-center gap-1">Contract openen<ExternalLink className="h-3 w-3" /></Link>}
                {c.contract_id && o?.contract?.id === c.contract_id && <span className="text-gray-600">{geopendTekst(o.contract.klant_geopend_op) ?? 'Nog niet geopend door de klant'}</span>}
                {magContracten && <Link href={`/admin/contracts/new${c.client_id ? `?client=${c.client_id}` : ''}`} target="_blank" className="text-gray-600 underline">Nieuw contract maken</Link>}
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 mb-1" htmlFor="opdracht-factuur">Losse factuur <span className="text-gray-400">· voor werk zonder contract</span></label>
              <select id="opdracht-factuur" className="input-base" value={c.invoice_id} onChange={(e) => zet('invoice_id', e.target.value)}>
                <option value="">Geen losse factuur gekoppeld</option>
                {factuurOpties.eigen.length > 0 && <optgroup label="Van deze klant of dit contract">{factuurOpties.eigen.map((f) => <option key={f.id} value={f.id}>{factuurTekst(f)}</option>)}</optgroup>}
                <optgroup label={factuurOpties.eigen.length ? 'Andere facturen' : 'Facturen'}>{factuurOpties.rest.slice(0, 150).map((f) => <option key={f.id} value={f.id}>{factuurTekst(f)}</option>)}</optgroup>
              </select>
            </div>
            {o?.facturatie?.bron && (
              <div className="rounded-xl border border-gray-200 p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5"><Receipt className="h-4 w-4" />{o.facturatie.volledig ? 'Volledig gefactureerd' : 'Gefactureerd'}</span>
                  <span className="font-semibold tabular-nums">{formatEuro(o.facturatie.gefactureerd)}{o.facturatie.totaal ? ` van ${formatEuro(o.facturatie.totaal)}` : ''}</span>
                </div>
                {o.facturatie.totaal ? (
                  <div className="mt-2 h-2 rounded-full bg-gray-100 overflow-hidden">
                    <div className={`h-full rounded-full ${o.facturatie.volledig ? 'bg-green-600' : 'bg-gray-900'}`} style={{ width: `${Math.min(100, Math.round((o.facturatie.gefactureerd / o.facturatie.totaal) * 100))}%` }} />
                  </div>
                ) : o.facturatie.bron === 'contract' && <p className="text-[11px] text-amber-700 mt-1">Het contract heeft nog geen waarde. Vul die in op het contract, anders kan de kaart niet vanzelf afronden.</p>}
                {(o.facturen ?? []).length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-xs text-gray-600">
                    {(o.facturen ?? []).slice(0, 8).map((f) => <li key={f.id}>{datumKort(f.invoice_date)} · {formatEuro(Number(f.amount_excl ?? 0))} excl. · {FACTUUR_LABEL[f.status] ?? f.status}</li>)}
                  </ul>
                )}
              </div>
            )}
          </Blok>

          {/* Werkopdrachten voor medewerkers bij dit project (briefing, taken, uren; opleveren rondt de kaart af). */}
          {o && <WerkopdrachtenBijProject opdrachtId={o.id} clientId={o.client_id ?? null} contractId={o.contract_id ?? null} titel={o.titel ?? ''} />}

          {/* Bron en doorgeven aan het andere bedrijf. */}
          <Blok titel="Bron en doorgeven" icoon={Share2} samenvatting={c.bron ? `Bron: ${bronNaam(c.bron)}` : 'Bron onbekend'}>
            <div className="flex items-center gap-2 text-xs text-gray-600">
              <label htmlFor="opdracht-bron">Bron (optioneel)</label>
              <select id="opdracht-bron" className="input-base !w-auto !py-1.5 text-sm" value={c.bron} onChange={(e) => zet('bron', e.target.value as Bron | '')}>
                <option value="">Onbekend</option>
                {BRONNEN.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
                {c.bron && !BRONNEN.some((b) => b.key === c.bron) && <option value={c.bron}>{bronNaam(c.bron)}</option>}
              </select>
            </div>
            {/* Bron Doorverwezen (werking versie 3): wie ons aanraadde; bij de handtekening een cadeautaak in de agenda. */}
            {o && isDoorverwezen(c.bron) && <DoorverwezenDoor api="/api/admin/opdrachten/doorverwijzing" waarbij={{ opdracht_id: o.id }} />}
            {o && <DoorgevenKnop opdrachtId={o.id} clientId={o.client_id ?? null} van={merkKaart} klein />}
          </Blok>

          {/* Nieuwe kaart: meteen een eerste notitie. */}
          {!o && (
            <section className="px-5 py-4">
              <p className="text-sm font-semibold flex items-center gap-2"><MessageSquare className="h-4 w-4" />Eerste notitie <span className="text-[11px] font-normal text-gray-500 flex items-center gap-1"><Lock className="h-3 w-3" />enkel intern</span></p>
              <div className="mt-2">
                {/* Vertrekt één keer, samen met de kaart: tijdens het bewaren kan er niets meer bij. */}
                <textarea rows={3} className="input-base" value={eersteNotitie} onChange={(e) => setEersteNotitie(e.target.value)} readOnly={bezig} maxLength={4000}
                  placeholder="Bv. afspraak gehad om dit te bespreken, klant wil starten in januari" aria-label="Eerste notitie" />
                <div className="mt-1"><DicteerKnop zet={setEersteNotitie} context={dicteerContext} /></div>
              </div>
            </section>
          )}
        </div>

        {dubbelNieuw && (
          <div role="alert" className="px-4 py-3 border-t border-amber-200 bg-amber-50 text-sm text-amber-950 flex flex-wrap items-center gap-2">
            <span className="flex-1 min-w-[14rem]">{dubbelNieuw.melding}</span>
            <button type="button" onClick={() => onOpgeslagen(dubbelNieuw.id)} className="btn-secondary text-xs h-8 px-3">Die kaart openen</button>
          </div>
        )}
        <footer className="p-3 sm:p-4 border-t border-gray-200 flex items-center gap-2 bg-white">
          <button type="button" onClick={bewaar} disabled={bezig || (!!o && !vuil)} className="btn-primary flex-1 sm:flex-none sm:min-w-[10rem]">
            {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{o ? 'Bewaren' : 'Kaart toevoegen'}
          </button>
          {vuil && o && <span className="text-xs text-amber-700 hidden sm:inline">Niet bewaard · Cmd/Ctrl+S</span>}
          <button type="button" onClick={sluit} className="btn-secondary ml-auto">Sluiten</button>
          {o && (
            <button type="button" onClick={() => onVerwijder(o)} title="Kaart verwijderen" aria-label="Kaart verwijderen"
              className="h-10 px-3 rounded-xl flex items-center gap-1.5 text-sm font-medium text-red-700 border border-red-200 bg-white hover:bg-red-50"><Trash2 className="h-4 w-4" /><span className="hidden sm:inline">Verwijderen</span></button>
          )}
        </footer>
      </aside>
    </div>
  )
}

/** Een blok onder de taken en de activiteit: dicht toont het één regel met wat erin staat. */
function Blok({ titel, icoon: I, standaardOpen = false, samenvatting, children }: {
  titel: string; icoon: React.ElementType; standaardOpen?: boolean; samenvatting?: string | null; children: React.ReactNode
}) {
  const [open, setOpen] = useState(standaardOpen)
  return (
    <section className="border-b border-gray-100">
      <button type="button" onClick={() => setOpen((x) => !x)} aria-expanded={open}
        className="w-full px-5 py-3.5 flex items-center gap-2 text-left hover:bg-gray-50">
        <I className="h-4 w-4 shrink-0 text-gray-700" />
        <span className="text-sm font-semibold shrink-0">{titel}</span>
        {!open && samenvatting && <span className="text-xs text-gray-500 truncate min-w-0">{samenvatting}</span>}
        <ChevronDown className={`ml-auto h-4 w-4 shrink-0 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="px-5 pb-4 space-y-4">{children}</div>}
    </section>
  )
}

/**
 * De klant bevestigde de offerte. Volstaat de offerte, dan zet je het project
 * in gang (In uitvoering); is er een contract nodig, dan maak je het aan vanaf
 * hier en hangt het meteen aan deze kaart.
 */
function OfferteBevestigd({ o, onVernieuw }: { o: NonNullable<Parameters<typeof OpdrachtVenster>[0]['o']>; onVernieuw?: () => void }) {
  const [bezig, setBezig] = useState(false)
  const magContracten = useMagModule()('contracts')
  const query = new URLSearchParams({ ...(o.client_id ? { client: String(o.client_id) } : {}), opdracht: o.id }).toString()
  const inGang = async () => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/opdrachten/in-gang', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: o.id }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'In gang zetten mislukt')
      toast.success('In gang gezet. De kaart staat nu in In uitvoering.')
      onVernieuw?.()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'In gang zetten mislukt') } finally { setBezig(false) }
  }
  const op = o.offerte?.geaccepteerd_op ? datumKort(o.offerte.geaccepteerd_op.slice(0, 10)) : null
  return (
    <section className="px-5 py-4 border-b border-emerald-200 bg-emerald-50">
      <p className="text-sm font-semibold text-emerald-900 flex items-center gap-2"><Check className="h-4 w-4" />{o.offerte?.status === 'geaccepteerd' ? `Offerte bevestigd${op ? ` op ${op}` : ''}` : 'De klant wil verder'}</p>
      <p className="mt-0.5 text-xs text-emerald-900">{o.offerte?.status === 'geaccepteerd' && o.offerte.titel ? `"${o.offerte.titel}". ` : ''}Volstaat de offerte, zet het project in gang.{magContracten ? ' Is er een contract nodig, maak het aan; het hangt dan aan deze kaart.' : ''}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={inGang} disabled={bezig} className="btn-primary text-sm">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}In gang zetten</button>
        {magContracten && <Link href={`/admin/contracts/templates?${query}`} className="btn-secondary text-sm"><FileSignature className="h-4 w-4" />Contract aanmaken</Link>}
        {magContracten && <Link href={`/admin/contracts/new?${query}`} className="text-xs text-emerald-900 underline self-center">of een pdf opladen</Link>}
      </div>
    </section>
  )
}
