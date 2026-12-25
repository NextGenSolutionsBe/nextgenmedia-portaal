import 'server-only'
import { leesWerking } from '@/lib/werking/instellingen'
import {
  controleerCall, klantenVoorCall, gebeldIn, callNodig, callTegen, callVerantwoordelijke, aandeelGebeld, lopendContract, maandVan,
  type CallContract, type CallRij,
} from './klantcall'
import { nietTeLezen } from '@/lib/leesfout'

/**
 * Maandelijkse klantcall op de server (werking versie 3, fase 5). Regels in
 * lib/klantcall.ts. Lezen en een call loggen; er wordt nooit iets ingepland of
 * gemaild. Een call weghalen = verwijderd_op (de rij blijft).
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

export class KlantcallFout extends Error { constructor(m: string, public status = 400) { super(m) } }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const vandaagBrussel = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const brussel = (ts: string) => new Date(ts).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const veilig = async <T,>(q: PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> => {
  try { const r = await q; return r.error ? [] : (r.data ?? []) } catch { return [] }
}

type Klant = { id: string; company_name: string | null; sales_verantwoordelijke: string | null }
type Contract = CallContract & { bedrijf?: string | null }

async function vanafDag(admin: Admin): Promise<number> {
  const { data } = await admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle()
  return leesWerking(data?.value).klantcontact.call_vanaf_dag
}

const CONTRACT_KOL = 'client_id, status, looptijd_status, stop_datum, end_date, bedrijf'

export type CallLog = { id: string; maand: string; gebeld_op: string; uitkomst: string; notitie: string | null; doorverwijzing_gevraagd: boolean; door: string | null; verantwoordelijke: string | null }
export type KlantcallStand = { telt: boolean; verantwoordelijke: string | null; maand: string; gebeld: boolean; tegen: string; nodig: boolean; calls: CallLog[]; klaar: boolean }

/** De stand bij één klant (klantfiche): telt hij mee, wie belt, al gebeld deze maand, de laatste calls. */
export async function klantcallStand(admin: Admin, clientId: unknown): Promise<KlantcallStand> {
  if (typeof clientId !== 'string' || !UUID.test(clientId)) throw new KlantcallFout('Klant niet gevonden.', 404)
  const vandaag = vandaagBrussel()
  const [{ data: k }, contracten, callsR, dag] = await Promise.all([
    admin.from('clients').select('id, company_name, sales_verantwoordelijke').eq('id', clientId).maybeSingle(),
    veilig<Contract>(admin.from('contracts').select(CONTRACT_KOL).eq('client_id', clientId).limit(200)),
    admin.from('klant_calls').select('id, maand, gebeld_op, uitkomst, notitie, doorverwijzing_gevraagd, door, verantwoordelijke, verwijderd_op, client_id').eq('client_id', clientId).is('verwijderd_op', null).order('gebeld_op', { ascending: false }).limit(24),
    vanafDag(admin),
  ])
  if (!k) throw new KlantcallFout('Klant niet gevonden.', 404)
  const klant = k as Klant
  const calls = (callsR.error ? [] : (callsR.data ?? [])) as (CallLog & CallRij)[]
  const maand = maandVan(vandaag)
  const gebeld = gebeldIn(calls, maand).has(clientId)
  const telt = klantenVoorCall([klant], contracten, vandaag).length > 0
  return {
    telt, verantwoordelijke: callVerantwoordelijke(klant.sales_verantwoordelijke), maand, gebeld, tegen: callTegen(vandaag, dag),
    nodig: telt && callNodig(vandaag, dag, gebeld), calls, klaar: !callsR.error,
  }
}

/** Een call loggen: uitkomst, notitie en of we om een doorverwijzing vroegen. */
export async function logCall(admin: Admin, clientId: unknown, b: Record<string, unknown>, door: { naam: string | null; userId: string | null }): Promise<string> {
  if (typeof clientId !== 'string' || !UUID.test(clientId)) throw new KlantcallFout('Klant niet gevonden.', 404)
  const c = controleerCall(b)
  if (!c.ok) throw new KlantcallFout(c.fout)
  const { data: k, error: kFout } = await admin.from('clients').select('id, sales_verantwoordelijke').eq('id', clientId).maybeSingle()
  nietTeLezen(kFout)
  if (!k) throw new KlantcallFout('Klant niet gevonden.', 404)
  const nu = new Date().toISOString()
  const { data, error } = await admin.from('klant_calls').insert({
    client_id: clientId, maand: maandVan(brussel(nu)), gebeld_op: nu, ...c.call,
    verantwoordelijke: callVerantwoordelijke((k as Klant).sales_verantwoordelijke), door: door.naam, door_user_id: door.userId,
  }).select('id').single()
  if (error) throw new Error(/klant_calls/.test(error.message) ? 'De klantcall is er pas na de update van de databank.' : error.message)
  return (data as { id: string }).id
}

