/**
 * Ritme van de zaak (verbeterplan fase 7, punten 90–97): scorecard,
 * weekoverleg, kwartaaldoelen, beslissingen met stemming, beloftes,
 * 1-op-1's en werkvoorraad. Pure regels, getest in tests/ritme-fase7.test.ts.
 * Niets wordt vanzelf ingepland: de app biedt enkel de plek.
 */

import { leesGetal } from '@/lib/getal'

// ── 90. Scorecard ───────────────────────────────────────────────────────────

export type CijferKey =
  | 'belletjes_solutions' | 'afspraken_solutions' | 'voorstellen_solutions' | 'audits_verkocht' | 'workflows_opgeleverd' | 'care_per_maand'
  | 'belletjes_media' | 'afspraken_media' | 'afspraken_gezet_door'
  | 'nieuwe_media_klanten' | 'terugkerend_media' | 'content_op_schema' | 'tijd_tot_goedkeuring'
  | 'gefactureerd' | 'nieuwe_projecten' | 'offertes_verstuurd' | 'offertes_aanvaard' | 'contracten_getekend'
  | 'solutions_gewonnen' | 'klantmeetings' | 'abm_gesprekken' | 'opleveringen_gedeeld' | 'aanvragen'

/**
 * `eenheid`: hoe het getal getoond wordt. `lagerBeter`: groen onder het doel
 * (bv. dagen tot goedkeuring). `stand`: een stand op het einde van de week, geen som.
 */
export const CIJFERS: { key: CijferKey; label: string; euro?: boolean; eenheid?: '%' | 'dagen'; lagerBeter?: boolean; stand?: boolean; uitleg: string }[] = [
  // Nieuwe werking fase 8 (28 nov 2026), per eigenaar.
  { key: 'belletjes_solutions', label: 'Belletjes Solutions', uitleg: 'Belnotities met een uitkomst bij ABM-bedrijven "Voor: NextGenSolutions". Het doel geldt vanaf de startweek in Instellingen → Werking → Doelen.' },
  { key: 'afspraken_solutions', label: 'Afspraken Solutions', uitleg: 'Deals die in Afspraak kwamen in de Pipeline van Solutions.' },
  // Werking versie 3, fase 5: wie de afspraken voor Solutions zet, als aparte lijn (zo kiezen jullie later bij wie ze tellen).
  { key: 'afspraken_gezet_door', label: 'Afspraken Solutions gezet door de verantwoordelijke Media', uitleg: 'Deals van Solutions die in Afspraak kwamen en waar "Afspraak gezet door" de verantwoordelijke van Media is. Ze tellen ook in Afspraken Solutions.' },
  { key: 'voorstellen_solutions', label: 'Voorstellen', uitleg: 'Deals die naar Voorstel gingen.' },
  { key: 'audits_verkocht', label: 'Audits verkocht', uitleg: 'Deals die naar Audit gingen.' },
  { key: 'workflows_opgeleverd', label: 'Workflows opgeleverd', uitleg: 'Workflows die naar Oplevering gingen.' },
  { key: 'care_per_maand', label: 'Care per maand', euro: true, stand: true, uitleg: 'Maandbedrag van de lopende Care-contracten op het einde van de week.' },
  { key: 'belletjes_media', label: 'Belletjes Media', uitleg: 'Belnotities met een uitkomst bij ABM-bedrijven "Voor: NextGenMedia". Het doel geldt vanaf de startweek in Instellingen → Werking → Doelen.' },
  { key: 'afspraken_media', label: 'Afspraken Media', uitleg: 'Verkoopafspraken in Calendar voor NextGenMedia, op de dag dat ze gezet werden (niet geannuleerd).' },
  { key: 'nieuwe_media_klanten', label: 'Nieuwe Media-klanten', uitleg: 'Klanten die hun eerste contract van NextGenMedia tekenden.' },
  { key: 'terugkerend_media', label: 'Terugkerende omzet Media', euro: true, stand: true, uitleg: 'Maandbedrag van de lopende maandreeksen van NextGenMedia op het einde van de week.' },
  { key: 'content_op_schema', label: 'Content op schema', eenheid: '%', stand: true, uitleg: 'Voor de maand na de week: wat gepland stond tegenover wat afgesproken is (pakket van de klant, anders de standaard-deliverables).' },
  { key: 'tijd_tot_goedkeuring', label: 'Tijd tot goedkeuring', eenheid: 'dagen', lagerBeter: true, uitleg: 'Gemiddeld aantal dagen tussen ter goedkeuring en het akkoord van de klant (zonder stil akkoord).' },
  { key: 'gefactureerd', label: 'Gefactureerd', euro: true, uitleg: 'Uitgereikte facturen op factuurdatum, excl. btw.' },
  { key: 'nieuwe_projecten', label: 'Nieuwe projecten', uitleg: 'Nieuwe kaarten op Projecten.' },
  { key: 'offertes_verstuurd', label: 'Offertes verstuurd', uitleg: 'Offertes die naar de klant vertrokken.' },
  { key: 'offertes_aanvaard', label: 'Offertes aanvaard', uitleg: 'Offertes die de klant aanvaardde.' },
  { key: 'contracten_getekend', label: 'Contracten getekend', uitleg: 'Klantovereenkomsten getekend door de klant.' },
  { key: 'solutions_gewonnen', label: 'Solutions gewonnen', uitleg: 'Deals naar Closed Won bij NextGenSolutions.' },
  { key: 'klantmeetings', label: 'Klantmeetings', uitleg: 'Meetings in de Meeting Inplanner (niet geannuleerd).' },
  { key: 'abm_gesprekken', label: 'ABM-gesprekken', uitleg: 'Belnotities met een uitkomst bij account-based marketing.' },
  { key: 'opleveringen_gedeeld', label: 'Opleveringen gedeeld', uitleg: 'Versies die met de klant gedeeld werden.' },
  { key: 'aanvragen', label: 'Aanvragen van klanten', uitleg: 'Nieuwe aanvragen in de klantapp.' },
]

