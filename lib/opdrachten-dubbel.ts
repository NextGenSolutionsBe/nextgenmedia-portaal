// Dubbele kaarten in de Pipeline (23 dec 2026, op vraag) — pure regels, getest in tests/opdrachten-dubbel.test.ts.
//
// Een klant mag meerdere kaarten hebben, maar elke kaart een eigen dienst. Dubbel =
// dezelfde klant, hetzelfde bedrijf en dezelfde dienst (of een van beide zonder dienst),
// en beide kaarten nog niet in uitvoering. Twee kaarten met elk een eigen contract zijn
// twee projecten, nooit dubbel. Een kaart in uitvoering telt niet: een vernieuwing
// (social media 2027 terwijl 2026 nog loopt) is een nieuwe kaart.
//
//  - Met de hand een kaart toevoegen die dubbel is: de server weigert en noemt de kaart.
//  - Een contract of offerte die een kaart zoekt: eerst de bestaande kaart van die klant,
//    dat bedrijf en die dienst (ook als "Kaart aanmaken" gekozen werd), pas dan een nieuwe.
//  - Wat al dubbel staat: op het bord aangeduid, en samenvoegen is één klik.

import { bedrijfVanKaart, dienstInfo, kolomRang, kolomVan, normaliseerDiensten, raadDiensten, type Bedrijf, type KolomKey } from './opdrachten-kanban'
import { normalizeName } from './sales/dedupe'

export type DubbelKaart = {
  id: string
  client_id: string | null
  /** Naam van de klant (uit het klantdossier), anders de vrije naam op de kaart. */
  klant_naam?: string | null
  klant_vrij?: string | null
  titel?: string | null
  status: string
  merk?: string | null
  bedrijf?: string | null
  diensten?: string[] | null
  contract_id?: string | null
  /** Het bedrijf van het contract op de kaart: gaat voor op wat de kaart zelf zegt. */
  contract_bedrijf?: string | null
  ngs_deal_id?: string | null
  created_at?: string | null
}

/** Kolommen waarin per klant, bedrijf en dienst maar één kaart mag staan: alles vóór In uitvoering. */
export const NOG_NIET_IN_UITVOERING: KolomKey[] = ['potentieel', 'offerte', 'geaccepteerd', 'contract', 'getekend']
export const teltVoorDubbel = (status: string | null | undefined): boolean => NOG_NIET_IN_UITVOERING.includes(kolomVan(status))

/** Het bedrijf: dat van het contract als we het kennen, anders dat van de kaart. */
export function bedrijfVoorDubbel(k: Pick<DubbelKaart, 'merk' | 'bedrijf' | 'diensten' | 'contract_bedrijf'>): Bedrijf {
  if (k.contract_bedrijf === 'nextgenmedia' || k.contract_bedrijf === 'nextgensolutions') return k.contract_bedrijf
  return bedrijfVanKaart({ merk: k.merk, bedrijf: k.bedrijf, diensten: k.diensten ?? [] })
}

const tekstSleutel = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()

/**
 * De diensten waarmee we vergelijken. NextGenSolutions kent maar één dienst (AI en
 * software op maat), dus daar telt elke kaart als dezelfde dienst. Zonder diensten op
 * de kaart: wat de titel doet vermoeden. Leeg = we weten het niet.
 */
export function dienstenVoorDubbel(k: Pick<DubbelKaart, 'merk' | 'bedrijf' | 'diensten' | 'contract_bedrijf' | 'titel'>): string[] {
  if (bedrijfVoorDubbel(k) === 'nextgensolutions') return ['ngs']
  const eigen = normaliseerDiensten(k.diensten ?? []).filter((d) => dienstInfo(d).key !== 'ngs')
  const lijst = eigen.length ? eigen : raadDiensten(k.titel).filter((d) => d !== 'ngs')
  return [...new Set(lijst.map((d) => dienstInfo(d).key ?? tekstSleutel(d)))]
}

/** Botsen de diensten? Ja als ze een dienst delen, of als een van beide er geen heeft. */
export function dienstenBotsen(a: string[], b: string[]): boolean {
  if (!a.length || !b.length) return true
  return a.some((d) => b.includes(d))
}

const naamVan = (k: Pick<DubbelKaart, 'klant_naam' | 'klant_vrij'>): string | null => {
  const s = normalizeName(String(k.klant_naam ?? k.klant_vrij ?? ''))
  return s.length >= 3 ? s : null
}