export async function verwijderCall(admin: Admin, clientId: unknown, id: unknown): Promise<void> {
  if (typeof id !== 'string' || !UUID.test(id) || typeof clientId !== 'string' || !UUID.test(clientId)) throw new KlantcallFout('Call niet gevonden.', 404)
  const { error } = await admin.from('klant_calls').update({ verwijderd_op: new Date().toISOString() }).eq('id', id).eq('client_id', clientId)
  if (error) throw new Error(error.message)
}

/** Alle klanten met een lopend contract, met hun contracten (voor het bedrijf) en de calls van deze maand. */
async function basis(admin: Admin, sinds: string) {
  const vandaag = vandaagBrussel()
  const [klanten, contracten, calls, dag] = await Promise.all([
    veilig<Klant>(admin.from('clients').select('id, company_name, sales_verantwoordelijke').limit(5000)),
    veilig<Contract>(admin.from('contracts').select(CONTRACT_KOL).in('status', ['signed', 'getekend']).limit(20000)),
    veilig<CallRij>(admin.from('klant_calls').select('client_id, maand, gebeld_op, uitkomst, verwijderd_op').is('verwijderd_op', null).gte('maand', sinds.slice(0, 7)).limit(20000)),
    vanafDag(admin),
  ])
  return { vandaag, klanten: klantenVoorCall(klanten, contracten, vandaag), contracten, calls, dag }
}

export type CallOpvolgen = { client_id: string; klant: string; verantwoordelijke: string | null; tegen: string; bedrijven: string[] }

/** Voor Op te volgen: vanaf de ingestelde dag, wie deze maand nog niet gebeld is. */
export async function klantcallsOpvolgen(admin: Admin): Promise<CallOpvolgen[]> {
  const b = await basis(admin, vandaagBrussel())
  const maand = maandVan(b.vandaag)
  const gebeld = gebeldIn(b.calls, maand)
  if (!callNodig(b.vandaag, b.dag, false)) return []
  const tegen = callTegen(b.vandaag, b.dag)
  return b.klanten.filter((k) => !gebeld.has(k.id)).map((k) => ({
    client_id: k.id, klant: k.company_name ?? 'Klant', verantwoordelijke: callVerantwoordelijke(k.sales_verantwoordelijke), tegen,
    bedrijven: [...new Set(b.contracten.filter((c) => c.client_id === k.id && lopendContract(c, b.vandaag)).map((c) => c.bedrijf).filter((x): x is string => !!x))],
  })).sort((a, c) => (a.verantwoordelijke ?? '~').localeCompare(c.verantwoordelijke ?? '~') || a.klant.localeCompare(c.klant))
}

/**
 * Scorecard: per verantwoordelijke en per week het aandeel van zijn klanten dat
 * in de maand van die week gebeld is (tot het einde van de week, of vandaag).
 * De klanten zijn die met een lopend contract van nu.
 */
export async function klantcallScorecard(admin: Admin, weken: { van: string; tot: string }[]): Promise<{ naam: string; waarden: (number | null)[] }[]> {
  const b = await basis(admin, weken[0]?.van ?? vandaagBrussel())
  const klanten = b.klanten.map((k) => ({ id: k.id, verantwoordelijke: k.sales_verantwoordelijke }))
  const namen = [...new Set(klanten.map((k) => callVerantwoordelijke(k.verantwoordelijke)).filter((x): x is string => !!x))].sort()
  const perWeek = weken.map((w) => {
    const tot = w.tot < b.vandaag ? w.tot : b.vandaag
    if (w.van > b.vandaag) return new Map<string, number>()
    return new Map(aandeelGebeld(klanten, b.calls, maandVan(tot), tot).map((x) => [x.naam, x.pct]))
  })
  return namen.map((naam) => ({ naam, waarden: perWeek.map((m) => (m.has(naam) ? m.get(naam)! : null)) }))
}