export type CijferInstelling = { eigenaar: string | null; doel: number | null; aan: boolean }
export type ScorecardInstellingen = Record<CijferKey, CijferInstelling>

/**
 * Cijfers waarvan de eigenaar de verantwoordelijke van een domein is (Instellingen
 * → Werking), nooit een vaste naam (werking versie 3, fase 5). Die eigenaar
 * verandert mee met het domein; in Eigenaars en doelen pas je enkel het doel aan.
 */
export const EIGENAAR_DOMEIN: Partial<Record<CijferKey, 'media' | 'solutions'>> = { belletjes_media: 'media', afspraken_media: 'media', afspraken_gezet_door: 'media' }

/** Beginwaarden uit de opdracht van 28 nov 2026; wat in Eigenaars en doelen bewaard is, gaat voor. */
export const STANDAARD_SCORECARD: Partial<Record<CijferKey, { eigenaar?: string; doel?: number }>> = {
  // Werking versie 3, fase 5: 150 belletjes en 10 afspraken per week (voorstel) voor Media.
  belletjes_media: { doel: 150 }, afspraken_media: { doel: 10 },
  belletjes_solutions: { eigenaar: 'Marco', doel: 150 }, afspraken_solutions: { eigenaar: 'Marco', doel: 10 }, voorstellen_solutions: { eigenaar: 'Marco', doel: 10 },
  audits_verkocht: { eigenaar: 'Marco' }, workflows_opgeleverd: { eigenaar: 'Marco' }, care_per_maand: { eigenaar: 'Marco' },
  gefactureerd: { eigenaar: 'Bram' }, nieuwe_media_klanten: { eigenaar: 'Bram' }, terugkerend_media: { eigenaar: 'Bram' }, contracten_getekend: { eigenaar: 'Bram' },
  content_op_schema: { eigenaar: 'Chiara' }, tijd_tot_goedkeuring: { eigenaar: 'Chiara' },
}