/** Dezelfde klant: hetzelfde klantdossier, of (als een van beide nog geen dossier heeft) dezelfde naam. */
export function zelfdeKlant(a: Pick<DubbelKaart, 'client_id' | 'klant_naam' | 'klant_vrij'>, b: Pick<DubbelKaart, 'client_id' | 'klant_naam' | 'klant_vrij'>): boolean {
  if (a.client_id && b.client_id) return a.client_id === b.client_id
  const na = naamVan(a), nb = naamVan(b)
  return !!na && na === nb
}

/** Zijn twee bestaande kaarten dubbel? */
export function isDubbelPaar(a: DubbelKaart, b: DubbelKaart): boolean {
  if (a.id === b.id) return false
  if (!teltVoorDubbel(a.status) || !teltVoorDubbel(b.status)) return false
  // Twee contracten (of twee deals) = twee projecten.
  if (a.contract_id && b.contract_id) return false
  if (a.ngs_deal_id && b.ngs_deal_id && a.ngs_deal_id !== b.ngs_deal_id) return false
  if (!zelfdeKlant(a, b)) return false
  if (bedrijfVoorDubbel(a) !== bedrijfVoorDubbel(b)) return false
  return dienstenBotsen(dienstenVoorDubbel(a), dienstenVoorDubbel(b))
}

/** Per kaart: met welke andere kaarten ze dubbel lijkt. Enkel kaarten die er minstens één hebben. */
export function dubbelePerKaart(kaarten: DubbelKaart[]): Map<string, string[]> {
  const uit = new Map<string, string[]>()
  const perKlant = new Map<string, DubbelKaart[]>()
  for (const k of kaarten) {
    if (!teltVoorDubbel(k.status)) continue
    // Groeperen op naam (zo vinden we ook een prospect zonder dossier bij een klant met dossier).
    const sleutel = naamVan(k) ?? (k.client_id ? `c:${k.client_id}` : null)
    if (!sleutel) continue
    perKlant.set(sleutel, [...(perKlant.get(sleutel) ?? []), k])
  }
  for (const groep of perKlant.values()) {
    for (let i = 0; i < groep.length; i++) {
      for (let j = i + 1; j < groep.length; j++) {
        const a = groep[i], b = groep[j]
        if (!isDubbelPaar(a, b)) continue
        uit.set(a.id, [...(uit.get(a.id) ?? []), b.id])
        uit.set(b.id, [...(uit.get(b.id) ?? []), a.id])
      }
    }
  }
  return uit
}

export type NieuweKaart = Pick<DubbelKaart, 'client_id' | 'klant_naam' | 'klant_vrij' | 'titel' | 'merk' | 'bedrijf' | 'diensten'>

/** Bestaande kaarten waar een nieuwe kaart (met de hand) dubbel mee zou zijn. Leeg = mag. */
export function dubbelVoorNieuweKaart(nieuw: NieuweKaart, bestaande: DubbelKaart[]): DubbelKaart[] {
  const bedrijf = bedrijfVoorDubbel(nieuw)
  const diensten = dienstenVoorDubbel(nieuw)
  return bestaande
    .filter((k) => teltVoorDubbel(k.status) && zelfdeKlant(nieuw, k) && bedrijfVoorDubbel(k) === bedrijf && dienstenBotsen(diensten, dienstenVoorDubbel(k)))
    .sort((a, b) => kolomRang(kolomVan(b.status)) - kolomRang(kolomVan(a.status)) || String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))
}

const KOLOM_NAAM: Record<KolomKey, string> = {
  potentieel: 'Afspraak', offerte: 'Voorstel gestuurd', geaccepteerd: 'Voorstel aanvaard', contract: 'Contract verstuurd',
  getekend: 'Contract getekend', uitvoering: 'In uitvoering', afgerond: 'Afgerond', stopgezet: 'Verloren',
}
export const kolomNaam = (status: string | null | undefined): string => KOLOM_NAAM[kolomVan(status)]

/** De melding als een nieuwe kaart dubbel is. */
export function dubbelMelding(nieuw: NieuweKaart, dubbel: DubbelKaart): string {
  const klant = String(nieuw.klant_naam ?? nieuw.klant_vrij ?? dubbel.klant_naam ?? '').trim() || 'Deze klant'
  const titel = String(dubbel.titel ?? '').trim() || 'zonder titel'
  const waar = `"${titel}" (${kolomNaam(dubbel.status)})`
  const d = dienstenVoorDubbel(dubbel)
  if (bedrijfVoorDubbel(dubbel) === 'nextgensolutions') return `${klant} heeft al een kaart bij NextGenSolutions: ${waar}. Open die kaart in plaats van een nieuwe te maken.`
  if (!d.length) return `${klant} heeft al een kaart zonder dienst: ${waar}. Open die kaart, of geef ze eerst een dienst.`
  const nieuwD = dienstenVoorDubbel(nieuw)
  if (!nieuwD.length) return `${klant} heeft al een kaart: ${waar}. Kies een andere dienst voor de nieuwe kaart, of open die kaart.`
  const gedeeld = d.find((x) => nieuwD.includes(x)) ?? d[0]
  const label = dienstInfo(gedeeld).kort ?? dienstInfo(gedeeld).label.toLowerCase()
  return `${klant} heeft al een kaart voor ${label}: ${waar}. Open die kaart, of kies een andere dienst.`
}

