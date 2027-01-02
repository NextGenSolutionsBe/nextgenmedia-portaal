import { bedrijfVanKaart, kaartPastBijContract } from './opdrachten-kanban'

/**
 * Een projectkaart verwijderen (27 nov 2026). Pure regels, getest in
 * tests/opdrachten-verwijderen.test.ts; de server staat in opdrachten-verwijderen-server.ts.
 *
 * Wat aan de kaart hangt (mails, meetings, opleveringen, het voorstel uit de mail …) wordt
 * nooit mee verwijderd: het wordt losgekoppeld, of verhuist mee met het contract of de
 * offerte naar een andere kaart van dezelfde klant (dan is het hetzelfde project).
 * Een contract en een lopende offerte hebben altijd een kaart (het vangnet maakt er anders
 * meteen een nieuwe). Die verhuizen dus naar een andere kaart van de klant; is er geen,
 * dan verwijderen we niet en zeggen we waarom.
 * Een andere kaart = van hetzelfde bedrijf: een contract van Media komt nooit op een kaart van Solutions.
 * Zonder duidelijk bedrijf op het contract telt dat van de kaart. Hangt een contract op een kaart van het
 * verkeerde bedrijf, dan gaat enkel het contract naar zijn eigen bedrijf; offertes, mails en taken blijven bij dat van de kaart.
 */

export type KaartKort = { id: string; titel: string; client_id: string | null; contract_id: string | null; created_at?: string | null; merk?: string | null; bedrijf?: string | null; diensten?: string[] | null }
export type ContractKort = { bedrijf?: string | null; ngs_deal_id?: string | null }
export type OfferteKort = { id: string; titel: string | null; status: string | null }

/** Lopende offertes: die krijgen anders vanzelf een nieuwe kaart (zorgVoorOfferteKaarten). */
export const LOPENDE_OFFERTE = new Set(['concept', 'verstuurd', 'geaccepteerd'])

export type VerwijderPlan =
  | { ok: false; reden: string }
  | {
      ok: true
      /** De kaart die het contract overneemt (enkel als de kaart een contract had). */
      contractNaar: string | null
      /** De kaart (van hetzelfde bedrijf) die offertes en de mail-opvolging overneemt; null = loskoppelen. */
      restNaar: string | null
    }

/**
 * Wat er gebeurt met wat aan de kaart hangt. `andere` = de andere kaarten van dezelfde
 * klant, recentste eerst; `contract` = het bedrijf van het contract op de kaart.
 */
export function verwijderPlan(kaart: KaartKort, andere: KaartKort[], offertes: OfferteKort[], contract: ContractKort | null = null): VerwijderPlan {
  const zelfdeKlant = kaart.client_id ? andere.filter((a) => a.id !== kaart.id && a.client_id === kaart.client_id) : []
  // Founders of Flanders telt bij Media.
  const isSolutions = (k: KaartKort) => bedrijfVanKaart(k) === 'nextgensolutions'
  const zelfdeBedrijf = (a: KaartKort) => isSolutions(a) === isSolutions(kaart)
  let contractNaar: string | null = null
  let metContract: string | null = null
  if (kaart.contract_id) {
    const gekend = !!contract?.ngs_deal_id || contract?.bedrijf === 'nextgenmedia' || contract?.bedrijf === 'nextgensolutions'
    const vrij = zelfdeKlant.find((a) => !a.contract_id && (gekend ? kaartPastBijContract(a, contract!) : zelfdeBedrijf(a)))
    if (!vrij) {
      return { ok: false, reden: 'Aan deze kaart hangt een contract, en elk contract heeft een kaart: ze zou meteen terugkomen. Zet de kaart op Verloren of verwijder eerst het contract.' }
    }
    contractNaar = vrij.id
    metContract = zelfdeBedrijf(vrij) ? vrij.id : null
  }
  const lopend = offertes.filter((o) => LOPENDE_OFFERTE.has(String(o.status ?? '')))
  // Enkel meeverhuizen als het contract of een lopende offerte verhuist (= zelfde project).
  const restNaar = metContract ?? (contractNaar || lopend.length ? zelfdeKlant.find(zelfdeBedrijf)?.id ?? null : null)
  if (lopend.length && !restNaar) {
    const naam = lopend[0].titel ? ` "${lopend[0].titel}"` : ''
    return { ok: false, reden: `Aan deze kaart hangt de offerte${naam}, en elke lopende offerte heeft een kaart: ze zou meteen terugkomen. Zet de kaart op Verloren of verwijder eerst de offerte.` }
  }
  return { ok: true, contractNaar, restNaar }
}

/**
 * Tabellen die de databank samen met de kaart zou wissen (de opvolgtaken en de bestanden en links van
 * het voorstel). Verhuist het contract of de offerte, dan verhuizen ze eerst mee. Een koppeling leegmaken
 * kan hier niet, dus ze horen niet bij VERWIJZINGEN. De doorverwijzing (hoogstens één per kaart) en
 * "Opgevolgd" in de mail-opvolging doet de server apart.
 */
export const VERHUIST_MEE = ['opdracht_taken', 'werk_bijlagen'] as const

/**
 * Tabellen die naar een kaart verwijzen zonder "bij verwijderen". `volgt`: verhuist mee
 * naar `restNaar` (offertes en de mail-opvolging van het project); de rest wordt losgekoppeld
 * (de meeting, oplevering of het ABM-bedrijf blijft bij de klant).
 */
export const VERWIJZINGEN: { tabel: string; kolom: string; volgt: boolean }[] = [
  { tabel: 'offertes', kolom: 'opdracht_id', volgt: true },
  { tabel: 'mail_berichten', kolom: 'opdracht_id', volgt: true },
  { tabel: 'opvolg_meetings', kolom: 'opdracht_id', volgt: true },
  { tabel: 'mail_taken', kolom: 'opdracht_id', volgt: true },
  { tabel: 'mail_projecten', kolom: 'opdracht_id', volgt: true },
  { tabel: 'mail_projecten', kolom: 'lopende_opdracht_id', volgt: true },
  { tabel: 'klant_meetings', kolom: 'project_id', volgt: false },
  { tabel: 'opleveringen', kolom: 'opdracht_id', volgt: false },
  { tabel: 'abm_bedrijven', kolom: 'opdracht_id', volgt: false },
  { tabel: 'sales_lead_opdrachten', kolom: 'bron_opdracht_id', volgt: false },
]
