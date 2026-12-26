// Facturen → Agenda (9 dec 2026). Elke datum waarop in Facturen iets te
// factureren staat, krijgt een taak in de agenda op die dag: "Factuur sturen:
// Klant" of "3 facturen sturen". Puur model (testbaar), de server staat in
// factuur-taken-server.ts.
//
// - Eén taak per dag per persoon (wie de facturen verstuurt, Instellingen →
//   Facturatie), nooit één per factuur: op de 1ste van de maand staan er vaak
//   twintig, dat wordt één taak met de lijst erin.
// - De taak staat op de factuurdatum (deadline 17:00). Verzet je de datum in
//   Facturen, dan schuift de factuur mee naar de taak van de nieuwe dag.
// - Alles van die dag gefactureerd = de taak vinkt zichzelf af. Komt er een
//   factuur bij of gaat er een terug open, dan gaat de taak weer open.
// - Nooit een taak verwijderd: staat er op een dag niets meer (alles verzet),
//   dan wordt ze afgevinkt met een regel waarom.

import { OPEN_STATUSSEN, datumLang, euro2, momentSleutel, plusDagen, ymVan, type Moment, type PlannerStatus } from './planner-model'

export type TaakMoment = Pick<Moment, 'id' | 'datum' | 'klant' | 'omschrijving' | 'project' | 'type' | 'bedrag_excl' | 'status' | 'verantwoordelijke'> & Partial<Pick<Moment, 'recurring_id' | 'reeksMaand'>>

/** Hoe ver terug en vooruit de app taken maakt (dagen). Verder vooruit volgt vanzelf. */
export const TERUG_DAGEN = 30
export const VOORUIT_DAGEN = 62
/** Oudere open taken nakijken tot zo ver terug. */
export const NAKIJKEN_TERUG = 120

export const BRON_PREFIX = 'facturen:'
export const taakRef = (datum: string, persoonId: string | null) => `${BRON_PREFIX}${datum}:${persoonId ?? 'niemand'}`
export function leesRef(ref: string): { datum: string; persoonId: string | null } | null {
  const m = /^facturen:(\d{4}-\d{2}-\d{2}):(.+)$/.exec(ref)
  if (!m) return null
  return { datum: m[1], persoonId: m[2] === 'niemand' ? null : m[2] }
}

/** Een maand van een reeks die een eigen factuur krijgt (kilometers, eigen artikelen) blijft dezelfde factuur. */
export const vasteId = (m: TaakMoment): string => (m.recurring_id && m.reeksMaand ? momentSleutel('recurring', m.recurring_id, m.reeksMaand) : m.id)
const kent = (stond: ReadonlySet<string> | undefined, m: TaakMoment) => !!stond && (stond.has(vasteId(m)) || stond.has(m.id))

/** Nog te factureren (telt als werk voor die dag). */
export const isOpen = (s: PlannerStatus) => OPEN_STATUSSEN.includes(s)
/** Al gefactureerd. */
export const isVerstuurd = (s: PlannerStatus) => s === 'verstuurd' || s === 'betaald'

export function venster(vandaag: string, oudsteOpen?: string | null): { van: string; tot: string } {
  const basis = plusDagen(vandaag, -TERUG_DAGEN)
  const grens = plusDagen(vandaag, -NAKIJKEN_TERUG)
  const van = oudsteOpen && oudsteOpen < basis ? (oudsteOpen < grens ? grens : oudsteOpen) : basis
  return { van, tot: plusDagen(vandaag, VOORUIT_DAGEN) }
}

export type Groep = { ref: string; datum: string; persoonId: string | null; open: TaakMoment[]; verstuurd: TaakMoment[] }

/** Per dag en per persoon. Wacht op een contract of oplevering, of geannuleerd: telt niet. */
export function groepeer(momenten: TaakMoment[], persoonVan: (naam: string | null) => string | null): Map<string, Groep> {
  const uit = new Map<string, Groep>()
  for (const m of momenten) {
    const open = isOpen(m.status)
    if (!open && !isVerstuurd(m.status)) continue
    const persoonId = persoonVan(m.verantwoordelijke)
    const ref = taakRef(m.datum, persoonId)
    let g = uit.get(ref)
    if (!g) { g = { ref, datum: m.datum, persoonId, open: [], verstuurd: [] }; uit.set(ref, g) }
    ;(open ? g.open : g.verstuurd).push(m)
  }
  for (const g of uit.values()) {
    const volgorde = (a: TaakMoment, b: TaakMoment) => a.klant.localeCompare(b.klant, 'nl') || a.id.localeCompare(b.id)
    g.open.sort(volgorde)
    g.verstuurd.sort(volgorde)
  }
  return uit
}