export type DocVoorKaart = {
  client_id: string | null
  klant_naam?: string | null
  /** Het bedrijf van het contract of de offerte, als we het weten. */
  bedrijf?: string | null
  /** De diensten van het document (uit titel en soort geraden). */
  diensten: string[]
}

/**
 * Welke bestaande kaart krijgt een nieuw contract of een nieuwe offerte? Dezelfde klant,
 * hetzelfde bedrijf, botsende dienst, nog niet in uitvoering. Een contract enkel op een
 * kaart zonder contract; een offerte enkel op een kaart in Afspraak of Voorstel gestuurd
 * (zonder contract). Een kaart met precies die dienst gaat voor, dan de kaart die het
 * verst staat, dan de recentste. Null = een nieuwe kaart.
 */
export function kaartVoorDocument(doc: DocVoorKaart, kaarten: DubbelKaart[], voor: 'contract' | 'offerte'): string | null {
  const docBedrijf = doc.bedrijf === 'nextgenmedia' || doc.bedrijf === 'nextgensolutions' ? doc.bedrijf : null
  const docDiensten = docBedrijf === 'nextgensolutions' ? ['ngs'] : [...new Set(doc.diensten.filter((d) => d !== 'ngs').map((d) => dienstInfo(d).key ?? tekstSleutel(d)))]
  const kandidaten = kaarten.filter((k) => {
    if (k.contract_id) return false
    const kolom = kolomVan(k.status)
    if (voor === 'offerte' ? !(kolom === 'potentieel' || kolom === 'offerte') : !teltVoorDubbel(k.status)) return false
    if (!zelfdeKlant({ client_id: doc.client_id, klant_naam: doc.klant_naam }, k)) return false
    const kaartBedrijf = bedrijfVoorDubbel(k)
    if (docBedrijf && kaartBedrijf !== docBedrijf) return false
    return dienstenBotsen(docDiensten, kaartBedrijf === 'nextgensolutions' ? ['ngs'] : dienstenVoorDubbel(k))
  })
  // Een dienst die op de kaart staat gaat voor op een dienst uit de titel.
  const precies = (k: DubbelKaart) => {
    const kd = dienstenVoorDubbel(k)
    if (!docDiensten.length || !kd.length || !docDiensten.some((d) => kd.includes(d))) return 0
    return normaliseerDiensten(k.diensten ?? []).length ? 2 : 1
  }
  kandidaten.sort((a, b) => precies(b) - precies(a)
    || kolomRang(kolomVan(b.status)) - kolomRang(kolomVan(a.status))
    || String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))
  return kandidaten[0]?.id ?? null
}

// ── Samenvoegen ──────────────────────────────────────────────────────────────

export type SamenKaart = DubbelKaart & {
  bedrag_excl?: number | null
  omschrijving?: string | null
  verantwoordelijke?: string | null
  bron?: string | null
  lead_id?: string | null
  invoice_id?: string | null
  offerte_via?: string | null
  offerte_op?: string | null
  btw_nummer?: string | null
  datum?: string | null
  voorstel_door?: string | null
  voorstel_briefing?: string | null
  voorstel_deadline?: string | null
  voorstel_klaar_op?: string | null
  voorstel_taak_id?: string | null
}

/** Mogen twee kaarten samen? Null = ja, anders waarom niet. */
export function waaromNietSamen(a: SamenKaart, b: SamenKaart): string | null {
  if (a.id === b.id) return 'Dat is dezelfde kaart.'
  if (a.contract_id && b.contract_id) return 'Beide kaarten hebben een eigen contract: dat zijn twee projecten.'
  if (a.ngs_deal_id && b.ngs_deal_id && a.ngs_deal_id !== b.ngs_deal_id) return 'Beide kaarten hangen aan een andere deal van NextGenSolutions.'
  if (!zelfdeKlant(a, b)) return 'De kaarten horen bij een andere klant.'
  if (bedrijfVoorDubbel(a) !== bedrijfVoorDubbel(b)) return 'De kaarten horen bij een ander bedrijf.'
  return null
}