export function leesScorecard(v: unknown): ScorecardInstellingen {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, Record<string, unknown> | undefined>
  return Object.fromEntries(CIJFERS.map((c) => {
    const std = STANDAARD_SCORECARD[c.key]
    const x = r[c.key] ?? (std ? { eigenaar: std.eigenaar, doel: std.doel } : {})
    const doel = leesGetal(x.doel) ?? 0
    const eigenaar = typeof x.eigenaar === 'string' && x.eigenaar.trim() ? x.eigenaar.trim().slice(0, 40) : null
    return [c.key, { eigenaar, doel: doel > 0 ? doel : null, aan: x.aan !== false }]
  })) as ScorecardInstellingen
}

export type Week = { van: string; tot: string; label: string }

const dag = (iso: string, plus: number) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + plus); return d.toISOString().slice(0, 10) }
export const maandagVan = (iso: string) => { const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`); return dag(iso.slice(0, 10), -((d.getUTCDay() + 6) % 7)) }

/** ISO-weeknummer (maandag start). */
export function weekNummer(iso: string): number {
  const d = new Date(`${maandagVan(iso)}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 3)
  const jan4 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4))
  return 1 + Math.round(((d.getTime() - jan4.getTime()) / 86_400_000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7)
}

/** De laatste n weken, de huidige als laatste. */
export function weken(vandaag: string, n = 13): Week[] {
  const nu = maandagVan(vandaag)
  return Array.from({ length: n }, (_, i) => {
    const van = dag(nu, -7 * (n - 1 - i))
    return { van, tot: dag(van, 6), label: `w${weekNummer(van)}` }
  })
}

/** Per week optellen: elke rij is een datum (en eventueel een bedrag). Buiten de weken telt niet. */
export function perWeek(rijen: { datum: string | null; waarde?: number }[], w: Week[]): number[] {
  const uit = w.map(() => 0)
  for (const r of rijen) {
    if (!r.datum) continue
    const d = r.datum.slice(0, 10)
    const i = w.findIndex((x) => d >= x.van && d <= x.tot)
    if (i >= 0) uit[i] += r.waarde ?? 1
  }
  return uit.map((x) => Math.round(x * 100) / 100)
}

/**
 * Groen als het doel gehaald is, rood als niet, niets zonder doel. De lopende
 * week telt nog niet als rood. Bij `lagerBeter` is onder het doel goed; een
 * week zonder waarde (null) krijgt geen kleur.
 */
export function kleurVan(waarde: number | null, doel: number | null, lopend = false, lagerBeter = false): 'groen' | 'rood' | null {
  if (!doel || waarde === null) return null
  if (lagerBeter ? waarde <= doel : waarde >= doel) return 'groen'
  return lopend ? null : 'rood'
}

// ── 91. Weekoverleg ─────────────────────────────────────────────────────────

/**
 * Vaste agenda van het weekoverleg (versie 3): eerst beloftes (wat open staat
 * eerst), dan de KPI's, dan de beslissingen. De andere punten mogen blijven,
 * maar staan dichtgeklapt onderaan (`optioneel`).
 */
export const OVERLEG_AGENDA = [
  { key: 'beloftes', label: 'Beloftes van vorige week', min: 10, optioneel: false },
  { key: 'scorecard', label: "KPI's", min: 10, optioneel: false },
  { key: 'beslissingen', label: 'Beslissingen', min: 10, optioneel: false },
  { key: 'goed_nieuws', label: 'Goed nieuws', min: 5, optioneel: true },
  { key: 'doelen', label: 'Kwartaaldoelen: op schema of niet', min: 5, optioneel: true },
  { key: 'klanten_team', label: 'Klanten en team', min: 5, optioneel: true },
  { key: 'problemen', label: 'Problemen oplossen', min: 10, optioneel: true },
  { key: 'afsluiten', label: 'Andere afspraken', min: 5, optioneel: true },
] as const
export type AgendaKey = (typeof OVERLEG_AGENDA)[number]['key']

