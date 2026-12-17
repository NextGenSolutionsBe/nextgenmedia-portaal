import 'server-only'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { factuurStand, dagInBrussel } from '@/lib/uitvoering/tijd'
import { klantUren, leesNgsDiensten, type KlantUren, type KlantUurFactuur, type KlantUurProject, type KlantUurRegel, type NgsDienst } from './solutions'

/**
 * Klant van NextGenSolutions (13 dec 2026): wat de klant afneemt (clients.ngs_diensten)
 * en, bij AI software op maat, de uren van zijn projecten per uur voor de klantapp.
 * Altijd op de klant die de aanroeper meegeeft: in de klantapp de geresolveerde klant.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = ReturnType<typeof createAdminSupabaseClient> | { from: (t: string) => any }
const UUID = /^[0-9a-f-]{36}$/i

/** Wat de klant bij NextGenSolutions afneemt. Zonder de kolom (vóór de migratie): niets. */
export async function ngsDienstenVan(admin: Admin, clientId: string): Promise<NgsDienst[]> {
  if (!UUID.test(clientId)) return []
  const { data, error } = await admin.from('clients').select('ngs_diensten').eq('id', clientId).maybeSingle()
  if (error) return []
  return leesNgsDiensten((data as { ngs_diensten?: unknown } | null)?.ngs_diensten)
}

/** Bewaren wat de klant afneemt; geeft terug wat er nu staat. */
export async function zetNgsDiensten(admin: Admin, clientId: string, waarde: unknown): Promise<NgsDienst[]> {
  if (!UUID.test(clientId)) throw new Error('Onbekende klant')
  const diensten = leesNgsDiensten(waarde)
  const { error } = await admin.from('clients').update({ ngs_diensten: diensten }).eq('id', clientId)
  if (error) throw new Error(/ngs_diensten/.test(error.message) ? 'De databank is nog niet klaar voor deze keuze.' : error.message)
  return diensten
}

type Kaart = { id: string; titel: string; klant_naam: string | null; client_id: string | null; opdracht_id: string | null; contract_id: string | null; uurtarief: number | string | null }

/**
 * De projecten per uur van één klant. Welke klant bij een project hoort, gaat zoals
 * bij de facturen (klantEnContract): eerst de projectkaart, dan de Pipeline, en zonder
 * klant de klant van het contract.
 */
export async function urenProjectenVan(admin: Admin, clientId: string): Promise<KlantUurProject[]> {
  if (!UUID.test(clientId)) return []
  const { data, error } = await admin.from('uitvoering_kaarten').select('id, titel, klant_naam, client_id, opdracht_id, contract_id, uurtarief')
    .eq('bedrijf', 'nextgensolutions').eq('facturatie_soort', 'uren').limit(1000)
  if (error) return []
  const kaarten = (data ?? []) as Kaart[]
  const opdrachtIds = [...new Set(kaarten.filter((k) => !k.client_id && k.opdracht_id).map((k) => k.opdracht_id!))]
  const pipe = new Map<string, { client_id: string | null; contract_id: string | null }>()
  if (opdrachtIds.length) {
    const { data: o } = await admin.from('opdrachten').select('id, client_id, contract_id').in('id', opdrachtIds)
    for (const r of (o ?? []) as { id: string; client_id: string | null; contract_id: string | null }[]) pipe.set(r.id, r)
  }
  const contractVan = (k: Kaart) => k.contract_id ?? (k.opdracht_id ? pipe.get(k.opdracht_id)?.contract_id ?? null : null)
  const directeKlant = (k: Kaart) => k.client_id ?? (k.opdracht_id ? pipe.get(k.opdracht_id)?.client_id ?? null : null)
  const contractIds = [...new Set(kaarten.filter((k) => !directeKlant(k) && contractVan(k)).map((k) => contractVan(k)!))]
  const contractKlant = new Map<string, string | null>()
  if (contractIds.length) {
    const { data: c } = await admin.from('contracts').select('id, client_id').in('id', contractIds)
    for (const r of (c ?? []) as { id: string; client_id: string | null }[]) contractKlant.set(r.id, r.client_id)
  }
  return kaarten
    .filter((k) => (directeKlant(k) ?? (contractVan(k) ? contractKlant.get(contractVan(k)!) ?? null : null)) === clientId)
    .map((k) => ({ id: k.id, titel: k.titel || k.klant_naam || 'Project', uurtarief: k.uurtarief === null ? null : Number(k.uurtarief) }))
}

/**
 * De uren voor de klantapp: enkel uren die gefactureerd worden en al gestopt zijn
 * (geen lopende timer), nooit weggehaalde regels. Per maand het bedrag, en van de
 * gekozen maand elke dag met wat we deden.
 */
export async function klantUrenVoorApp(admin: Admin, clientId: string, maand?: string | null): Promise<KlantUren | null> {
  const projecten = await urenProjectenVan(admin, clientId)
  const vandaag = dagInBrussel(Date.now())
  if (!projecten.length) return klantUren({ projecten: [], uren: [], facturen: [], maand, vandaag })
  const ids = projecten.map((p) => p.id)
  const uren: KlantUurRegel[] = []
  for (let van = 0; van < 20_000; van += 1000) {
    const { data, error } = await admin.from('project_uren').select('kaart_id, datum, minuten, wie_naam, notitie, start_op, eind_op, bron, factureerbaar')
      .in('kaart_id', ids).is('verwijderd_op', null).eq('factureerbaar', true).not('minuten', 'is', null)
      .order('datum').order('id').range(van, van + 999)
    if (error) return null
    for (const r of (data ?? []) as { kaart_id: string; datum: string; minuten: number; wie_naam: string; notitie: string | null; start_op: string | null; eind_op: string | null; bron: string }[]) {
      if (r.bron === 'timer' && !r.eind_op) continue
      uren.push({ kaart_id: r.kaart_id, datum: r.datum, minuten: Number(r.minuten) || 0, wie: r.wie_naam, notitie: r.notitie, start_op: r.start_op })
    }
    if (!data || data.length < 1000) break
  }
  const facturen: KlantUurFactuur[] = []
  // De maanditems van deze projecten (die dragen de klant van het project).
  const { data: inv } = await admin.from('invoices').select('voorstel_sleutel, status, cancelled_at')
    .eq('client_id', clientId).like('voorstel_sleutel', 'uren:%').limit(1000)
  for (const f of (inv ?? []) as { voorstel_sleutel: string; status: string; cancelled_at: string | null }[]) {
    const [, kaart, m] = f.voorstel_sleutel.split(':')
    if (f.cancelled_at || !kaart || !m || !ids.includes(kaart)) continue
    const stand = factuurStand(f.status)
    if (stand) facturen.push({ kaart_id: kaart, maand: m, gefactureerd: stand === 'gefactureerd' })
  }
  return klantUren({ projecten, uren, facturen, maand, vandaag })
}
