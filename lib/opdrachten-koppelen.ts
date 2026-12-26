import { rijVanVast } from './bedrijven/afscherming'
import { bedrijfVoor } from './mail-opvolging/projecten'

/**
 * Wat iemand die aan één bedrijf vastzit in de Pipeline te zien krijgt en mag koppelen
 * (contract, factuur, voorstel uit de mail). Puur, zonder databank; zonder vast bedrijf mag alles.
 */

type Contract = { bedrijf?: string | null; ngs_deal_id?: string | null; created_by?: string | null }
type Factuur = { bedrijf?: string | null; created_by?: string | null }

/** Een contract met een deal hoort altijd bij NextGenSolutions. */
export function contractVanVast(vast: string | null | undefined, userId: string | null | undefined, c: Contract): boolean {
  return rijVanVast(vast, userId, { bedrijf: c.ngs_deal_id ? 'nextgensolutions' : c.bedrijf, created_by: c.created_by })
}

export function factuurVanVast(vast: string | null | undefined, userId: string | null | undefined, f: Factuur): boolean {
  return rijVanVast(vast, userId, { bedrijf: f.bedrijf, created_by: f.created_by })
}

/**
 * De ids voor de keuzelijsten Contract en Factuur: enkel van zijn klanten én van zijn bedrijf.
 * Wat al aan een van zijn kaarten hangt blijft erbij, anders staat die keuze in de kaart leeg.
 */
export function keuzesVoorVast(o: {
  vast: string | null
  userId: string
  kaarten: { contract_id?: string | null; invoice_id?: string | null }[]
  contracten: (Contract & { id: string; client_id: string | null })[]
  facturen: (Factuur & { id: string; client_id: string | null })[]
  eigenKlant: (clientId: string | null) => boolean
}): { contracten: Set<string>; facturen: Set<string> } {
  const gekoppeldC = new Set(o.kaarten.map((k) => k.contract_id))
  const gekoppeldF = new Set(o.kaarten.map((k) => k.invoice_id))
  return {
    contracten: new Set(o.contracten.filter((c) => gekoppeldC.has(c.id) || (o.eigenKlant(c.client_id) && contractVanVast(o.vast, o.userId, c))).map((c) => c.id)),
    facturen: new Set(o.facturen.filter((f) => gekoppeldF.has(f.id) || (o.eigenKlant(f.client_id) && factuurVanVast(o.vast, o.userId, f))).map((f) => f.id)),
  }
}

/** Bij welk van de twee bedrijven een voorstel uit de mail hoort (Founders of Flanders telt bij Media). */
export function kantVanMail(mailbox: string | null | undefined, diensten: string[] | null | undefined): 'nextgenmedia' | 'nextgensolutions' {
  return bedrijfVoor(mailbox, diensten ?? []) === 'nextgensolutions' ? 'nextgensolutions' : 'nextgenmedia'
}