export type Actiepunt = { id: string; tekst: string; wie: string; aan_wie: string | null; tegen: string | null; taak_id?: string | null; klaar?: boolean }

const isDatum = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

export function controleerActie(b: Record<string, unknown>): { ok: true; actie: Omit<Actiepunt, 'id'> } | { ok: false; fout: string } {
  const tekst = String(b.tekst ?? '').trim().slice(0, 300)
  if (tekst.length < 3) return { ok: false, fout: 'Wat moet er gebeuren?' }
  const wie = String(b.wie ?? '').trim().slice(0, 60)
  if (!wie) return { ok: false, fout: 'Wie doet het?' }
  const aan = String(b.aan_wie ?? '').trim().slice(0, 60) || null
  return { ok: true, actie: { tekst, wie, aan_wie: aan, tegen: isDatum(b.tegen) ? b.tegen : null, klaar: b.klaar === true } }
}

export function leesActies(v: unknown): Actiepunt[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((x) => {
    const o = (x ?? {}) as Record<string, unknown>
    const c = controleerActie(o)
    return c.ok && typeof o.id === 'string' ? [{ id: o.id, ...c.actie, taak_id: typeof o.taak_id === 'string' ? o.taak_id : null }] : []
  }).slice(0, 100)
}

export function leesNotities(v: unknown): Partial<Record<AgendaKey, string>> {
  const r = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  return Object.fromEntries(OVERLEG_AGENDA.flatMap((a) => (typeof r[a.key] === 'string' && (r[a.key] as string).trim() ? [[a.key, (r[a.key] as string).slice(0, 10000)]] : [])))
}

type Notities = Partial<Record<AgendaKey, string>>

/** Notities die wijzigden over de bewaarde heen, per punt: wat er niet bij zit blijft staan, leeg = weg. */
export const notitiesSamen = (bewaard: Notities, wijziging: unknown): Notities =>
  leesNotities({ ...bewaard, ...(wijziging && typeof wijziging === 'object' ? wijziging : {}) })

/** Welke punten verschillen van wat er bewaard staat? Enkel die gaan naar de server, zodat een ouder scherm niets van een collega terugzet. */
export const notitiesVerschil = (lokaal: Notities, bewaard: Notities): Notities =>
  Object.fromEntries(OVERLEG_AGENDA.flatMap((a) => {
    const nu = lokaal[a.key]?.trim() ? lokaal[a.key]! : ''
    return nu === (bewaard[a.key] ?? '') ? [] : [[a.key, nu]]
  }))

/** De tekstvakken na een antwoord van de server: wat getypt en nog niet bewaard is blijft staan, enkel een andere week vervangt ze. */
export const notitiesNaLaden = (lokaal: Notities, was: { week: string; notities: Notities }, nu: { week: string; notities: Notities }): Notities =>
  was.week === nu.week ? { ...nu.notities, ...notitiesVerschil(lokaal, was.notities) } : nu.notities

// ── 92. Kwartaaldoelen ──────────────────────────────────────────────────────

export const DOEL_STATUS = [
  { key: 'op_schema', label: 'Op schema' },
  { key: 'achter', label: 'Loopt achter' },
  { key: 'af', label: 'Gehaald' },
  { key: 'niet_gehaald', label: 'Niet gehaald' },
] as const
export type DoelStatus = (typeof DOEL_STATUS)[number]['key']

export const kwartaalVan = (iso: string) => `${iso.slice(0, 4)}-Q${Math.ceil(Number(iso.slice(5, 7)) / 3)}`
export function volgendKwartaal(k: string): string {
  const m = /^(\d{4})-Q([1-4])$/.exec(k)
  if (!m) return k
  const j = Number(m[1]), q = Number(m[2])
  return q === 4 ? `${j + 1}-Q1` : `${j}-Q${q + 1}`
}

