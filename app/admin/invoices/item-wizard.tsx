'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  X, Plus, Trash2, Copy, ArrowUp, ArrowDown, Loader2, Check, ChevronLeft, ChevronRight, Search, UserPlus, Pencil, Car,
  Bookmark, Paperclip, AlertTriangle, Building2, Settings2, Wallet, RotateCcw,
} from 'lucide-react'
import { GetalInvoer } from '@/components/ui/getal-invoer'
import { INP } from '@/app/admin/instellingen/ui'
import { formatEuro } from '@/lib/utils'
import { berekenRegel, berekenTotalen, hernummer, kmRegel, nieuweRegel, samengevoegdeRegels, verplaatsRegel, dupliceerRegel, verwijderRegel, EENHEDEN, type FactuurRegel } from '@/lib/facturen/regels'
import { FACTUUR_TYPES, adresRegels, ontbrekendeGegevens, prijsTekst, type FactuurType, type KlantInfo } from '@/lib/facturatie/item-model'
import { factuurdagVan, reeksLijnen } from '@/lib/facturatie/reeks'
import { vandaagBrussel } from '@/lib/facturatie/planner-model'
import { deelstappen, metVolgnummer, nieuweSleutel } from '@/lib/deelstappen'
import { laadOpViaLink } from '@/lib/opladen-via-link'
import { MaandKiezer } from '@/components/ui/maand-kiezer'
import { dubbelsVoorNieuw, type DubbelKandidaat } from '@/lib/facturatie/dubbels'
import { DubbelMelding } from './dubbel'
import { KlantAanpassen, KlantFormulier, type KlantVelden } from './klant-gegevens'
import { ArtikelVenster } from './artikel-venster'
import { useLaatsteVraag } from '@/lib/laatste-vraag'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'
import { isBtwVerlegd, regelsVerlegd } from '@/lib/facturen/btw-klant'
import { waaromNul } from '@/lib/facturen/factuur-document'

/**
 * Een facturatie-item toevoegen of aanpassen, in vier duidelijke stappen:
 * Klantinformatie → Basisinformatie → Artikelen → Mededeling & controle.
 *
 * Het item is een opdracht voor Bram: hij neemt het later over in het externe
 * facturatiesysteem. Er wordt hier dus GEEN officieel factuurnummer gemaakt.
 * Alles gaat via de bestaande factuurroutes (één bron voor planner, contract en
 * Financiën); een terugkerend item wordt een maandelijkse reeks, en een maand
 * van een reeks kan eigen artikelen krijgen (dan wordt die maand een eigen item).
 */

type KlantOptie = { id: string; naam: string; btw: string | null }
type ContractOptie = { id: string; titel: string; label: string; client_id: string | null; bestelbon?: string | null }
type Instellingen = { standaard_btw_pct: number; betalingstermijn_dagen: number; km_tarief_excl: number; km_btw_pct: number }
type Artikel = { id: string; naam: string; beschrijving: string | null; eenheid: string; prijs_excl: number | null; btw_pct: number; soort: 'dienst' | 'doorgerekende_kost' }
type InterneKost = { omschrijving: string; bedrag: number | null; leverancier: string }

export type WizardProps = {
  /** Bestaand item (invoice) aanpassen. */
  invoiceId?: string | null
  /** Eén maand van een terugkerende facturatie eigen artikelen geven. */
  recurringMaand?: { recurring_id: string; maand: string; momentId: string } | null
  standaardDatum?: string
  onClose: () => void
  onSaved?: (id: string | null, datum?: string | null) => void
  /** Wat al gepland of gefactureerd is: waarschuwt (zonder te blokkeren) bij een mogelijke dubbel. */
  bestaande?: DubbelKandidaat[]
  /** Paren die iemand als "Geen dubbel" aanduidde. */
  genegeerd?: Set<string>
}

const STAPPEN = ['Klantinformatie', 'Basisinformatie', 'Artikelen', 'Mededeling & controle'] as const
const lbl = 'block text-xs font-medium text-gray-700 mb-1'
const hint = 'text-[11px] text-gray-500 mt-1'

