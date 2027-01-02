/**
 * Maandelijkse klantcall (werking versie 3, fase 5, 28 nov 2026). De
 * verantwoordelijke van elke klant ("Klant van", `clients.sales_verantwoordelijke`)
 * belt hem één keer per maand. Is dat deze maand nog niet gebeurd, dan staat de
 * klant vanaf de ingestelde dag (Instellingen → Werking → Klantcontact) in Op te
 * volgen. Pure regels (client én server), getest in tests/werking-v3-fase5.test.ts.
 *
 * Welke klanten tellen: klanten met een lopend contract. Dat zijn de klanten
 * waar we nu voor werken (getekend, niet stopgezet of afgerond, einde niet
 * voorbij). Een klant zonder lopend contract is (nog) geen klant om maandelijks
 * te bellen; een prospect zit in de pipeline, een oude klant in de verlenging.
 */
import { isOndertekend, looptijdVan, isAfgesloten } from '@/lib/contracten/looptijd'

export const CALL_UITKOMSTEN = [
  { key: 'gesproken', label: 'Gesproken, alles goed' },
  { key: 'kans', label: 'Kans op meer werk' },
  { key: 'aandacht', label: 'Aandachtspunt' },
  { key: 'niet_bereikt', label: 'Niet bereikt' },
] as const
export type CallUitkomst = (typeof CALL_UITKOMSTEN)[number]['key']
export const callUitkomstLabel = (u: string | null | undefined) => CALL_UITKOMSTEN.find((x) => x.key === u)?.label ?? u ?? ''
/** Niet bereikt = nog niet gebeld voor deze maand. */
export const teltAlsGebeld = (u: string | null | undefined) => !!u && u !== 'niet_bereikt' && CALL_UITKOMSTEN.some((x) => x.key === u)

export type CallInvoer = { uitkomst: CallUitkomst; notitie: string | null; doorverwijzing_gevraagd: boolean }

export function controleerCall(b: { uitkomst?: unknown; notitie?: unknown; doorverwijzing_gevraagd?: unknown }): { ok: true; call: CallInvoer } | { ok: false; fout: string } {
  const u = CALL_UITKOMSTEN.find((x) => x.key === b.uitkomst)?.key
  if (!u) return { ok: false, fout: 'Hoe ging de call?' }
  const notitie = typeof b.notitie === 'string' && b.notitie.trim() ? b.notitie.trim().slice(0, 3000) : null
  return { ok: true, call: { uitkomst: u, notitie, doorverwijzing_gevraagd: b.doorverwijzing_gevraagd === true } }
}

export type CallContract = { client_id: string | null; status: string | null; looptijd_status?: string | null; stop_datum?: string | null; end_date?: string | null }

/** Loopt dit contract? Getekend, niet stopgezet, afgerond of verlopen, en het einde is niet voorbij. */
export function lopendContract(c: CallContract, vandaag: string): boolean {
  if (!c.client_id || !isOndertekend(c.status)) return false
  if (c.stop_datum || isAfgesloten(looptijdVan(c.looptijd_status))) return false
  return !c.end_date || c.end_date.slice(0, 10) >= vandaag
}

/** De klanten die we maandelijks bellen: met minstens één lopend contract (de testklant nooit). */
export function klantenVoorCall<K extends { id: string; company_name?: string | null }>(klanten: K[], contracten: CallContract[], vandaag: string): K[] {
  const lopend = new Set(contracten.filter((c) => lopendContract(c, vandaag)).map((c) => c.client_id as string))
  return klanten.filter((k) => lopend.has(k.id) && !/^test$/i.test(String(k.company_name ?? '').trim()))
}

export const maandVan = (dag: string) => dag.slice(0, 7)

/** De dag van deze maand vanaf wanneer een klant zonder call in Op te volgen staat (de 20e, of de laatste dag als de maand korter is). */
export function callTegen(vandaag: string, vanafDag: number): string {
  const [j, m] = vandaag.split('-').map(Number)
  const laatste = new Date(Date.UTC(j, m, 0)).getUTCDate()
  return `${vandaag.slice(0, 7)}-${String(Math.min(vanafDag, laatste)).padStart(2, '0')}`
}

export type CallRij = { client_id: string; maand: string; gebeld_op: string; uitkomst: string; verwijderd_op?: string | null }

/** Welke klanten deze maand al gebeld zijn (een call die telt). */
export function gebeldIn(calls: CallRij[], maand: string, tot?: string): Set<string> {
  return new Set(calls.filter((c) => !c.verwijderd_op && c.maand === maand && teltAlsGebeld(c.uitkomst) && (!tot || c.gebeld_op.slice(0, 10) <= tot)).map((c) => c.client_id))
}

/** Vanaf de ingestelde dag, zonder call deze maand = Op te volgen. */
export function callNodig(vandaag: string, vanafDag: number, gebeld: boolean): boolean {
  return !gebeld && vandaag >= callTegen(vandaag, vanafDag)
}

/** Wie belt de klant: de verantwoordelijke ("Klant van"); leeg = nog niemand. */
export const callVerantwoordelijke = (v: string | null | undefined) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/**
 * Per verantwoordelijke het aandeel van zijn klanten dat in `maand` gebeld is
 * (tot en met `tot`). Klanten zonder verantwoordelijke tellen niet voor iemand.
 */
export function aandeelGebeld(klanten: { id: string; verantwoordelijke: string | null }[], calls: CallRij[], maand: string, tot?: string): { naam: string; klanten: number; gebeld: number; pct: number }[] {
  const gebeld = gebeldIn(calls, maand, tot)
  const per = new Map<string, { klanten: number; gebeld: number }>()
  for (const k of klanten) {
    const naam = callVerantwoordelijke(k.verantwoordelijke)
    if (!naam) continue
    const x = per.get(naam) ?? { klanten: 0, gebeld: 0 }
    x.klanten++
    if (gebeld.has(k.id)) x.gebeld++
    per.set(naam, x)
  }
  return [...per.entries()].map(([naam, x]) => ({ naam, ...x, pct: x.klanten ? Math.round((x.gebeld / x.klanten) * 100) : 0 })).sort((a, b) => a.naam.localeCompare(b.naam))
}