export function controleerDoel(b: Record<string, unknown>): { ok: true; doel: { kwartaal: string; titel: string; bedrijf: string | null; eigenaar: string; status: DoelStatus; notitie: string | null } } | { ok: false; fout: string } {
  const kwartaal = String(b.kwartaal ?? '')
  if (!/^\d{4}-Q[1-4]$/.test(kwartaal)) return { ok: false, fout: 'Kies een kwartaal.' }
  const titel = String(b.titel ?? '').trim().slice(0, 200)
  if (titel.length < 3) return { ok: false, fout: 'Wat is het doel?' }
  const eigenaar = String(b.eigenaar ?? '').trim().slice(0, 60)
  if (!eigenaar) return { ok: false, fout: 'Wie is eigenaar?' }
  const bedrijf = b.bedrijf === 'nextgenmedia' || b.bedrijf === 'nextgensolutions' ? b.bedrijf : null
  const status = DOEL_STATUS.find((s) => s.key === b.status)?.key ?? 'op_schema'
  const notitie = String(b.notitie ?? '').trim().slice(0, 2000) || null
  return { ok: true, doel: { kwartaal, titel, bedrijf, eigenaar, status, notitie } }
}

// ── 93. Beslissingen (versie 3, 28 nov 2026) ────────────────────────────────

/**
 * De drie vennoten zijn elk voor een derde eigenaar van beide takken. Een
 * kleine beslissing neemt de verantwoordelijke van het domein, met een korte
 * uitleg; de andere twee zien ze en kunnen reageren. Een grote beslissing
 * nemen de drie samen, en enkel unaniem: drie keer voor is aangenomen, één
 * keer tegen is niet aangenomen. Groot = boven de drempel (instelling), over
 * meerdere domeinen, of door een vennoot als groot aangeduid.
 */
export type Stem = 'voor' | 'tegen' | 'onthouding'
/** Nieuwe stemmen: enkel voor of tegen (bij unanimiteit telt een onthouding niet). Oude onthoudingen blijven leesbaar. */
export const isStem = (v: unknown): v is 'voor' | 'tegen' => v === 'voor' || v === 'tegen'
export type BeslisUitslag = 'aangenomen' | 'niet_aangenomen' | 'open'

/** Unaniem: aangenomen zodra alle vennoten voor stemden, niet aangenomen bij één keer tegen; anders open. */
export function uitslag(stemmen: { stem: Stem }[], vennoten = 3): BeslisUitslag {
  if (stemmen.some((s) => s.stem === 'tegen')) return 'niet_aangenomen'
  const voor = stemmen.filter((s) => s.stem === 'voor').length
  return voor >= vennoten ? 'aangenomen' : 'open'
}

export type BeslisGrootte = 'klein' | 'groot'
/** Groot: over meerdere domeinen (of geen), boven de drempel, of door een vennoot als groot aangeduid. */
export function grootteVan(b: { domein: string | null | undefined; bedrag?: number | null; groot?: boolean }, drempel: number): BeslisGrootte {
  if (b.groot) return 'groot'
  if (!b.domein || b.domein === 'meerdere') return 'groot'
  if (typeof b.bedrag === 'number' && Number.isFinite(b.bedrag) && b.bedrag > drempel) return 'groot'
  return 'klein'
}

/** Het bedrag bij een beslissing zoals getypt ("5.000", "5.000,50"): leeg = geen bedrag, `fout` = niet te lezen of negatief. */
export function leesBeslisBedrag(v: unknown): number | null | 'fout' {
  if (!String(v ?? '').trim()) return null
  const n = leesGetal(v)
  return n === null || n < 0 ? 'fout' : Math.round(n * 100) / 100
}
export const BEDRAG_FOUT = 'Dat bedrag begrijpen we niet. Typ bv. 5000 of 5.000,50.'

