/**
 * Projecten = één overzicht (29 nov 2026): elke deal van NextGenSolutions heeft
 * een kaart op Projecten. De Pipeline van NextGenSolutions blijft bestaan en is
 * de bron voor de fase van de deal; de kaart volgt:
 *
 *   Afspraak                         → Opvolging
 *   Voorstel                         → Offerte gestuurd
 *   Opvolgen voorstel, Audit,
 *   Opvolgen rapport                 → Offerte gestuurd (met een label met de fase)
 *   Closed Won                       → Contract getekend
 *   Closed Lost                      → Verloren
 *
 * Enkel vooruit: wat op de kaart al verder staat (In uitvoering, Afgerond …)
 * blijft staan. Een kaart die iemand zelf op Verloren zette, komt niet vanzelf
 * terug; een die de deal op Verloren zette wel, als de deal weer opengaat.
 * Pure regels, getest in tests/deal-kaarten.test.ts.
 */
import { statusInfo, volgorde, type OpdrachtStatus } from '@/lib/opdrachten'
import { isBron, projectVerantwoordelijke } from '@/lib/opdrachten-kanban'
import { dealWaarde, faseLabel, type Deal, type Fase } from '@/lib/ngs/model'

/** De status op Projecten voor de fase van de deal. */
export function statusVoorDealFase(fase: Fase | string): OpdrachtStatus {
  switch (fase) {
    case 'afspraak': return 'open'
    case 'voorstel': return 'voorstel_klaar'
    case 'opvolgen': case 'audit': case 'opvolgen_rapport': return 'voorstel_voorgelegd'
    case 'won': return 'getekend'
    case 'lost': return 'geen_interesse'
    default: return 'open'
  }
}

/** Het label op de kaart: in welke fase de deal in de Pipeline zit. */
export type DealLabel = { fase: string; label: string; kleur: 'blauw' | 'groen' | 'grijs' }
export function dealLabel(fase: string | null | undefined): DealLabel | null {
  if (!fase) return null
  const label = faseLabel(fase)
  return { fase, label, kleur: fase === 'won' ? 'groen' : fase === 'lost' ? 'grijs' : 'blauw' }
}

/** Wat van een kaart telt voor de vergelijking. */
export type KaartStand = {
  id: string
  status: OpdrachtStatus | string
  status_bron: string | null
  ngs_fase: string | null
  ngs_waarde: number | null
  bedrag_excl: number | null
  client_id: string | null
  verantwoordelijke: string | null
  stop_reden: string | null
}

export type DealVoorKaart = Pick<Deal, 'id' | 'bedrijf' | 'contactpersoon' | 'email' | 'telefoon' | 'titel' | 'fase' | 'waarde_eenmalig' | 'waarde_maandelijks'
  | 'looptijd_maanden' | 'bron' | 'verantwoordelijke' | 'verloren_reden' | 'created_at'> & { client_id?: string | null }

const eerste = (s: string | null | undefined) => String(s ?? '').split(/\r?\n/).map((r) => r.trim()).find(Boolean) ?? ''
const geld = (n: number) => Math.round(n * 100) / 100

/** De waarde van de deal voor op de kaart (0 = niets). */
export const waardeVoorKaart = (d: DealVoorKaart): number | null => {
  const w = geld(dealWaarde(d))
  return w > 0 ? w : null
}

/** Een nieuwe kaart voor een deal: klant, titel, contact, bedrag, verantwoordelijke, fase. */
export function nieuweKaart(d: DealVoorKaart, standaardVerantwoordelijke: string | null, nu: string): Record<string, unknown> {
  const status = statusVoorDealFase(d.fase)
  const titel = eerste(d.titel).slice(0, 120) || 'Solutions-project'
  const contact = [d.contactpersoon, d.email, d.telefoon].filter(Boolean).join(' · ')
  const omschrijving = [d.titel?.trim() || null, contact ? `Contact: ${contact}` : null].filter(Boolean).join('\n\n') || null
  const waarde = waardeVoorKaart(d)
  return {
    client_id: d.client_id ?? null,
    klant_vrij: d.client_id ? null : d.bedrijf,
    titel, omschrijving,
    diensten: ['ngs'], merk: 'nextgensolutions', bedrijf: 'nextgensolutions',
    // Verplicht op elke kaart: die van de deal, anders de verantwoordelijke van het domein Solutions, anders samen.
    verantwoordelijke: projectVerantwoordelijke(d.verantwoordelijke) ?? projectVerantwoordelijke(standaardVerantwoordelijke) ?? 'Gezamenlijke lead',
    bron: isBron(d.bron) ? d.bron : null,
    bedrag_excl: waarde, ngs_waarde: waarde,
    datum: String(d.created_at).slice(0, 10),
    status, status_bron: 'ngs', status_gewijzigd_op: nu,
    stop_reden: status === 'geen_interesse' ? (d.verloren_reden || 'Closed Lost in de Pipeline') : null,
    ngs_deal_id: d.id, ngs_fase: d.fase,
    created_at: nu, updated_at: nu,
  }
}