const klantenLijst = (namen: string[]): string => {
  const u = [...new Set(namen)]
  if (u.length <= 1) return u[0] ?? ''
  return `${u.slice(0, -1).join(', ')} en ${u[u.length - 1]}`
}

export function taakTitel(g: Pick<Groep, 'open'>): string {
  const n = g.open.length
  if (n === 1) return `Factuur sturen: ${g.open[0].klant}`
  const klanten = [...new Set(g.open.map((m) => m.klant))]
  if (klanten.length <= 3) return `${n} facturen sturen: ${klantenLijst(klanten)}`
  return `${n} facturen sturen`
}

const regel = (m: TaakMoment): string => {
  const wat = (m.omschrijving || m.project || m.type || '').replace(/\s+/g, ' ').trim()
  return `- ${m.klant}${wat ? ` · ${wat.slice(0, 140)}` : ''} · ${euro2(m.bedrag_excl)} excl. btw`
}

/** De vaste laatste regel: alles daaronder typte iemand zelf (metEigenTekst). */
export const SLOT = 'Deze taak volgt Facturen: verzet je de datum daar, dan schuift de factuur mee. Is alles van deze dag gefactureerd, dan vinkt ze zichzelf af.'

export function taakBeschrijving(g: Pick<Groep, 'datum' | 'open' | 'verstuurd'>): string {
  const regels: string[] = []
  regels.push(`Te factureren op ${datumLang(g.datum)}:`)
  regels.push(...g.open.map(regel))
  if (g.verstuurd.length) regels.push('', `Al gefactureerd: ${klantenLijst(g.verstuurd.map((m) => m.klant))}.`)
  regels.push('', `[Openen in Facturen](/admin/invoices?maand=${ymVan(g.datum)})`)
  regels.push('', SLOT)
  return regels.join('\n')
}

/** Verandert er iets aan wat de taak toont? */
export const afdrukVan = (g: Pick<Groep, 'open' | 'verstuurd'>): string =>
  [...g.open.map((m) => `o:${m.id}:${m.bedrag_excl}:${m.klant}:${m.omschrijving ?? ''}`), ...g.verstuurd.map((m) => `v:${m.id}`)].sort().join('|')

/** `tekst` = wat de app het laatst in de beschrijving zette. */
export type Bestaand = { id: string; status: string; afgerond_door: string | null; velden: { facturen?: { open?: string[]; afdruk?: string; tekst?: string } } | null }

export type Actie =
  | { soort: 'maak' }
  | { soort: 'werk_bij'; sluit?: boolean; heropen?: boolean; reden?: string }
  | { soort: 'sluit_leeg' }
  | { soort: 'niets' }

const DOOR_APP = 'De app'

/**
 * Wat er met de taak van een groep moet gebeuren.
 * - Geen taak en iets open: maken.
 * - Alles gefactureerd: afvinken (door de app).
 * - Iets open en de taak is af: terug open als de app ze afvinkte, of als er
 *   een factuur bijkwam die er niet stond toen iemand ze afvinkte.
 * - Haalde iemand de taak weg (`weggehaald`: de facturen die erin stonden), dan
 *   komt ze pas terug als er een factuur bijkomt.
 */
export function beslis(g: Groep | null, b: Bestaand | null, weggehaald?: ReadonlySet<string>): Actie {
  const open = g?.open ?? []
  if (!b) return open.some((m) => !kent(weggehaald, m)) ? { soort: 'maak' } : { soort: 'niets' }
  const klaar = b.status === 'klaar'
  if (!g || (!open.length && !g.verstuurd.length)) return klaar ? { soort: 'niets' } : { soort: 'sluit_leeg' }
  const zelfde = b.velden?.facturen?.afdruk === afdrukVan(g)
  if (!open.length) return klaar ? (zelfde ? { soort: 'niets' } : { soort: 'werk_bij' }) : { soort: 'werk_bij', sluit: true }
  if (klaar) {
    const doorApp = (b.afgerond_door ?? '') === DOOR_APP
    const eerder = new Set(b.velden?.facturen?.open ?? [])
    const nieuw = open.filter((m) => !kent(eerder, m))
    if (doorApp) return { soort: 'werk_bij', heropen: true, reden: 'Er staat weer een factuur open op deze dag.' }
    if (nieuw.length) return { soort: 'werk_bij', heropen: true, reden: `Er kwam een factuur bij: ${klantenLijst(nieuw.map((m) => m.klant))}.` }
    // Iemand vinkte ze zelf af en er kwam niets bij: zo laten.
    return zelfde ? { soort: 'niets' } : { soort: 'werk_bij' }
  }
  return zelfde ? { soort: 'niets' } : { soort: 'werk_bij' }
}
