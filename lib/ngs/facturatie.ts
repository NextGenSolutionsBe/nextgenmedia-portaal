/**
 * Facturatie van NextGenSolutions (nieuwe werking fase 5, 28 nov 2026). De audit
 * wordt vooraf gefactureerd; elke workflow bij de oplevering. De eerste workflow
 * die gefactureerd wordt, verrekent de audit: hoogstens het bedrag van die
 * workflow, nooit een negatieve factuur, nooit iets terug.
 * Pure regels, getest in tests/ngs-facturatie.test.ts.
 */

const rond = (x: number) => Math.round(x * 100) / 100

/** Verrekening van de audit op een workflow: € 1.040 + € 4.200 → € 1.040 verrekend, € 3.160 te factureren. */
export function verrekening(audit: number | null | undefined, workflow: number): { verrekend: number; teFactureren: number } {
  const a = Number.isFinite(Number(audit)) ? Math.max(0, Number(audit)) : 0
  const w = Math.max(0, Number(workflow) || 0)
  const verrekend = rond(Math.min(a, w))
  return { verrekend, teFactureren: rond(w - verrekend) }
}

/**
 * Wat de audit kost op haar eigen factuur: de regel Audit zelf, ook als de prijs op de deal intussen anders is. Staat die regel
 * er niet meer (hernoemd), dan het bedrag van de factuur, hoogstens de prijs van de audit: er kan meer op staan (kilometers …).
 */
export function auditOpFactuur(factuur: number, regels: { artikel: string | null; excl: number }[], auditPrijs: number | null | undefined): number {
  const regel = rond(regels.filter((r) => r.artikel?.trim().toLowerCase().startsWith(AUDIT_ARTIKEL.toLowerCase())).reduce((s, r) => s + r.excl, 0))
  return Math.min(factuur, regel > 0 ? regel : Number(auditPrijs) > 0 ? Number(auditPrijs) : factuur)
}

export type ContractBijDeal = { ngs_deal_id: string | null; ngs_soort: string | null; bedrijf: string | null }
/**
 * Waarvoor een contract van de deal staat: de audit of de workflows. Zonder soort weten we het niet: dan telt het voor allebei.
 * Een contract voor iets anders (bv. een opleiding) staat er los van. Een contract van NextGenMedia ook, als het enkel op de
 * kaart van de deal staat.
 */
export const contractStaatVoor = (c: ContractBijDeal, werk: 'audit' | 'implementatie') => (c.bedrijf !== 'nextgenmedia' || !!c.ngs_deal_id) && (!c.ngs_soort || c.ngs_soort === werk)

/** Het contract van de deal plande zijn facturen al: er komt niets naast, en deze melding zegt waarom. */
export class AlViaContract extends Error {
  constructor(wat: string) { super(`Er kwam geen ${wat} bij: het contract van deze deal heeft al facturen. Zit dit werk daar niet in, maak de factuur dan zelf aan bij Facturen.`) }
}

/** De vervaldatum: factuurdatum + betaaltermijn. */
export function vervaldag(datum: string, termijn: number): string {
  const d = new Date(`${datum.slice(0, 10)}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + Math.max(0, Math.round(termijn)))
  return d.toISOString().slice(0, 10)
}

/** De betaaltermijn van een bedrijf, anders de algemene instelling. */
export function betaaltermijn(vanBedrijf: number | null | undefined, standaard: number): number {
  const n = Number(vanBedrijf)
  return vanBedrijf !== null && vanBedrijf !== undefined && Number.isFinite(n) && n >= 0 && n <= 365 ? Math.round(n) : standaard
}

export type FactuurRegel = { artikel: string; omschrijving: string; prijs: number }
const AUDIT_ARTIKEL = 'Audit'

/** De auditfactuur: één regel, het aantal processen in de omschrijving. */
export function auditRegels(processen: number | null, prijs: number): FactuurRegel[] {
  const n = processen ?? 0
  return [{ artikel: AUDIT_ARTIKEL, omschrijving: n ? `Audit van ${n} ${n === 1 ? 'proces' : 'processen'}, met rapport en presentatie.` : 'Audit met rapport en presentatie.', prijs: rond(prijs) }]
}

/** De factuur van een workflow, met de verrekening van de audit als tweede regel (een negatief bedrag). */
export function workflowRegels(naam: string, oplossing: string | null, prijs: number, verrekend: number): FactuurRegel[] {
  const r: FactuurRegel[] = [{ artikel: naam, omschrijving: oplossing?.trim() || naam, prijs: rond(prijs) }]
  if (verrekend > 0) r.push({ artikel: 'Verrekening audit', omschrijving: 'Het bedrag van de audit, verrekend met deze workflow.', prijs: -rond(verrekend) })
  return r
}

/**
 * De regels zoals ze op de factuur komen. Een factuurregel kan geen negatieve
 * prijs hebben (die valt weg in elk totaal), dus de verrekening van de audit
 * staat als korting op de eerste regel, met een zin in de omschrijving.
 */
export function opFactuur(regels: FactuurRegel[]): { artikel: string; omschrijving: string; prijs: number; korting: number }[] {
  const korting = rond(-regels.filter((r) => r.prijs < 0).reduce((s, r) => s + r.prijs, 0))
  return regels.filter((r) => r.prijs >= 0).map((r, i) => (i === 0 && korting > 0
    ? { ...r, omschrijving: `${r.omschrijving.replace(/([^.!?])$/, '$1.')} Verrekening audit: het bedrag van de audit is verrekend met deze workflow.`, korting }
    : { ...r, korting: 0 }))
}

export const totaalVan = (r: FactuurRegel[]) => rond(r.reduce((s, x) => s + x.prijs, 0))
