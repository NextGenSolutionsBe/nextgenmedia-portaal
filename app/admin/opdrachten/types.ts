import type { Opdracht } from '@/lib/opdrachten'
import type { Facturatie, KolomKey, Bron, Bedrijf } from '@/lib/opdrachten-kanban'
import type { OfferteOpKaart } from '@/lib/offertes'
import type { DealLabel } from '@/lib/sales/deal-kaarten'
import type { OpvolgTaak } from '@/lib/opdrachten-opvolgtaak'

/** Een opdracht zoals de API ze voor het bord teruggeeft. */
export type KaartOpdracht = Opdracht & {
  kolom: KolomKey
  diensten: string[]
  bron?: Bron | null
  offerte_via?: string | null
  offerte_op?: string | null
  stop_reden?: string | null
  facturatie?: Facturatie | null
  notities_aantal?: number
  laatste_notitie?: { tekst: string; auteur_naam: string | null; auteur_email: string | null; created_at: string } | null
  /** Voorstel voor inbound/outbound uit de leadbron in de pipeline. */
  bron_voorstel?: Bron | null
  /** Btw-nummer: van de klant, of van de kaart voor een prospect. */
  btw?: string | null
  btw_nummer?: string | null
  /** NextGenMedia, NextGenSolutions of Founders of Flanders. */
  merk?: Bedrijf
  /** Wanneer het project begon (filters op maand, kwartaal en jaar). */
  datum?: string | null
  /** Laatste verstuurde of geaccepteerde offerte via de app. */
  offerte?: OfferteOpKaart | null
  /** De deal van NextGenSolutions die aan de kaart hangt: in welke fase ze in de Pipeline zit. */
  ngs?: DealLabel | null
  /** De eerstvolgende open opvolgtaak (van de kaart of van de deal). */
  opvolgtaak?: OpvolgTaak | null
  /** Voorstel voorbereiden (2 dec 2026): wie het maakt, tegen wanneer, of het klaar is. */
  voorstel?: { door: string; deadline: string | null; klaar_op: string | null } | null
  /** De contactpersoon van de klant (onder de bedrijfsnaam op de kaart, 21 dec 2026). */
  klant_contact?: string | null
  /** Wat er bij de klant nog ontbreekt: 'klant' (nog geen klant), 'btw-nummer', 'adres' … */
  klant_ontbreekt?: string[]
  /** Kaarten waarmee deze kaart dubbel lijkt: zelfde klant, bedrijf en dienst (23 dec 2026). */
  dubbel?: { id: string; titel: string }[]
}

export type Klant = { id: string; naam: string; contact_name?: string | null; email?: string | null; verantwoordelijke?: string | null; btw?: string | null }
export type ContractOptie = { id: string; titel: string; status: string; label: string; client_id: string | null }
export type FactuurOptie = { id: string; description: string | null; status: string; invoice_date: string | null; client_id: string | null; contract_id: string | null; amount_incl: number | null; klant_naam: string | null }

export type Notitie = {
  id: string
  tekst: string
  soort: 'notitie' | 'systeem'
  auteur_user_id: string | null
  auteur_email: string | null
  auteur_naam: string | null
  created_at: string
}

/** Wat het bord meestuurt bij een verplaatsing (naast de status). */
export type VerplaatsExtra = {
  offerte_via?: string | null
  offerte_op?: string | null
  bedrag_excl?: string | null
  contract_id?: string | null
  stop_reden?: string | null
  notitie?: string | null
  btw_nummer?: string | null
  diensten?: string[]
  /** De diensten die op de kaart stonden: wat een collega er intussen bij zette, blijft. */
  diensten_gezien?: string[]
  klant_vrij?: string | null
}

export const FACTUUR_LABEL: Record<string, string> = { te_versturen: 'te versturen', verstuurd: 'verstuurd', gefactureerd: 'verstuurd', betaald: 'betaald', geannuleerd: 'geannuleerd' }

export const datumKort = (s: string | null | undefined) =>
  s ? new Date(s + (s.length === 10 ? 'T00:00:00' : '')).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' }) : ''

/** "vandaag", "gisteren", "3 d", "2 wk", anders de datum. */
export function hoeLangGeleden(iso: string | null | undefined, nu: Date = new Date()): string {
  if (!iso) return ''
  const ms = nu.getTime() - new Date(iso).getTime()
  const d = Math.floor(ms / 86_400_000)
  if (ms < 3_600_000) return `${Math.max(1, Math.floor(ms / 60_000))} min`
  if (d < 1) return `${Math.floor(ms / 3_600_000)} u`
  if (d === 1) return 'gisteren'
  if (d < 14) return `${d} d`
  if (d < 60) return `${Math.floor(d / 7)} wk`
  return datumKort(iso.slice(0, 10))
}