export function FacturatieItemWizard({ invoiceId = null, recurringMaand = null, standaardDatum, onClose, onSaved, bestaande, genegeerd }: WizardProps) {
  const bewerken = !!invoiceId
  const [stap, setStap] = useState(0)
  const [laden, setLaden] = useState(true)
  /** Wat niet te lezen was (de keuzes, een bestaande factuur of maand): dan tonen we geen leeg formulier, want opslaan zou de echte gegevens wissen. */
  const [laadFout, setLaadFout] = useState('')
  const [poging, setPoging] = useState(0)
  const [bezig, setBezig] = useState(false)
  // Eén sleutel per wizard: dezelfde opslagactie wordt op de server nooit twee keer verwerkt.
  const aanmaakSleutel = useRef(nieuweSleutel())
  /** Interne kosten die al bewaard zijn: na een verbinding die wegviel gaat Opslaan verder, zonder dubbels. */
  const stappen = useRef(deelstappen())
  const vorigePoging = useRef<string | null>(null)
  const opslaanBezig = useRef(false)
  const [klanten, setKlanten] = useState<KlantOptie[]>([])
  const [contracten, setContracten] = useState<ContractOptie[]>([])
  const [inst, setInst] = useState<Instellingen>({ standaard_btw_pct: 21, betalingstermijn_dagen: 30, km_tarief_excl: 0, km_btw_pct: 21 })
  const [artikelen, setArtikelen] = useState<Artikel[]>([])

  // ── Het item ──
  const [klant, setKlant] = useState<KlantInfo | null>(null)
  const [basis, setBasis] = useState({
    datum: standaardDatum ?? vandaagBrussel(), contract_id: '', titel: '', type: 'eenmalig' as FactuurType,
    prestatie_van: '', prestatie_tot: '', termijn: '30', klant_referentie: '', eind_maand: '',
    /** null = volgt het type (terugkerend = ja); true/false = uitdrukkelijk gekozen. */
    terugkerende_omzet: null as boolean | null,
  })
  const [regels, setRegels] = useState<FactuurRegel[]>([])
  /** Regels uit samengevoegde facturen bij het openen: de server weigert als dat intussen veranderde. */
  const samengevoegd = useRef<string[]>([])
  /** De maand waar de factuur over gaat, als die verschilt van haar datum (januari staat op 31 december): die blijft. */
  const eigenPeriode = useRef<string | null>(null)
  /** De regels die dit venster laadde of al verstuurde: staat er intussen iets anders op de factuur, dan weigert de server. */
  const geladen = useRef<FactuurRegel[]>([])
  /** De kop zoals ze bij het openen bewaard stond: van de kop gaat enkel mee wat je zelf veranderde. */
  const begin = useRef<Record<string, unknown> | null>(null)
  /** Kreeg de klant deze factuur al (of is ze gefactureerd)? Dan zegt het venster dat bovenaan. */
  const [vertrokken, setVertrokken] = useState<{ nummer: string | null } | null>(null)
  const [kosten, setKosten] = useState<InterneKost[]>([])
  // Interne kost is een verplichte keuze bij een nieuw item: een kost met bedrag, of uitdrukkelijk geen.
  const [geenKost, setGeenKost] = useState(false)
  /** Interne kost die al bij deze maand van de reeks staat: die gaat mee naar de factuur, dus niet nog eens invullen. */
  const [maandKost, setMaandKost] = useState(0)
  const [mededeling, setMededeling] = useState('')
  const [notitie, setNotitie] = useState('')
  const [bijlagen, setBijlagen] = useState<File[]>([])
  // Onderneming in het buitenland: geen Belgische btw, dus elk artikel staat op 0%. Kies je daarna een andere klant, dan komt het gewone tarief terug.
  const [afgesloten, setAfgesloten] = useState(false) // gecrediteerd of geannuleerd: die blijft zoals ze was
  const verlegd = isBtwVerlegd(klant) && !vertrokken && !afgesloten
  const btw = verlegd ? 0 : inst.standaard_btw_pct
  const verlegdVoor = useRef('')
  useEffect(() => {
    if (laden) return
    if (verlegd) { verlegdVoor.current = klant!.id; setRegels(regelsVerlegd) }
    else if (verlegdVoor.current && klant && klant.id !== verlegdVoor.current) { verlegdVoor.current = ''; setRegels((l) => l.map((r) => (r.btw_pct === 0 ? { ...r, btw_pct: inst.standaard_btw_pct } : r))) }
  }, [verlegd, regels, laden, klant, inst.standaard_btw_pct])

  // ── Laden: keuzes, artikelen en (bij aanpassen) het bestaande item ──
  useEffect(() => {
    let weg = false
    ;(async () => {
      try {
        const [k, a] = await Promise.all([
          fetch('/api/admin/invoices/keuzes', { cache: 'no-store' }).then((r) => r.json()),
          fetch('/api/admin/invoices/artikelen', { cache: 'no-store' }).then((r) => r.json()),
        ])
        if (weg) return
        if (k.error || a.error) throw new Error(k.error || a.error)
        setKlanten(k.klanten ?? []); setContracten(k.contracten ?? []); setArtikelen(a.artikelen ?? [])
        const i: Instellingen = k.instellingen ?? inst
        setInst(i)
        if (invoiceId) {
          const r = await fetch(`/api/admin/invoices/${invoiceId}`, { cache: 'no-store' }); const j = await r.json(); if (!r.ok) throw new Error(j.error)
          const f = j.factuur
          setVertrokken(j.vertrokken || f.verzendstatus === 'verstuurd' ? { nummer: j.vertrokken ?? f.extern_factuurnummer ?? null } : null)
          setAfgesloten(f.verzendstatus === 'gecrediteerd' || f.verzendstatus === 'geannuleerd')
          if (f.client_id) {
            const kr = await fetch(`/api/admin/invoices/klant?id=${f.client_id}`, { cache: 'no-store' }); const kj = await kr.json()
            if (kr.ok) setKlant(kj.klant)
            else if (kr.status === 404) toast.error(kj.error) // de klant is weg: kies er een andere
            else throw new Error(kj.error)
          }
          setBasis({
            datum: String(f.invoice_date).slice(0, 10), contract_id: f.contract_id ?? '', titel: f.description ?? '', type: (f.factuur_type ?? 'eenmalig') as FactuurType,
            prestatie_van: f.prestatie_van ? String(f.prestatie_van).slice(0, 10) : '', prestatie_tot: f.prestatie_tot ? String(f.prestatie_tot).slice(0, 10) : '',
            termijn: f.payment_term_days === null || f.payment_term_days === undefined ? String(i.betalingstermijn_dagen) : String(f.payment_term_days),
            klant_referentie: f.klant_referentie ?? '', eind_maand: '',
            terugkerende_omzet: typeof f.terugkerende_omzet === 'boolean' ? f.terugkerende_omzet : null,
          })
          const dag = (d: unknown) => (d ? String(d).slice(0, 10) : null)
          begin.current = { ...f, invoice_date: dag(f.invoice_date), prestatie_van: dag(f.prestatie_van), prestatie_tot: dag(f.prestatie_tot) }
          // De factuur van een maand van een reeks gaat over die maand, ook als haar datum naar een andere maand verschuift.
          eigenPeriode.current = f.periode && (f.source === 'recurring' || f.periode !== String(f.invoice_date).slice(0, 7)) ? String(f.periode) : null
          setRegels(j.regels ?? []); samengevoegd.current = samengevoegdeRegels(j.regels ?? []); geladen.current = j.regels ?? []; setMededeling(f.mededeling ?? ''); setNotitie(f.note ?? '')
        } else if (recurringMaand) {
          const haal = async (pad: string) => { const r = await fetch(`/api/admin/invoices/${pad}`, { cache: 'no-store' }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j }
          const [j, k] = await Promise.all([haal(`item?id=${encodeURIComponent(recurringMaand.momentId)}`), haal(`kosten?recurring_id=${recurringMaand.recurring_id}&maand=${recurringMaand.maand}`)])
          setMaandKost(Number(k.berekend?.directeKosten) || 0)
          const d = j.detail
          if (!d) throw new Error('Voor deze maand bestaat al een eigen item. Open dat item om het aan te passen.')
          if (d.klant) setKlant(d.klant)
          setBasis((b) => ({ ...b, datum: d.datum, contract_id: j.contract_id ?? '', titel: d.titel ?? '', type: 'terugkerend', klant_referentie: d.klant_referentie ?? '', termijn: String(d.betaaltermijn ?? i.betalingstermijn_dagen) }))
          eigenPeriode.current = recurringMaand.maand
          setRegels(hernummer((d.regels ?? []).map((x: FactuurRegel) => ({ ...x, id: null })))); setMededeling(d.mededeling ?? ''); setNotitie(d.notitie ?? '')
        } else {
          setBasis((b) => ({ ...b, termijn: String(i.betalingstermijn_dagen) }))
          setRegels([nieuweRegel({}, i.standaard_btw_pct)])
        }
      } catch (e) {
        const m = e instanceof Error && e.name === 'Error' ? e.message : 'De verbinding viel weg.'
        toast.error(m)
        if (!weg) setLaadFout(m)
      } finally { if (!weg) setLaden(false) }
    })()
    return () => { weg = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceId, recurringMaand?.momentId, poging])

  const vraagKlant = useLaatsteVraag()
  const kiesKlant = useCallback(async (id: string) => {
    const geldt = vraagKlant()
    try {
      const r = await fetch(`/api/admin/invoices/klant?id=${id}`, { cache: 'no-store' }); const j = await r.json(); if (!geldt()) return; if (!r.ok) throw new Error(j.error)
      setKlant(j.klant)
      // Een contract van een andere klant past niet meer.
      setBasis((b) => (b.contract_id && !contracten.some((c) => c.id === b.contract_id && (!c.client_id || c.client_id === id)) ? { ...b, contract_id: '' } : b))
      toast.success(`${j.klant.naam} geselecteerd.`)
    } catch (e) { if (geldt()) toast.error(e instanceof Error ? e.message : 'Klant laden mislukt') }
  }, [contracten, vraagKlant])

  /** Een nieuwe maandelijkse reeks: geen eigen prestatieperiode of bijlage, die horen bij de factuur van een maand. */
  const nieuweReeks = basis.type === 'terugkerend' && !bewerken && !recurringMaand
  const totalen = useMemo(() => berekenTotalen(regels), [regels])
  // Mogelijke dubbel: zelfde klant en bedrag, bijna dezelfde omschrijving … Enkel een waarschuwing; bewaren kan altijd.
  const [dubbelGezien, setDubbelGezien] = useState<Set<string>>(() => new Set())
  const perBestaand = useMemo(() => new Map((bestaande ?? []).map((b) => [b.id, b])), [bestaande])
  const dubbels = useMemo(() => {
    if (!bestaande?.length || !klant || !(totalen.excl > 0) || !basis.datum) return []
    const zelf = invoiceId ? `inv:${invoiceId}` : recurringMaand ? recurringMaand.momentId : 'nieuw'
    const nieuw: DubbelKandidaat = {
      id: zelf, client_id: klant.id, klant: klant.naam, datum: basis.datum, bedrag_excl: totalen.excl,
      titel: contracten.find((c) => c.id === basis.contract_id)?.titel ?? null, omschrijving: basis.titel || null,
      extern_nr: null, recurring_id: recurringMaand?.recurring_id ?? perBestaand.get(zelf)?.recurring_id ?? null, invoice_id: invoiceId, status: 'gepland',
    }
    return dubbelsVoorNieuw(nieuw, bestaande, genegeerd ?? []).filter((d) => !dubbelGezien.has(d.paar)).slice(0, 3)
  }, [bestaande, perBestaand, genegeerd, klant, totalen.excl, basis.datum, basis.titel, basis.contract_id, contracten, invoiceId, recurringMaand, dubbelGezien])
  const ontbrekend = useMemo(() => ontbrekendeGegevens({ klant, regels, datum: basis.datum }), [klant, regels, basis.datum])
  const stapFout = (i: number): string | null => {
    if (i === 0 && !klant) return 'Kies een klant of maak een nieuwe aan.'
    if (i === 1 && !basis.datum) return 'Vul de geplande facturatiedatum in.'
    if (i === 1 && basis.prestatie_van && basis.prestatie_tot && basis.prestatie_tot < basis.prestatie_van) return 'De prestatieperiode eindigt vóór ze begint.'
    if (i === 2 && regels.length === 0) return 'Voeg minstens één artikel toe.'
    // Een bedrag zonder waarvoor werd stil weggelaten bij het opslaan.
    if (i === 2 && kosten.some((k) => (k.bedrag ?? 0) > 0 && !k.omschrijving.trim())) return 'Waarvoor is de interne kost? Vul het in, of haal die regel weg.'
    if (i === 2 && !bewerken) {
      const echte = kosten.filter((k) => k.omschrijving.trim())
      if (echte.some((k) => !((k.bedrag ?? 0) > 0))) return 'Vul het bedrag in van elke interne kost.'
      if (!geenKost && echte.length === 0 && !maandKost) return 'Interne kost: vul in wat deze factuur ons kost, of kies Geen interne kost.'
    }
    return null
  }
  const volgende = () => { const f = stapFout(stap); if (f) { toast.error(f); return } setStap((s) => Math.min(STAPPEN.length - 1, s + 1)) }

  // ── Opslaan ──
  const stuurKost = (body: Record<string, unknown>) => fetch('/api/admin/invoices/kosten', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.ok)

  /** Interne kosten (niet op de factuur) bij een item of bij één maand van een reeks. Geeft terug wat niet lukte. */
  const bewaarKosten = async (ref: { invoice_id: string } | { recurring_id: string; maand: string }): Promise<string[]> => {
    const plek = 'maand' in ref ? `${ref.recurring_id}:${ref.maand}` : ref.invoice_id
    const lijst = metVolgnummer(kosten.filter((k) => k.omschrijving.trim()), (k) => [k.omschrijving.trim(), k.bedrag, k.leverancier.trim()].join('|'))
    const mislukt: string[] = []
    for (const { rij: k, keer, sleutel } of lijst) {
      const ok = await stappen.current.doe(`kost:${plek}:${sleutel}`,
        () => stuurKost({ action: 'kost_toevoegen', ...ref, omschrijving: k.omschrijving, kostprijs_excl: k.bedrag, leverancier: k.leverancier || null, ...('maand' in ref ? {} : { datum: basis.datum }) }),
        async () => {
          const r = await fetch(`/api/admin/invoices/kosten?${new URLSearchParams(ref)}`, { cache: 'no-store' }); const j = await r.json(); if (!r.ok) throw new Error(j.error)
          const gelijk = (j.kosten as { omschrijving: string; kostprijs_excl: number | null; leverancier: string | null; status: string }[])
            .filter((x) => x.status === 'actief' && x.omschrijving === k.omschrijving.trim() && x.kostprijs_excl === k.bedrag && (x.leverancier ?? '') === k.leverancier.trim())
          return gelijk.length >= keer
        })
      if (!ok) mislukt.push(`kost “${k.omschrijving}”`)
    }
    return mislukt
  }

  const opslaan = async () => {
    for (let i = 0; i < 3; i++) { const f = stapFout(i); if (f) { setStap(i); toast.error(f); return } }
    if (opslaanBezig.current) return
    opslaanBezig.current = true
    setBezig(true)
    try {
      const termijn = basis.termijn === '' ? inst.betalingstermijn_dagen : Math.max(0, Math.round(Number(basis.termijn) || 0))
      const kop = {
        client_id: klant!.id, contract_id: basis.contract_id || null, description: basis.titel || null, invoice_date: basis.datum,
        payment_term_days: termijn, factuur_type: basis.type, klant_referentie: basis.klant_referentie || null,
        prestatie_van: basis.prestatie_van || null, prestatie_tot: basis.prestatie_tot || null,
        periode: basis.prestatie_van ? basis.prestatie_van.slice(0, 7) : eigenPeriode.current ?? basis.datum.slice(0, 7),
        mededeling: mededeling || null, note: notitie || null, regels,
        terugkerende_omzet: basis.terugkerende_omzet ?? (basis.type === 'terugkerend' || !!recurringMaand),
      }
      // Viel het antwoord van een vorige poging weg, dan staat het item er misschien al zoals het toen was.
      const inhoud = JSON.stringify({ ...kop, eind_maand: basis.eind_maand })
      const intussenAangepast = vorigePoging.current !== null && vorigePoging.current !== inhoud
      vorigePoging.current ??= inhoud
      const pasAan = async (itemId: string) => {
        geladen.current = [...geladen.current, ...regels]
        const r = await fetch(`/api/admin/invoices/${itemId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(begin.current ? enkelGewijzigd(kop, begin.current) : kop), regels, samengevoegde_regels: samengevoegd.current, ...(invoiceId ? { geladen_regels: geladen.current, al_vertrokken: !!vertrokken } : {}) }) })
        const j = await r.json(); if (!r.ok) throw new Error(j.error)
      }
      const zonderKost = geenKost && !kosten.some((k) => k.omschrijving.trim())
      let id: string
      if (invoiceId) {
        await pasAan(invoiceId)
        id = invoiceId
      } else if (nieuweReeks) {
        // Een maandelijkse reeks: elke maand verschijnt apart, met haar eigen status.
        const r = await fetch('/api/admin/invoices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          action: 'recurring', aanmaak_sleutel: aanmaakSleutel.current, client_id: klant!.id, contract_id: kop.contract_id, start_month: basis.datum.slice(0, 7), end_month: basis.eind_maand || null,
          description: kop.description, amount_excl: totalen.excl, vat_pct: totalen.perBtw.length === 1 ? totalen.perBtw[0].pct : btw,
          invoice_day: factuurdagVan(basis.datum), payment_term_days: termijn, mededeling: kop.mededeling, note: kop.note, klant_referentie: kop.klant_referentie,
          lines: reeksLijnen(regels),
        }) })
        const j = await r.json(); if (!r.ok) throw new Error(j.error)
        // Interne kost van de reeks: geen = voor de hele reeks bevestigd; anders dezelfde kost bij elke maand.
        const reeksId = String(j.id), reeksFouten = new Set<string>(j.warning ? [String(j.warning)] : [])
        if (zonderKost) {
          if (!(await stuurKost({ action: 'geen_directe_kosten', recurring_id: reeksId, maand: basis.datum.slice(0, 7), bevestigd: true }))) reeksFouten.add('geen interne kost')
        } else {
          for (const maand of reeksMaanden(basis.datum.slice(0, 7), basis.eind_maand || null)) for (const f of await bewaarKosten({ recurring_id: reeksId, maand })) reeksFouten.add(f)
        }
        // Koos je de bijlage voor je er een reeks van maakte, dan heeft ze nog geen factuur om bij te horen.
        for (const f of bijlagen) reeksFouten.add(`bijlage “${f.name}” (voeg ze toe bij de factuur van een maand)`)
        if (j.al_opgeslagen && intussenAangepast) reeksFouten.add('wat je na de vorige poging aanpaste (dat kan bij Terugkerende facturatie bewerken)')
        // Welk artikel er toen misschien niet op kwam, stond enkel in het antwoord van die poging.
        if (j.al_opgeslagen) toast.info('De vorige poging was toch gelukt. Kijk even na of alles erop staat.')
        if (reeksFouten.size) toast.warning(`Reeks opgeslagen, maar niet gelukt: ${[...reeksFouten].join(', ')}.`)
        else toast.success('Terugkerende facturatie opgeslagen — elke maand verschijnt apart in “Te factureren”.')
        onSaved?.(null); onClose(); return
      } else {
        const r = await fetch('/api/admin/invoices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'aanmaken', aanmaak_sleutel: aanmaakSleutel.current, ...kop, ...(recurringMaand ? { recurring_maand: { recurring_id: recurringMaand.recurring_id, maand: recurringMaand.maand } } : {}) }) })
        const j = await r.json(); if (!r.ok) throw new Error(j.error)
        if (j.warning) toast.warning(j.warning)
        id = String(j.id)
        if (j.al_opgeslagen && intussenAangepast) await pasAan(id)
      }
      const fouten = await bewaarKosten({ invoice_id: id })
      if (!bewerken && zonderKost && !(await stuurKost({ action: 'geen_directe_kosten', invoice_id: id, bevestigd: true }))) fouten.push('geen interne kost')
      for (const f of bijlagen) {
        try { await laadOpViaLink('/api/admin/invoices/bijlagen', f, { maxMb: 15, velden: { invoice_id: id } }) }
        catch (e) { fouten.push(`bijlage “${f.name}”${e instanceof Error && !(e instanceof TypeError) ? ` (${e.message.replace(/\.$/, '')})` : ''}`) }
      }
      if (fouten.length) toast.warning(`Item opgeslagen, maar niet gelukt: ${fouten.join(', ')}.`)
      else toast.success(bewerken ? 'Item opgeslagen.' : 'Opgeslagen als te factureren.')
      onSaved?.(id, basis.datum); onClose()
    } catch (e) {
      // fetch gooit een TypeError als de verbinding wegvalt.
      toast.error(e instanceof TypeError ? 'De verbinding viel weg. Klik nog eens op opslaan: wat al bewaard is, komt er niet dubbel bij.' : e instanceof Error ? e.message : 'Opslaan mislukt. Er is niets bewaard; je invoer staat er nog.')
    } finally { setBezig(false); opslaanBezig.current = false }
  }

  const titel = bewerken ? 'Facturatie-item aanpassen' : recurringMaand ? `Eigen artikelen voor ${recurringMaand.maand}` : 'Nieuw facturatie-item'

  return (
    <div className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center sm:p-6 bg-black/40" role="dialog" aria-modal="true">
      <div className="bg-[#f7f7f5] dark:bg-gray-50 sm:rounded-2xl shadow-xl w-full max-w-4xl h-dvh sm:h-auto sm:max-h-[94dvh] flex flex-col overflow-hidden">
        {/* Kop + stappen */}
        <div className="bg-white border-b border-gray-200 px-4 sm:px-6 pt-4 pb-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-semibold text-gray-900 truncate">{titel}</h3>
            <button type="button" onClick={onClose} className="h-8 w-8 flex items-center justify-center rounded-lg hover:bg-gray-100" aria-label="Sluiten"><X className="h-4 w-4" /></button>
          </div>
          <ol className="mt-3 grid grid-cols-4 gap-1.5">
            {STAPPEN.map((s, i) => {
              const klaar = i < stap && !stapFout(i)
              return (
                <li key={s}>
                  <button type="button" onClick={() => setStap(i)} aria-current={stap === i ? 'step' : undefined}
                    className={`w-full text-left rounded-lg px-2 py-1.5 border transition-colors ${stap === i ? 'border-gray-900 bg-gray-100' : 'border-gray-200 bg-white hover:border-gray-400'}`}>
                    <span className="flex items-center gap-1.5 text-[11px] text-gray-500">
                      <span className={`h-4 w-4 rounded-full inline-flex items-center justify-center text-[10px] font-bold ${klaar ? 'bg-black text-white' : stap === i ? 'bg-black text-white' : 'bg-gray-200 text-gray-700'}`}>{klaar ? <Check className="h-2.5 w-2.5" /> : i + 1}</span>
                      <span className="hidden sm:inline">Stap {i + 1}</span>
                    </span>
                    <span className="block text-xs font-semibold text-gray-900 truncate">{s}</span>
                  </button>
                </li>
              )
            })}
          </ol>
        </div>

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
          {laden ? <div className="py-16 text-center text-gray-400"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></div> : laadFout ? (
            <div className="py-16 text-center text-sm text-gray-600 space-y-3">
              <p>Dit item kon niet geladen worden. {laadFout}</p>
              <button type="button" onClick={() => { setLaadFout(''); setLaden(true); setPoging((n) => n + 1) }} className="btn-secondary text-sm"><RotateCcw className="h-4 w-4" />Opnieuw proberen</button>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-gray-200 p-4 sm:p-6 space-y-5">
              {vertrokken && <div className="rounded-xl border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-900">Deze factuur is al verstuurd{vertrokken.nummer && ` als ${vertrokken.nummer}`}. {vertrokken.nummer ? 'Klant, artikelen, bedrag en btw liggen vast; enkel de rest kan je nog aanpassen. Klopt er iets niet, dan heb je een creditnota en een nieuwe factuur nodig.' : 'Vergeet niet dezelfde wijziging in de boekhouding door te voeren.'}</div>}
              {stap === 0 && <StapKlant klant={klant} klanten={klanten} onKies={kiesKlant} onKlant={(k) => { vraagKlant(); setKlant(k); setKlanten((l) => (l.some((x) => x.id === k.id) ? l.map((x) => (x.id === k.id ? { id: k.id, naam: k.naam, btw: k.btw } : x)) : [...l, { id: k.id, naam: k.naam, btw: k.btw }].sort((a, b) => a.naam.localeCompare(b.naam, 'nl')))) }} vastgezet={!!recurringMaand} />}
              {stap === 1 && <StapBasis basis={basis} setBasis={setBasis} contracten={contracten.filter((c) => !klant || !c.client_id || c.client_id === klant.id)} nieuw={!bewerken && !recurringMaand} />}
              {stap === 2 && <StapArtikelen regels={regels} setRegels={setRegels} btw={btw} inst={inst} artikelen={artikelen} setArtikelen={setArtikelen} kosten={kosten} setKosten={setKosten} datum={basis.datum}
                kostVerplicht={!bewerken && !maandKost} maandKost={maandKost} geenKost={geenKost} setGeenKost={setGeenKost} reeks={nieuweReeks ? { maanden: reeksMaanden(basis.datum.slice(0, 7), basis.eind_maand || null).length, open: !basis.eind_maand } : null} />}
              {stap === 2 && verlegd && <p className="mt-3 text-xs text-gray-500">{waaromNul(klant!)}</p>}
              {stap === 3 && (
                <StapControle klant={klant} basis={basis} regels={regels} totalen={totalen} kosten={kosten} ontbrekend={ontbrekend}
                  mededeling={mededeling} setMededeling={setMededeling} notitie={notitie} setNotitie={setNotitie} bijlagen={bijlagen} setBijlagen={setBijlagen} reeks={nieuweReeks} gaNaar={setStap} />
              )}
            </div>
          )}
        </div>

        {!laden && stap > 0 && dubbels.length > 0 && (
          <div className="bg-white border-t border-gray-200 px-4 sm:px-6 pt-3">
            <DubbelMelding metLink onGeenDubbel={(paar) => setDubbelGezien((s) => new Set(s).add(paar))}
              regels={dubbels.flatMap((match) => { const a = perBestaand.get(match.met); return a ? [{ match, ander: a }] : [] })} />
          </div>
        )}
        <div className="bg-white border-t border-gray-200 px-4 sm:px-6 py-3 flex items-center gap-2 flex-wrap">
          <div className="text-xs text-gray-600 tabular-nums mr-auto">
            {!laadFout && <>Totaal <b className="text-gray-900">{formatEuro(totalen.excl)}</b> excl. · <b className="text-gray-900">{formatEuro(totalen.incl)}</b> incl. btw</>}
          </div>
          <button type="button" onClick={() => setStap((s) => Math.max(0, s - 1))} disabled={stap === 0} className="btn-secondary text-sm"><ChevronLeft className="h-4 w-4" />Vorige</button>
          {stap < STAPPEN.length - 1
            ? <button type="button" onClick={volgende} disabled={!!laadFout} className="btn-primary text-sm">Volgende<ChevronRight className="h-4 w-4" /></button>
            : <button type="button" onClick={opslaan} disabled={bezig || laden || !!laadFout} className="btn-primary text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{bewerken ? 'Opslaan' : nieuweReeks ? 'Terugkerend opslaan' : 'Opslaan als te factureren'}</button>}
        </div>
      </div>
    </div>
  )
}

// ── Stap 1: klant ───────────────────────────────────────────────────────────
function StapKlant({ klant, klanten, onKies, onKlant, vastgezet }: { klant: KlantInfo | null; klanten: KlantOptie[]; onKies: (id: string) => void; onKlant: (k: KlantInfo) => void; vastgezet: boolean }) {
  const [zoek, setZoek] = useState('')
  const [nieuw, setNieuw] = useState(false)
  const [aanpassen, setAanpassen] = useState(false)
  const lijst = useMemo(() => {
    const q = zoek.trim().toLowerCase().replace(/[\s.]/g, '')
    return (q ? klanten.filter((k) => k.naam.toLowerCase().replace(/[\s.]/g, '').includes(q) || (k.btw ?? '').toLowerCase().replace(/[\s.]/g, '').includes(q)) : klanten).slice(0, 8)
  }, [zoek, klanten])

  if (nieuw) return <NieuweKlant voorstel={zoek} onKlaar={(k) => { onKlant(k); setNieuw(false); setZoek('') }} onKiesBestaand={(id) => { onKies(id); setNieuw(false) }} onAnnuleer={() => setNieuw(false)} />

  return (
    <div className="space-y-4">
      <div>
        <h4 className="font-semibold text-gray-900">Voor welke klant?</h4>
        <p className="text-sm text-gray-500">Zoek een bestaande klant. De facturatiegegevens komen uit de centrale klantenlijst; je hoeft niets opnieuw in te vullen.</p>
      </div>
      {klant && !aanpassen && (
        <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 flex items-start gap-3">
          <Building2 className="h-5 w-5 text-gray-500 mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1 text-sm">
            <div className="font-semibold text-gray-900">{klant.naam}</div>
            <div className="text-gray-600">{klant.btw ? `Btw ${klant.btw}` : <span className="text-amber-700">Geen btw-nummer</span>}</div>
            <div className="text-gray-600">{adresRegels(klant).join(', ') || <span className="text-gray-400">Geen facturatieadres</span>}</div>
            <div className="text-gray-500 text-xs mt-0.5">{[klant.contact, klant.facturatie_email || klant.email, klant.telefoon].filter(Boolean).join(' · ') || 'Geen contactgegevens'}</div>
          </div>
          <button type="button" onClick={() => setAanpassen(true)} className="btn-secondary text-xs shrink-0"><Pencil className="h-3.5 w-3.5" />Bekijken / aanpassen</button>
        </div>
      )}
      {klant && aanpassen && <KlantAanpassen klant={klant} onKlaar={(k) => { onKlant(k); setAanpassen(false) }} onAnnuleer={() => setAanpassen(false)} />}
      {!vastgezet && !aanpassen && (
        <div className="space-y-2">
          <div className="flex gap-2 flex-wrap">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input className={`${INP} pl-9`} placeholder={klant ? 'Andere klant zoeken op naam of btw-nummer…' : 'Zoek op naam of btw-nummer…'} value={zoek} onChange={(e) => setZoek(e.target.value)} autoFocus={!klant} />
            </div>
            <button type="button" onClick={() => setNieuw(true)} className="btn-secondary text-sm"><UserPlus className="h-4 w-4" />Nieuwe klant aanmaken</button>
          </div>
          {(zoek || !klant) && (
            <ul className="rounded-xl border border-gray-200 divide-y divide-gray-100 overflow-hidden">
              {lijst.length === 0 && <li className="px-3 py-3 text-sm text-gray-500">Geen klant gevonden. <button type="button" onClick={() => setNieuw(true)} className="underline">Nieuwe klant aanmaken</button></li>}
              {lijst.map((k) => (
                <li key={k.id}>
                  <button type="button" onClick={() => { onKies(k.id); setZoek('') }} className={`w-full text-left px-3 py-2 text-sm hover:bg-gray-200 flex items-center justify-between gap-2 ${klant?.id === k.id ? 'bg-gray-200' : ''}`}>
                    <span className="font-medium truncate">{k.naam}</span><span className="text-xs text-gray-500 shrink-0">{k.btw ?? ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/** Nieuwe klant binnen de huidige opdracht: enkel naam + btw-nummer verplicht; dubbels via het btw-nummer. */
function NieuweKlant({ voorstel, onKlaar, onKiesBestaand, onAnnuleer }: { voorstel: string; onKlaar: (k: KlantInfo) => void; onKiesBestaand: (id: string) => void; onAnnuleer: () => void }) {
  const [v, setV] = useState<KlantVelden>({ naam: /\d{6,}/.test(voorstel) ? '' : voorstel, btw: /\d{6,}/.test(voorstel) ? voorstel : '', contact: '', email: '', facturatie_email: '', telefoon: '', straat: '', postcode: '', gemeente: '', land: '' })
  const [bestaand, setBestaand] = useState<{ id: string; naam: string } | null>(null)
  const [bezig, setBezig] = useState(false)
  const set = (k: keyof KlantVelden, w: string) => setV((p) => ({ ...p, [k]: w }))
  // Dubbele klant? Meteen nakijken zodra er een btw-nummer staat.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const vraag = useLaatsteVraag()
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current)
    const geldt = vraag()
    const btw = v.btw.replace(/[^0-9A-Za-z]/g, '')
    if (btw.length < 8) { setBestaand(null); return }
    timer.current = setTimeout(async () => {
      try { const r = await fetch(`/api/admin/invoices/klant?btw=${encodeURIComponent(v.btw)}`); const j = await r.json(); if (geldt()) setBestaand(j.bestaand ?? null) } catch { /* */ }
    }, 350)
  }, [v.btw, vraag])
  const opslaan = async () => {
    if (!v.naam.trim()) { toast.error('De naam of bedrijfsnaam is verplicht.'); return }
    if (!v.btw.trim()) { toast.error('Het btw-nummer is verplicht.'); return }
    if (bestaand) { toast.error(`Deze klant bestaat al: ${bestaand.naam}.`); return }
    setBezig(true)
    try {
      const r = await fetch('/api/admin/invoices/klant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) })
      const j = await r.json()
      if (r.status === 409 && j.bestaand) { setBestaand(j.bestaand); throw new Error(j.error) }
      if (!r.ok) throw new Error(j.error)
      toast.success(`${j.klant.naam} toegevoegd aan de klantenlijst en geselecteerd.`)
      onKlaar(j.klant)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt') } finally { setBezig(false) }
  }
  return (
    <div className="space-y-4">
      <div>
        <h4 className="font-semibold text-gray-900">Nieuwe klant aanmaken</h4>
        <p className="text-sm text-gray-500">Enkel naam en btw-nummer zijn verplicht. De rest mag leeg blijven en later aangevuld worden. Wat je bij dit item al invulde, blijft bewaard.</p>
      </div>
      {bestaand && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 flex items-center gap-2 flex-wrap">
          <AlertTriangle className="h-4 w-4 shrink-0" />Er bestaat al een klant met dit btw-nummer: <b>{bestaand.naam}</b>.
          <button type="button" onClick={() => onKiesBestaand(bestaand.id)} className="btn-primary text-xs ml-auto">Deze klant gebruiken</button>
        </div>
      )}
      <KlantFormulier v={v} set={set} metNaam naamVerplicht />
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onAnnuleer} className="btn-secondary text-sm">Annuleren</button>
        <button type="button" onClick={opslaan} disabled={bezig || !!bestaand} className="btn-primary text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Klant opslaan en gebruiken</button>
      </div>
    </div>
  )
}

// ── Stap 2: basis ───────────────────────────────────────────────────────────
type Basis = { datum: string; contract_id: string; titel: string; type: FactuurType; prestatie_van: string; prestatie_tot: string; termijn: string; klant_referentie: string; eind_maand: string; terugkerende_omzet: boolean | null }
function StapBasis({ basis, setBasis, contracten, nieuw }: { basis: Basis; setBasis: React.Dispatch<React.SetStateAction<Basis>>; contracten: ContractOptie[]; nieuw: boolean }) {
  const zet = <K extends keyof Basis>(k: K, w: Basis[K]) => setBasis((b) => ({ ...b, [k]: w }))
  return (
    <div className="space-y-4">
      <div>
        <h4 className="font-semibold text-gray-900">Basisinformatie</h4>
        <p className="text-sm text-gray-500">Wanneer moet dit gefactureerd worden, en waarvoor?</p>
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label className={lbl}>Geplande facturatiedatum *</label>
          <input type="date" className={INP} value={basis.datum} onChange={(e) => zet('datum', e.target.value)} />
          <p className={hint}>Wanneer het gefactureerd moet worden — niet de dag waarop de factuur effectief verstuurd wordt.</p>
        </div>
        <div>
          <label className={lbl}>Type</label>
          <div className="grid grid-cols-4 gap-1 rounded-lg border border-gray-200 p-0.5 bg-gray-50">
            {FACTUUR_TYPES.map((t) => (
              <button key={t.key} type="button" disabled={!nieuw && t.key === 'terugkerend' && basis.type !== 'terugkerend'} onClick={() => zet('type', t.key)}
                className={`rounded-md px-1.5 py-1.5 text-xs font-medium disabled:opacity-40 ${basis.type === t.key ? 'm-pil' : 'text-gray-700 hover:bg-white'}`}>{t.label}</button>
            ))}
          </div>
          {basis.type === 'terugkerend' && nieuw && <p className={hint}>Er komt een maandelijkse reeks vanaf deze datum. Elke maand verschijnt apart, met eigen status; extra kosten, een prestatieperiode of een bijlage voeg je later per maand toe.</p>}
        </div>
        {basis.type === 'terugkerend' && nieuw && (
          <div>
            <label className={lbl}>Laatste maand <span className="text-gray-400 font-normal">— leeg = doorlopend</span></label>
            <MaandKiezer className={INP} waarde={basis.eind_maand || null} vanaf={(basis.datum || new Date().toISOString()).slice(0, 7)} leeg="— Doorlopend —" onWaarde={(ym) => zet('eind_maand', ym ?? '')} />
          </div>
        )}
        {!(basis.type === 'terugkerend' && nieuw) && (
          <div className="sm:col-span-2">
            <label className="flex items-start gap-2 text-sm cursor-pointer">
              <input type="checkbox" className="mt-0.5" checked={basis.terugkerende_omzet ?? basis.type === 'terugkerend'} onChange={(e) => zet('terugkerende_omzet', e.target.checked)} />
              <span><b className="font-medium">Terugkerende omzet</b> <span className="text-gray-500">— kenmerk voor terugkerende opdrachten (bv. maandelijks beheer). Het maanddoel telt altijd alle omzet mee.</span></span>
            </label>
          </div>
        )}
        <div className="sm:col-span-2">
          <label className={lbl}>Titel of omschrijving</label>
          <input className={INP} value={basis.titel} onChange={(e) => zet('titel', e.target.value)} placeholder="bv. Shoot nieuwe collectie — oktober" />
        </div>
        <div className="sm:col-span-2">
          <label className={lbl}>Project of dienst <span className="text-gray-400 font-normal">— optioneel, koppelen aan een contract</span></label>
          <select className={INP} value={basis.contract_id} onChange={(e) => zet('contract_id', e.target.value)}>
            <option value="">— Geen contract —</option>
            {contracten.map((c) => <option key={c.id} value={c.id}>{c.titel} · {c.label}</option>)}
          </select>
        </div>
        {!(basis.type === 'terugkerend' && nieuw) && (
          <div>
            <label className={lbl}>Prestatieperiode <span className="text-gray-400 font-normal">— indien relevant</span></label>
            <div className="flex items-center gap-2">
              <input type="date" className={INP} value={basis.prestatie_van} onChange={(e) => zet('prestatie_van', e.target.value)} aria-label="Prestatieperiode van" />
              <span className="text-gray-400">–</span>
              <input type="date" className={INP} value={basis.prestatie_tot} onChange={(e) => zet('prestatie_tot', e.target.value)} aria-label="Prestatieperiode tot" />
            </div>
          </div>
        )}
        <div>
          <label className={lbl}>Betaaltermijn</label>
          <div className="flex items-center gap-2"><input className={INP} inputMode="numeric" value={basis.termijn} onChange={(e) => zet('termijn', e.target.value.replace(/[^0-9]/g, ''))} /><span className="text-sm text-gray-500">dagen</span></div>
        </div>
        <div className="sm:col-span-2">
          <label className={lbl}>Bestelbonnummer of klantreferentie <span className="text-gray-400 font-normal">— optioneel</span></label>
          <input className={INP} value={basis.klant_referentie} onChange={(e) => zet('klant_referentie', e.target.value)} placeholder="bv. PO-2026-0815" />
          {(() => {
            const bb = contracten.find((c) => c.id === basis.contract_id)?.bestelbon?.trim()
            return bb ? <p className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-950">Bestelbon van het contract: <b>{bb}</b>. Die staat altijd op de factuur, ook als je hierboven iets anders invult.</p> : null
          })()}
        </div>
      </div>
    </div>
  )
}

// ── Stap 3: artikelen ───────────────────────────────────────────────────────
function StapArtikelen({ regels, setRegels, btw, inst, artikelen, setArtikelen, kosten, setKosten, datum, kostVerplicht, maandKost, geenKost, setGeenKost, reeks }: {
  regels: FactuurRegel[]; setRegels: (r: FactuurRegel[]) => void; btw: number; inst: Instellingen; artikelen: Artikel[]; setArtikelen: (a: Artikel[]) => void
  kosten: InterneKost[]; setKosten: (k: InterneKost[]) => void; datum: string
  /** Nieuw item: kost of uitdrukkelijk "geen interne kost" is verplicht. */
  kostVerplicht: boolean; maandKost: number; geenKost: boolean; setGeenKost: (v: boolean) => void
  /** Nieuwe reeks: bij hoeveel maanden de kost komt (null = geen reeks). */
  reeks: { maanden: number; open: boolean } | null
}) {
  const [km, setKm] = useState(false)
  const [kiezer, setKiezer] = useState(false)
  const [beheer, setBeheer] = useState(false)
  // Het venster van één artikel: een bestaande regel (index) of een nieuwe (met eventueel een opgeslagen artikel als start).
  const [venster, setVenster] = useState<{ i: number | null; start?: Partial<FactuurRegel> } | null>(null)
  const t = berekenTotalen(regels)
  const zonderLeeg = () => regels.filter((r) => r.artikel || r.omschrijving || r.prijs_excl)
  const uitArtikel = (a: Artikel) => {
    setKiezer(false)
    setVenster({ i: null, start: { artikel: a.naam, omschrijving: a.beschrijving ?? '', eenheid: a.eenheid, prijs_excl: a.prijs_excl ?? 0, btw_pct: a.btw_pct, is_extra: a.soort === 'doorgerekende_kost', classificatie: a.soort === 'doorgerekende_kost' ? 'doorgerekende_kost' : 'dienst' } })
  }
  const bewaarAlsArtikel = async (r: FactuurRegel) => {
    if (!r.artikel.trim()) { toast.error('Geef het artikel eerst een naam.'); return }
    try {
      const res = await fetch('/api/admin/invoices/artikelen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ naam: r.artikel, beschrijving: r.omschrijving || null, eenheid: r.eenheid, prijs_excl: r.prijs_excl || null, btw_pct: r.btw_pct, soort: r.is_extra ? 'doorgerekende_kost' : 'dienst' }) })
      const j = await res.json(); if (!res.ok) throw new Error(j.error)
      setArtikelen([...artikelen, j.artikel]); toast.success(`“${r.artikel}” bewaard als herbruikbaar artikel.`)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') }
  }
  return (
    <div className="space-y-4">
      <div>
        <h4 className="font-semibold text-gray-900">Artikelen</h4>
        <p className="text-sm text-gray-500">Alles wat de klant betaalt: diensten, kilometers, parking, extra uren, materiaal. Elke regel komt zo op de factuur.</p>
      </div>
      <div className="flex gap-2 flex-wrap">
        <button type="button" onClick={() => setVenster({ i: null })} className="btn-primary text-sm"><Plus className="h-4 w-4" />Artikel toevoegen</button>
        <div className="relative">
          <button type="button" onClick={() => setKiezer((x) => !x)} className="btn-secondary text-sm"><Bookmark className="h-4 w-4" />Opgeslagen artikel</button>
          {kiezer && (
            <div className="absolute z-20 mt-1 w-[min(18rem,calc(100vw-2rem))] rounded-xl border border-gray-200 bg-white shadow-lg p-1 max-h-72 overflow-y-auto">
              {artikelen.length === 0 && <div className="px-3 py-2 text-xs text-gray-500">Nog geen opgeslagen artikelen.</div>}
              {artikelen.map((a) => (
                <button key={a.id} type="button" onClick={() => uitArtikel(a)} className="w-full text-left px-3 py-2 rounded-lg hover:bg-gray-50 text-sm flex items-center justify-between gap-2">
                  <span className="truncate">{a.naam}</span><span className="text-xs text-gray-500 shrink-0">{a.prijs_excl ? `${formatEuro(a.prijs_excl)}/${a.eenheid}` : 'prijs invullen'}</span>
                </button>
              ))}
              <button type="button" onClick={() => { setBeheer(true); setKiezer(false) }} className="w-full text-left px-3 py-2 rounded-lg hover:bg-gray-50 text-xs text-gray-600 border-t border-gray-100 mt-1 flex items-center gap-1.5"><Settings2 className="h-3.5 w-3.5" />Opgeslagen artikelen beheren</button>
            </div>
          )}
        </div>
        <button type="button" onClick={() => setKm(true)} className="btn-secondary text-sm"><Car className="h-4 w-4" />Kilometers toevoegen</button>
      </div>

      <div className="rounded-xl border border-gray-200 overflow-hidden">
        {regels.length === 0 && <div className="p-6 text-center text-sm text-gray-500">Nog geen artikelen. Klik op Artikel toevoegen.</div>}
        {regels.length > 0 && (
          <div className="hidden sm:grid grid-cols-[1fr_7rem_5rem_7rem_auto] gap-3 px-3 py-2 bg-gray-50 text-[11px] text-gray-500 border-b border-gray-200">
            <span>Artikel</span><span className="text-right">Aantal × prijs</span><span className="text-right">Btw</span><span className="text-right">Totaal excl.</span><span className="w-[8.5rem]" />
          </div>
        )}
        <ul className="divide-y divide-gray-100">
          {regels.map((r, i) => {
            const b = berekenRegel(r)
            const korting = (r.korting_eur ?? 0) > 0 ? `korting ${formatEuro(r.korting_eur ?? 0)}` : r.korting_pct > 0 ? `korting ${r.korting_pct.toLocaleString('nl-BE')} %` : null
            return (
              <li key={`${r.id ?? 'n'}-${i}`} className="grid grid-cols-[1fr_auto] sm:grid-cols-[1fr_7rem_5rem_7rem_auto] gap-x-3 gap-y-1 px-3 py-2.5 items-center hover:bg-gray-50">
                <button type="button" onClick={() => setVenster({ i })} className="text-left min-w-0">
                  <div className="text-sm font-medium text-gray-900 truncate">{r.artikel || r.omschrijving || <span className="text-gray-400">Zonder naam</span>}</div>
                  {r.omschrijving && r.artikel && <div className="text-xs text-gray-500 line-clamp-2">{r.omschrijving}</div>}
                  <div className="flex flex-wrap gap-1.5 mt-0.5">
                    {r.is_extra && <span className="text-[10px] rounded bg-amber-50 text-amber-900 px-1.5 py-0.5">Extra / meerwerk</span>}
                    {korting && <span className="text-[10px] rounded bg-gray-100 text-gray-700 px-1.5 py-0.5">{korting}</span>}
                    {!(r.prijs_excl > 0) && <span className="text-[10px] rounded bg-red-50 text-red-800 px-1.5 py-0.5">Nog geen prijs</span>}
                  </div>
                </button>
                <span className="hidden sm:block text-right text-sm tabular-nums text-gray-700">{r.aantal.toLocaleString('nl-BE')} × {prijsTekst(r.prijs_excl)}</span>
                <span className="hidden sm:block text-right text-sm tabular-nums text-gray-500">{r.btw_pct.toLocaleString('nl-BE')} %</span>
                <span className="text-right text-sm font-semibold tabular-nums">{formatEuro(b.excl)}<span className="sm:hidden block text-[11px] font-normal text-gray-500">{r.aantal.toLocaleString('nl-BE')} × {prijsTekst(r.prijs_excl)} · {r.btw_pct.toLocaleString('nl-BE')} %</span></span>
                <div className="col-span-2 sm:col-span-1 flex items-center justify-end gap-0.5">
                  <IconKnop titel="Aanpassen" onClick={() => setVenster({ i })}><Pencil className="h-3.5 w-3.5" /></IconKnop>
                  <IconKnop titel="Omhoog" disabled={i === 0} onClick={() => setRegels(verplaatsRegel(regels, i, i - 1))}><ArrowUp className="h-3.5 w-3.5" /></IconKnop>
                  <IconKnop titel="Omlaag" disabled={i === regels.length - 1} onClick={() => setRegels(verplaatsRegel(regels, i, i + 1))}><ArrowDown className="h-3.5 w-3.5" /></IconKnop>
                  <IconKnop titel="Bewaren als herbruikbaar artikel" onClick={() => bewaarAlsArtikel(r)}><Bookmark className="h-3.5 w-3.5" /></IconKnop>
                  <IconKnop titel="Dupliceren" onClick={() => setRegels(dupliceerRegel(regels, i))}><Copy className="h-3.5 w-3.5" /></IconKnop>
                  <IconKnop titel="Verwijderen" rood onClick={() => setRegels(verwijderRegel(regels, i))}><Trash2 className="h-3.5 w-3.5" /></IconKnop>
                </div>
              </li>
            )
          })}
        </ul>
      </div>

      <div className="rounded-xl bg-gray-50 border border-gray-200 p-4 text-sm tabular-nums space-y-1 ml-auto max-w-sm">
        <div className="flex justify-between"><span>Subtotaal excl. btw</span><b>{formatEuro(t.excl)}</b></div>
        {t.extra.excl > 0 && <div className="flex justify-between text-[12px] text-gray-500"><span>waarvan binnen contractwaarde · extra kosten</span><span>{formatEuro(t.contractueel.excl)} · {formatEuro(t.extra.excl)}</span></div>}
        {t.perBtw.map((p) => <div key={p.pct} className="flex justify-between text-gray-600"><span>Btw {p.pct.toLocaleString('nl-BE')} %</span><span>{formatEuro(p.btw)}</span></div>)}
        <div className="flex justify-between border-t border-gray-200 pt-1 text-base"><span>Totaal incl. btw</span><b>{formatEuro(t.incl)}</b></div>
      </div>

      {/* Interne kost: NIET op de factuur, wel in Kosten en winst en in Financiële planning. Verplicht bij een nieuw item (24 dec 2026). */}
      {(() => {
        const echte = kosten.filter((k) => k.omschrijving.trim())
        const ingevuld = echte.length > 0 && echte.every((k) => (k.bedrag ?? 0) > 0)
        const ok = !kostVerplicht || ingevuld || (geenKost && echte.length === 0)
        const kostTotaal = echte.reduce((t, k) => t + (k.bedrag ?? 0), maandKost)
        const omzet = berekenTotalen(regels).excl
        return (
          <div className={`rounded-xl border-2 p-4 space-y-3 ${ok ? 'border-green-200 bg-green-50/50' : 'border-amber-400 bg-amber-50'}`}>
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-gray-900 inline-flex items-center gap-1.5"><Wallet className="h-4 w-4" />Interne kost{kostVerplicht && <span className="text-[10px] font-semibold uppercase tracking-wide rounded-full bg-gray-900 text-white px-1.5 py-0.5">verplicht</span>}</div>
                <p className="text-[12px] text-gray-600 mt-0.5">Wat kost deze factuur ons? Bv. een contract van € 2.000 waarvoor de onderaannemer filmt en monteert voor € 1.000. Staat niet op de factuur, telt mee als kost in de maand van de factuur.</p>
                {reeks !== null && <p className="text-[11px] text-gray-500 mt-0.5">Terugkerend: de kost komt bij elke maand van de reeks ({reeks.open ? 'zonder eindmaand: de eerste 12 maanden' : `${reeks.maanden} maanden`}). Per maand aan te passen bij het factureren.</p>}
                {maandKost > 0 && <p className="text-[12px] font-medium text-gray-900 mt-0.5">Bij deze maand staat al {formatEuro(maandKost)} interne kost. Die gaat vanzelf mee naar deze factuur.</p>}
              </div>
            </div>
            {kosten.map((k, i) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-[1fr_140px_1fr_auto] gap-2 items-end">
                <div><label className={lbl}>Waarvoor</label><input className={INP} value={k.omschrijving} placeholder="bv. videograaf en montage" onChange={(e) => setKosten(kosten.map((x, j) => (j === i ? { ...x, omschrijving: e.target.value } : x)))} /></div>
                <div><label className={lbl}>Bedrag excl. btw{reeks !== null ? ' per maand' : ''}</label><GetalInvoer className={INP} waarde={k.bedrag} min={0} onWaarde={(n) => setKosten(kosten.map((x, j) => (j === i ? { ...x, bedrag: n } : x)))} /></div>
                <div><label className={lbl}>Leverancier <span className="text-gray-400 font-normal">— optioneel</span></label><input className={INP} value={k.leverancier} onChange={(e) => setKosten(kosten.map((x, j) => (j === i ? { ...x, leverancier: e.target.value } : x)))} /></div>
                <IconKnop titel="Verwijderen" rood onClick={() => setKosten(kosten.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5" /></IconKnop>
              </div>
            ))}
            <div className="flex items-center gap-2 flex-wrap">
              <button type="button" onClick={() => { setGeenKost(false); setKosten([...kosten, { omschrijving: '', bedrag: null, leverancier: '' }]) }} className={`${kosten.length === 0 ? 'btn-primary' : 'btn-secondary'} text-xs`}><Plus className="h-3.5 w-3.5" />{kosten.length === 0 ? 'Interne kost toevoegen' : 'Nog een kost'}</button>
              {kostVerplicht && echte.length === 0 && (
                <button type="button" onClick={() => { setKosten([]); setGeenKost(!geenKost) }} aria-pressed={geenKost}
                  className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${geenKost ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-300 hover:border-gray-500'}`}>{geenKost ? <span className="inline-flex items-center gap-1"><Check className="h-3.5 w-3.5" />Geen interne kost</span> : 'Geen interne kost'}</button>
              )}
              {ingevuld && omzet > 0 && <span className="text-xs text-gray-700 ml-auto">Kost {formatEuro(kostTotaal)} · winst <b>{formatEuro(omzet - kostTotaal)}</b> ({Math.round(((omzet - kostTotaal) / omzet) * 100)}%)</span>}
            </div>
          </div>
        )
      })()}

      {venster && (
        <ArtikelVenster regel={venster.i === null ? null : regels[venster.i] ?? null} start={venster.start} btw={btw} artikelen={artikelen}
          onArtikel={(a) => setArtikelen([...artikelen, a])} onSluit={() => setVenster(null)}
          onBewaar={(r) => { setRegels(venster.i === null ? hernummer([...zonderLeeg(), r]) : regels.map((x, j) => (j === venster.i ? r : x))); setVenster(null) }} />
      )}
      {km && <KilometerDialoog inst={inst} datum={datum} onClose={() => setKm(false)} onToevoegen={(r) => { setRegels(hernummer([...regels.filter((x) => x.artikel || x.omschrijving || x.prijs_excl), r])); setKm(false) }} />}
      {beheer && <ArtikelBeheer artikelen={artikelen} setArtikelen={setArtikelen} onClose={() => setBeheer(false)} />}
    </div>
  )
}