/**
 * Hoe er beslist wordt: `verantwoordelijke` = een kleine beslissing in één
 * domein (die persoon beslist), `samen` = groot, unaniem met drie.
 */
export type BeslisWijze = 'verantwoordelijke' | 'samen'
export function beslisWijze(grootte: BeslisGrootte, verantwoordelijke: string | null): BeslisWijze {
  return grootte === 'klein' && verantwoordelijke ? 'verantwoordelijke' : 'samen'
}
/** Legt de verantwoordelijke een kleine beslissing zelf vast, dan is ze meteen beslist. */
export function startStatus(wijze: BeslisWijze, ikBenVerantwoordelijke: boolean): 'open' | 'aangenomen' {
  return wijze === 'verantwoordelijke' && ikBenVerantwoordelijke ? 'aangenomen' : 'open'
}
/** Leesbaar label van een status (oude stemmingen met "verworpen" heten nu ook niet aangenomen). */
export function statusLabel(status: string | null | undefined): string {
  if (status === 'aangenomen') return 'Aangenomen'
  if (status === 'verworpen' || status === 'niet_aangenomen') return 'Niet aangenomen'
  return 'Open'
}

// ── 94. Beloftes ────────────────────────────────────────────────────────────

export type Belofte = {
  id: string; wat: string; wie: string | null; aan_wie: string; tegen: string | null; klaar: boolean
  /** Waar ze staat (versie 3, fase 4: om de deadline te verschuiven): een teamtaak, of een actiepunt van het weekoverleg van die week. */
  bron?: 'taak' | 'overleg'; week?: string
}

/** Per persoon de open beloftes, wat te laat is eerst. */
export function beloftesPerPersoon(l: Belofte[], vandaag: string): { wie: string; open: number; teLaat: number; lijst: (Belofte & { teLaat: boolean })[] }[] {
  const m = new Map<string, (Belofte & { teLaat: boolean })[]>()
  for (const b of l) {
    if (b.klaar) continue
    const k = b.wie ?? 'Niemand'
    const x = m.get(k) ?? []
    x.push({ ...b, teLaat: !!b.tegen && b.tegen < vandaag })
    m.set(k, x)
  }
  return [...m.entries()].map(([wie, lijst]) => {
    lijst.sort((a, b) => Number(b.teLaat) - Number(a.teLaat) || String(a.tegen ?? '9').localeCompare(String(b.tegen ?? '9')))
    return { wie, open: lijst.length, teLaat: lijst.filter((x) => x.teLaat).length, lijst }
  }).sort((a, b) => b.teLaat - a.teLaat || b.open - a.open || a.wie.localeCompare(b.wie))
}

// ── 95. 1-op-1's ────────────────────────────────────────────────────────────

/** Een 1-op-1 zien: de zaakvoerders, de medewerker zelf en wie het gesprek voerde. */
export function magEenOpEenZien(ik: { isAdmin: boolean; userId: string }, r: { medewerker_user_id: string | null; met_user_id: string | null }): boolean {
  return ik.isAdmin || (!!ik.userId && (r.medewerker_user_id === ik.userId || r.met_user_id === ik.userId))
}

// ── 97. Werkvoorraad ────────────────────────────────────────────────────────

/**
 * Hoeveel weken werk er ligt: wat getekend en nog te factureren is, gedeeld
 * door wat we gemiddeld per week factureerden (de laatste 13 weken).
 */
export function werkvoorraad(teFactureren: number, gefactureerd13Weken: number): { weken: number | null; band: 'kort' | 'goed' | 'lang' | null } {
  const perWeek = gefactureerd13Weken / 13
  if (perWeek <= 0) return { weken: null, band: null }
  const w = Math.round((teFactureren / perWeek) * 10) / 10
  return { weken: w, band: w < 2 ? 'kort' : w <= 4 ? 'goed' : 'lang' }
}
export const BAND_TEKST = { kort: 'minder dan 2 weken', goed: '2 tot 4 weken', lang: 'meer dan 4 weken' } as const