/**
 * Welke kaart blijft? Die met het contract, dan die met de deal, dan die het verst
 * op het bord staat (Verloren telt als minst ver), dan de oudste.
 */
export function kiesBlijvende<T extends SamenKaart>(a: T, b: T): { blijft: T; weg: T } {
  const rang = (k: SamenKaart) => (kolomVan(k.status) === 'stopgezet' ? -1 : kolomRang(kolomVan(k.status)))
  const score = (k: SamenKaart): [number, number, number] => [k.contract_id ? 1 : 0, k.ngs_deal_id ? 1 : 0, rang(k)]
  const sa = score(a), sb = score(b)
  for (let i = 0; i < 3; i++) if (sa[i] !== sb[i]) return sa[i] > sb[i] ? { blijft: a, weg: b } : { blijft: b, weg: a }
  return String(a.created_at ?? '') <= String(b.created_at ?? '') ? { blijft: a, weg: b } : { blijft: b, weg: a }
}

const leeg = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && !v.trim())

/**
 * Wat de blijvende kaart overneemt: wat bij haar leeg is en bij de andere niet, de
 * diensten samen, de vroegste startdatum. De status van een kaart met contract blijft
 * (die volgt het contract); anders de fase die het verst staat. Een contract met een
 * bekend bedrijf zet het bedrijf van de kaart recht.
 */
export function samenvoegPatch(blijft: SamenKaart, weg: SamenKaart): Record<string, unknown> {
  const p: Record<string, unknown> = {}
  const neem = (veld: keyof SamenKaart) => { if (leeg(blijft[veld]) && !leeg(weg[veld])) p[veld] = weg[veld] }
  if (!blijft.client_id && weg.client_id) { p.client_id = weg.client_id; p.klant_vrij = null }
  for (const v of ['bedrag_excl', 'omschrijving', 'verantwoordelijke', 'bron', 'lead_id', 'invoice_id', 'offerte_via', 'offerte_op', 'btw_nummer'] as const) neem(v)
  if (leeg(blijft.voorstel_door) && !leeg(weg.voorstel_door)) {
    for (const v of ['voorstel_door', 'voorstel_briefing', 'voorstel_deadline', 'voorstel_klaar_op', 'voorstel_taak_id'] as const) p[v] = weg[v] ?? null
  }
  if (!blijft.contract_id && weg.contract_id) p.contract_id = weg.contract_id
  if (!blijft.ngs_deal_id && weg.ngs_deal_id) p.ngs_deal_id = weg.ngs_deal_id
  const diensten = normaliseerDiensten([...(blijft.diensten ?? []), ...(weg.diensten ?? [])])
  if (diensten.length !== normaliseerDiensten(blijft.diensten ?? []).length) p.diensten = diensten
  if (weg.datum && (!blijft.datum || weg.datum < blijft.datum)) p.datum = weg.datum
  const rang = (s: string) => (kolomVan(s) === 'stopgezet' ? -1 : kolomRang(kolomVan(s)))
  if (!blijft.contract_id && !p.contract_id && rang(weg.status) > rang(blijft.status)) p.status = weg.status
  const cb = blijft.contract_bedrijf
  if (cb === 'nextgenmedia' || cb === 'nextgensolutions') {
    if (blijft.merk !== cb) p.merk = cb
    if (blijft.bedrijf && blijft.bedrijf !== cb) p.bedrijf = cb
    // Een kaart van Media met het contract van Media draagt geen dienst van Solutions.
    const nu = normaliseerDiensten((p.diensten as string[] | undefined) ?? blijft.diensten ?? [])
    if (cb === 'nextgenmedia' && nu.some((d) => dienstInfo(d).key === 'ngs')) {
      const zonder = nu.filter((d) => dienstInfo(d).key !== 'ngs')
      p.diensten = zonder.length ? zonder : raadDiensten(blijft.titel).filter((d) => d !== 'ngs')
    }
  }
  return p
}

/** De regel op de blijvende kaart. */
export function samenvoegNotitie(weg: SamenKaart): string {
  const titel = String(weg.titel ?? '').trim() || 'zonder titel'
  const sinds = weg.created_at ? new Date(weg.created_at).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Brussels' }) : null
  return `Samengevoegd met de kaart "${titel}" (${kolomNaam(weg.status)}${sinds ? `, aangemaakt op ${sinds}` : ''}): haar notities, taken, offertes, mails, meetings en bestanden staan nu op deze kaart.`
}