function IconKnop({ titel, onClick, disabled, rood, children }: { titel: string; onClick: () => void; disabled?: boolean; rood?: boolean; children: React.ReactNode }) {
  return <button type="button" title={titel} aria-label={titel} onClick={onClick} disabled={disabled} className={`h-7 w-7 rounded-lg flex items-center justify-center disabled:opacity-30 ${rood ? 'text-red-600 hover:bg-red-50' : 'text-gray-600 hover:bg-gray-100'}`}>{children}</button>
}

/** Kilometervergoeding: totaal gereden km × afgesproken tarief → gewone factuurregel. */
function KilometerDialoog({ inst, datum, onClose, onToevoegen }: { inst: Instellingen; datum: string; onClose: () => void; onToevoegen: (r: FactuurRegel) => void }) {
  const [v, setV] = useState({ datum, traject: '', km: null as number | null, tarief: (inst.km_tarief_excl || null) as number | null, btw: inst.km_btw_pct as number | null })
  const regel = v.km && v.tarief ? kmRegel({ datum: v.datum, traject: v.traject, km: v.km, tarief: v.tarief, btw: v.btw ?? 21 }) : null
  const b = regel ? berekenRegel(regel) : null
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/30" role="dialog" aria-modal="true">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5 space-y-3">
        <div className="flex items-center justify-between"><h4 className="font-semibold flex items-center gap-2"><Car className="h-4 w-4" />Kilometers toevoegen</h4><button type="button" onClick={onClose} className="h-7 w-7 rounded-lg hover:bg-gray-100 flex items-center justify-center" aria-label="Sluiten"><X className="h-4 w-4" /></button></div>
        <div className="grid grid-cols-2 gap-3">
          <div><label className={lbl}>Datum van de verplaatsing</label><input type="date" className={INP} value={v.datum} onChange={(e) => setV({ ...v, datum: e.target.value })} /></div>
          <div><label className={lbl}>Totaal gereden km</label><GetalInvoer className={INP} waarde={v.km} min={0} onWaarde={(n) => setV({ ...v, km: n })} /></div>
          <div className="col-span-2"><label className={lbl}>Omschrijving of traject</label><input className={INP} value={v.traject} onChange={(e) => setV({ ...v, traject: e.target.value })} placeholder="bv. shoot bij klant, Hasselt – Antwerpen" /></div>
          <div><label className={lbl}>Tarief per km (excl. btw)</label><GetalInvoer className={INP} waarde={v.tarief} min={0} onWaarde={(n) => setV({ ...v, tarief: n })} /></div>
          <div><label className={lbl}>Btw %</label><GetalInvoer className={INP} waarde={v.btw} min={0} max={100} onWaarde={(n) => setV({ ...v, btw: n })} /></div>
        </div>
        <p className="text-[11px] text-gray-500">Vul het <b>totaal</b> aantal gereden kilometers in — een retourrit wordt niet automatisch verdubbeld. Het tarief is jullie afgesproken commerciële tarief{inst.km_tarief_excl ? ` (standaard ${formatEuro(inst.km_tarief_excl)}/km, instelbaar in Instellingen → Facturatie)` : ' (stel een standaard in via Instellingen → Facturatie)'}.</p>
        {regel && b && (
          <div className="rounded-xl bg-gray-50 border border-gray-200 p-3 text-sm">
            <div className="text-gray-800">{regel.omschrijving}</div>
            <div className="font-semibold tabular-nums mt-1">{formatEuro(b.excl)} excl. btw · {formatEuro(b.incl)} incl.</div>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-secondary text-sm">Annuleren</button>
          <button type="button" disabled={!regel} onClick={() => regel && onToevoegen(regel)} className="btn-primary text-sm"><Plus className="h-4 w-4" />Als factuurregel toevoegen</button>
        </div>
      </div>
    </div>
  )
}

/** Herbruikbare artikelen beheren: aanpassen en verwijderen. */
function ArtikelBeheer({ artikelen, setArtikelen, onClose }: { artikelen: Artikel[]; setArtikelen: (a: Artikel[]) => void; onClose: () => void }) {
  const [bewerk, setBewerk] = useState<Artikel | null>(null)
  const [bezig, setBezig] = useState(false)
  const bewaar = async () => {
    if (!bewerk) return
    setBezig(true)
    try {
      const nieuw = !bewerk.id
      const body = nieuw ? bewerk : { id: bewerk.id, ...enkelGewijzigd(bewerk, artikelen.find((a) => a.id === bewerk.id) ?? {}) }
      const r = await fetch('/api/admin/invoices/artikelen', { method: nieuw ? 'POST' : 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      setArtikelen(nieuw ? [...artikelen, j.artikel] : artikelen.map((a) => (a.id === j.artikel.id ? j.artikel : a))); setBewerk(null); toast.success('Artikel bewaard.')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) }
  }
  const verwijder = async (a: Artikel) => {
    if (!(await zekerWeten(`“${a.naam}” verwijderen uit de opgeslagen artikelen? Bestaande facturatie-items veranderen niet.`))) return
    try {
      const r = await fetch(`/api/admin/invoices/artikelen?id=${a.id}`, { method: 'DELETE' }); const j = await r.json(); if (!r.ok) throw new Error(j.error)
      setArtikelen(artikelen.filter((x) => x.id !== a.id)); toast.success('Verwijderd.')
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Verwijderen mislukt') }
  }
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/30" role="dialog" aria-modal="true">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg p-5 space-y-3 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between"><h4 className="font-semibold">Opgeslagen artikelen</h4><button type="button" onClick={onClose} className="h-7 w-7 rounded-lg hover:bg-gray-100 flex items-center justify-center" aria-label="Sluiten"><X className="h-4 w-4" /></button></div>
        {bewerk ? (
          <div className="space-y-3">
            <div><label className={lbl}>Naam *</label><input className={INP} value={bewerk.naam} onChange={(e) => setBewerk({ ...bewerk, naam: e.target.value })} /></div>
            <div><label className={lbl}>Beschrijving</label><textarea rows={2} className={INP} value={bewerk.beschrijving ?? ''} onChange={(e) => setBewerk({ ...bewerk, beschrijving: e.target.value })} /></div>
            <div className="grid grid-cols-3 gap-3">
              <div><label className={lbl}>Eenheid</label><input className={INP} list="ngm-eenheden" value={bewerk.eenheid} onChange={(e) => setBewerk({ ...bewerk, eenheid: e.target.value })} /><datalist id="ngm-eenheden">{EENHEDEN.map((u) => <option key={u} value={u} />)}</datalist></div>
              <div><label className={lbl}>Prijs excl.</label><GetalInvoer className={INP} waarde={bewerk.prijs_excl} min={0} onWaarde={(n) => setBewerk({ ...bewerk, prijs_excl: n })} /></div>
              <div><label className={lbl}>Btw %</label><GetalInvoer className={INP} waarde={bewerk.btw_pct} min={0} max={100} onWaarde={(n) => setBewerk({ ...bewerk, btw_pct: n ?? 21 })} /></div>
            </div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={bewerk.soort === 'doorgerekende_kost'} onChange={(e) => setBewerk({ ...bewerk, soort: e.target.checked ? 'doorgerekende_kost' : 'dienst' })} />Doorgerekende kost (bv. parking, huur, kilometers)</label>
            <div className="flex justify-end gap-2"><button type="button" onClick={() => setBewerk(null)} className="btn-secondary text-sm">Terug</button><button type="button" onClick={bewaar} disabled={bezig} className="btn-primary text-sm">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Opslaan</button></div>
          </div>
        ) : (
          <>
            <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
              {artikelen.length === 0 && <li className="px-3 py-3 text-sm text-gray-500">Nog geen artikelen.</li>}
              {artikelen.map((a) => (
                <li key={a.id} className="px-3 py-2 flex items-center gap-2">
                  <div className="min-w-0 flex-1"><div className="text-sm font-medium truncate">{a.naam}</div><div className="text-[11px] text-gray-500">{a.prijs_excl ? `${formatEuro(a.prijs_excl)} per ${a.eenheid}` : `per ${a.eenheid} · prijs per item invullen`}{a.soort === 'doorgerekende_kost' ? ' · doorgerekende kost' : ''}</div></div>
                  <IconKnop titel="Aanpassen" onClick={() => setBewerk(a)}><Pencil className="h-3.5 w-3.5" /></IconKnop>
                  <IconKnop titel="Verwijderen" rood onClick={() => verwijder(a)}><Trash2 className="h-3.5 w-3.5" /></IconKnop>
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => setBewerk({ id: '', naam: '', beschrijving: '', eenheid: 'stuk', prijs_excl: null, btw_pct: 21, soort: 'dienst' })} className="btn-secondary text-sm"><Plus className="h-4 w-4" />Nieuw artikel</button>
          </>
        )}
      </div>
    </div>
  )
}

// ── Stap 4: mededeling & controle ───────────────────────────────────────────
function StapControle({ klant, basis, regels, totalen, kosten, ontbrekend, mededeling, setMededeling, notitie, setNotitie, bijlagen, setBijlagen, reeks, gaNaar }: {
  klant: KlantInfo | null; basis: Basis; regels: FactuurRegel[]; totalen: ReturnType<typeof berekenTotalen>; kosten: InterneKost[]; ontbrekend: string[]
  mededeling: string; setMededeling: (s: string) => void; notitie: string; setNotitie: (s: string) => void; bijlagen: File[]; setBijlagen: (f: File[]) => void; reeks: boolean; gaNaar: (i: number) => void
}) {
  const type = FACTUUR_TYPES.find((t) => t.key === basis.type)?.label
  return (
    <div className="space-y-5">
      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label className={lbl}>Mededeling voor op de factuur</label>
          <textarea rows={4} className={INP} value={mededeling} onChange={(e) => setMededeling(e.target.value)} placeholder="Tekst die op de factuur mag overnemen." />
        </div>
        <div>
          <label className={lbl}>Interne notitie voor wie factureert <span className="text-gray-400 font-normal">— komt niet op de factuur{reeks ? ', staat bij de eerste maand' : ''}</span></label>
          <textarea rows={4} className={`${INP} bg-amber-50/50`} value={notitie} onChange={(e) => setNotitie(e.target.value)} placeholder="Info voor het team, bv. ‘klant vroeg om aparte factuur voor de kilometers’." />
        </div>
      </div>
      {!reeks && (
        <div>
          <label className={lbl}>Bijlage <span className="text-gray-400 font-normal">— optioneel, bv. bestelbon of bewijs van een extra kost</span></label>
          <label className="btn-secondary text-sm cursor-pointer w-fit"><Paperclip className="h-4 w-4" />Bestand kiezen<input type="file" className="hidden" multiple onChange={(e) => { setBijlagen([...bijlagen, ...Array.from(e.target.files ?? [])]); e.target.value = '' }} /></label>
          {bijlagen.length > 0 && (
            <ul className="mt-2 space-y-1">{bijlagen.map((f, i) => <li key={i} className="flex items-center gap-2 text-sm"><Paperclip className="h-3.5 w-3.5 text-gray-400" />{f.name}<button type="button" onClick={() => setBijlagen(bijlagen.filter((_, j) => j !== i))} className="text-red-600 text-xs underline">weg</button></li>)}</ul>
          )}
        </div>
      )}

      <div className="rounded-xl border border-gray-200 overflow-hidden">
        <div className="bg-gray-50 px-4 py-2 text-xs font-semibold text-gray-600">Overzicht</div>
        <div className="p-4 space-y-3 text-sm">
          {ontbrekend.length > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
              <div className="font-semibold flex items-center gap-1.5"><AlertTriangle className="h-4 w-4" />Gegevens ontbreken</div>
              <ul className="list-disc pl-5 mt-1">{ontbrekend.map((o) => <li key={o}>{o}</li>)}</ul>
              <p className="text-xs mt-1">Je kunt het item toch opslaan; wie factureert, ziet dan dat er iets ontbreekt.</p>
            </div>
          )}
          <Rij label="Klant" onWijzig={() => gaNaar(0)}>{klant ? <>{klant.naam}{klant.btw ? ` · ${klant.btw}` : ''}</> : <span className="text-red-600">nog geen klant</span>}</Rij>
          <Rij label="Geplande facturatiedatum" onWijzig={() => gaNaar(1)}>{basis.datum ? basis.datum.split('-').reverse().join('/') : '—'}{type ? ` · ${type}` : ''}{basis.titel ? ` · ${basis.titel}` : ''}</Rij>
          <Rij label="Artikelen" onWijzig={() => gaNaar(2)}>
            <ul className="space-y-0.5">{regels.map((r, i) => { const b = berekenRegel(r); return <li key={i} className="flex justify-between gap-3"><span className="truncate">{r.artikel || r.omschrijving || '(zonder naam)'} · {r.aantal.toLocaleString('nl-BE')} {r.eenheid}</span><span className="tabular-nums shrink-0">{formatEuro(b.excl)}</span></li> })}</ul>
          </Rij>
          <div className="border-t border-gray-100 pt-2 tabular-nums space-y-0.5 max-w-xs ml-auto">
            <div className="flex justify-between"><span>Subtotaal excl. btw</span><b>{formatEuro(totalen.excl)}</b></div>
            {totalen.perBtw.map((p) => <div key={p.pct} className="flex justify-between text-gray-600"><span>Btw {p.pct.toLocaleString('nl-BE')} %</span><span>{formatEuro(p.btw)}</span></div>)}
            <div className="flex justify-between text-base"><span>Totaal incl. btw</span><b>{formatEuro(totalen.incl)}</b></div>
          </div>
          {kosten.filter((k) => k.omschrijving.trim()).length > 0 && <p className="text-xs text-gray-500">+ {kosten.filter((k) => k.omschrijving.trim()).length} interne kost(en) — niet op de factuur, wel in Kosten en winst.</p>}
        </div>
      </div>
    </div>
  )
}

function Rij({ label, children, onWijzig }: { label: string; children: React.ReactNode; onWijzig: () => void }) {
  return (
    <div className="grid grid-cols-[100px_1fr_auto] sm:grid-cols-[150px_1fr_auto] gap-2 items-start">
      <span className="text-gray-500">{label}</span><div className="min-w-0">{children}</div>
      <button type="button" onClick={onWijzig} className="text-xs underline text-gray-600">wijzigen</button>
    </div>
  )
}

/** Maanden van een nieuwe reeks voor de interne kost: t.e.m. de eindmaand (hoogstens 36), zonder eindmaand de eerste 12. */
function reeksMaanden(start: string, eind: string | null): string[] {
  const uit: string[] = []
  let [j, m] = start.split('-').map(Number)
  const max = eind ? 36 : 12
  while (uit.length < max) {
    const k = `${j}-${String(m).padStart(2, '0')}`
    if (eind && k > eind) break
    uit.push(k)
    m += 1; if (m > 12) { m = 1; j += 1 }
  }
  return uit
}