/** Naar welke status de kaart gaat (null = blijft staan). */
export function nieuweStatus(k: Pick<KaartStand, 'status' | 'status_bron'>, fase: string): OpdrachtStatus | null {
  const doel = statusVoorDealFase(fase)
  const huidig = String(k.status)
  if (huidig === doel) return null
  const stopgezet = huidig === 'geen_interesse' || huidig === 'geannuleerd'
  if (doel === 'geen_interesse') {
    // Verloren in de Pipeline: de kaart enkel naar Verloren als er nog niets getekend is.
    if (stopgezet || statusInfo(huidig as OpdrachtStatus).eind) return null
    return volgorde(huidig) < volgorde('getekend') ? 'geen_interesse' : null
  }
  if (stopgezet) return k.status_bron === 'ngs' ? doel : null
  if (statusInfo(huidig as OpdrachtStatus).eind) return null
  return volgorde(doel) > volgorde(huidig) ? doel : null
}

/**
 * Wat er op een bestaande kaart verandert. Leeg = niets. De fase van de deal
 * telt maar één keer (ngs_fase): wie de kaart daarna zelf verplaatst, wordt
 * niet overschreven tot de deal weer van fase verandert.
 */
export function kaartBijwerken(k: KaartStand, d: DealVoorKaart, nu: string): { patch: Record<string, unknown>; van: string | null; naar: OpdrachtStatus | null } {
  const patch: Record<string, unknown> = {}
  let naar: OpdrachtStatus | null = null
  if (k.ngs_fase !== d.fase) {
    naar = nieuweStatus(k, d.fase)
    patch.ngs_fase = d.fase
    if (naar) {
      Object.assign(patch, { status: naar, status_bron: 'ngs', status_gewijzigd_op: nu })
      if (naar === 'geen_interesse' && !k.stop_reden) patch.stop_reden = d.verloren_reden || 'Closed Lost in de Pipeline'
    }
  }
  // Het bedrag volgt de deal zolang niemand op de kaart een eigen bedrag zette
  // (leeg, of nog wat de deal de vorige keer gaf, of toevallig hetzelfde).
  const waarde = waardeVoorKaart(d)
  const bedrag = k.bedrag_excl === null || k.bedrag_excl === undefined ? null : Number(k.bedrag_excl)
  const vorige = k.ngs_waarde === null || k.ngs_waarde === undefined ? null : Number(k.ngs_waarde)
  const volgtDeal = bedrag === null || (vorige !== null && bedrag === vorige) || bedrag === waarde
  if (waarde !== null && volgtDeal) {
    if (bedrag !== waarde) patch.bedrag_excl = waarde
    if (vorige !== waarde) patch.ngs_waarde = waarde
  }
  // Een klant die de deal intussen kreeg, komt ook op de kaart (nooit een andere klant overschrijven).
  if (!k.client_id && d.client_id) patch.client_id = d.client_id
  if (!projectVerantwoordelijke(k.verantwoordelijke) && projectVerantwoordelijke(d.verantwoordelijke)) patch.verantwoordelijke = projectVerantwoordelijke(d.verantwoordelijke)
  if (Object.keys(patch).length) patch.updated_at = nu
  return { patch: Object.keys(patch).length ? patch : {}, van: naar ? String(k.status) : null, naar }
}

/** De regel op de kaart bij een verplaatsing door de Pipeline. */
export function dealNotitie(vanFase: string | null, naarFase: string, naarStatusLabel: string | null): string {
  const fase = vanFase ? `${faseLabel(vanFase)} → ${faseLabel(naarFase)}` : faseLabel(naarFase)
  return naarStatusLabel ? `Pipeline NextGenSolutions: ${fase}. Kaart naar ${naarStatusLabel}.` : `Pipeline NextGenSolutions: ${fase}.`
}

/** Kaart → deal: enkel Verloren op Projecten zet een open deal op Closed Lost. */
export function dealNaKaart(kaartStatus: string, dealFase: string): 'lost' | null {
  if ((kaartStatus === 'geen_interesse' || kaartStatus === 'geannuleerd') && dealFase !== 'lost' && dealFase !== 'won') return 'lost'
  return null
}
