import 'server-only'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { alleRijen, rijenBijIds } from '@/lib/alle-rijen'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { factuurBestaat } from '@/lib/invoices'
import { bundelTotalen, regelsUitRijen } from '@/lib/facturen/bundel'
import { dagInBrussel, urenPlan, urenSleutel } from '@/lib/uitvoering/tijd'
import { factuurStanden } from '@/lib/uitvoering/tijd-server'
import { klantUren, leesNgsDiensten, type KlantUren, type KlantUurFactuur, type KlantUurProject, type KlantUurRegel, type NgsDienst } from './solutions'

/**
 * Klant van NextGenSolutions (13 dec 2026): wat de klant afneemt (clients.ngs_diensten)
 * en, bij AI software op maat, de uren van zijn projecten per uur voor de klantapp.
 * Altijd op de klant die de aanroeper meegeeft: in de klantapp de geresolveerde klant.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = ReturnType<typeof createAdminSupabaseClient> | { from: (t: string) => any }
const UUID = /^[0-9a-f-]{36}$/i

/** Wat de klant bij NextGenSolutions afneemt. Zonder de kolom (vóór de migratie): niets. Niet te lezen: een fout, want de klantfiche bewaart de keuze in haar geheel. */
export async function ngsDienstenVan(admin: Admin, clientId: string): Promise<NgsDienst[]> {
  if (!UUID.test(clientId)) return []
  const r = rijOfFout(await admin.from('clients').select('ngs_diensten').eq('id', clientId).maybeSingle()) as { ngs_diensten?: unknown } | null
  return leesNgsDiensten(r?.ngs_diensten)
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
 * klant de klant van het contract. Lukt een lezing niet: een fout, anders kan een project
 * bij de verkeerde klant terechtkomen.
 */
export async function urenProjectenVan(admin: Admin, clientId: string): Promise<KlantUurProject[]> {
  if (!UUID.test(clientId)) return []
  const gelezen = await admin.from('uitvoering_kaarten').select('id, titel, klant_naam, client_id, opdracht_id, contract_id, uurtarief')
    .eq('bedrijf', 'nextgensolutions').eq('facturatie_soort', 'uren').limit(1000)
  stopBijLeesfout(gelezen)
  const kaarten = (gelezen.data ?? []) as Kaart[]
  const opdrachtIds = [...new Set(kaarten.filter((k) => !k.client_id && k.opdracht_id).map((k) => k.opdracht_id!))]
  const pipe = new Map<string, { client_id: string | null; contract_id: string | null }>()
  if (opdrachtIds.length) {
    const o = await admin.from('opdrachten').select('id, client_id, contract_id').in('id', opdrachtIds)
    stopBijLeesfout(o)
    for (const r of (o.data ?? []) as { id: string; client_id: string | null; contract_id: string | null }[]) pipe.set(r.id, r)
  }
  const contractVan = (k: Kaart) => k.contract_id ?? (k.opdracht_id ? pipe.get(k.opdracht_id)?.contract_id ?? null : null)
  const directeKlant = (k: Kaart) => k.client_id ?? (k.opdracht_id ? pipe.get(k.opdracht_id)?.client_id ?? null : null)
  const contractIds = [...new Set(kaarten.filter((k) => !directeKlant(k) && contractVan(k)).map((k) => contractVan(k)!))]
  const contractKlant = new Map<string, string | null>()
  if (contractIds.length) {
    const c = await admin.from('contracts').select('id, client_id').in('id', contractIds)
    stopBijLeesfout(c)
    for (const r of (c.data ?? []) as { id: string; client_id: string | null }[]) contractKlant.set(r.id, r.client_id)
  }
  return kaarten
    .filter((k) => (directeKlant(k) ?? (contractVan(k) ? contractKlant.get(contractVan(k)!) ?? null : null)) === clientId)
    .map((k) => ({ id: k.id, titel: k.titel || k.klant_naam || 'Project', uurtarief: k.uurtarief === null ? null : Number(k.uurtarief) }))
}

/**
 * De uren voor de klantapp: enkel uren die gefactureerd worden en al gestopt zijn
 * (geen lopende timer), nooit weggehaalde regels. Per maand het bedrag, en van de
 * gekozen maand elke dag met wat we deden. Een uur staat bij de maand van de factuur
 * waar het op staat of komt, en van wat al bij de klant is, telt het bedrag van die
 * factuur. Lukt een lezing niet: null, nooit een halve stand.
 */
export async function klantUrenVoorApp(admin: Admin, clientId: string, maand?: string | null): Promise<KlantUren | null> {
  const projecten = await urenProjectenVan(admin, clientId)
  const vandaag = dagInBrussel(Date.now())
  if (!projecten.length) return klantUren({ projecten: [], uren: [], facturen: [], maand, vandaag })
  const ids = projecten.map((p) => p.id)
  type Uur = { id: string; kaart_id: string; datum: string; minuten: number; wie_naam: string; notitie: string | null; start_op: string | null; eind_op: string | null; bron: string; factuur_id: string | null }
  type Item = { id: string; voorstel_sleutel: string; amount_excl: number | string | null; status: string; cancelled_at: string | null; gebundeld_in: string | null }
  type Lijn = { invoice_id: string; eenheid: string | null; prijs_excl: number | string | null; gebundeld_uit: string | null }
  try {
    const [rijen, alleItems] = await Promise.all([
      alleRijen<Uur>((a, b) => admin.from('project_uren').select('id, kaart_id, datum, minuten, wie_naam, notitie, start_op, eind_op, bron, factuur_id')
        .in('kaart_id', ids).is('verwijderd_op', null).eq('factureerbaar', true).not('minuten', 'is', null).order('datum').order('id').range(a, b)),
      // De maanditems van deze projecten (die dragen de klant van het project).
      alleRijen<Item>((a, b) => admin.from('invoices').select('id, voorstel_sleutel, amount_excl, status, cancelled_at, gebundeld_in')
        .eq('client_id', clientId).like('voorstel_sleutel', 'uren:%').order('id').range(a, b)),
    ])
    const gestopt = rijen.filter((r) => Number(r.minuten) > 0 && (r.bron !== 'timer' || r.eind_op))
    const itemIds = alleItems.filter((f) => factuurBestaat(f) && ids.includes(f.voorstel_sleutel.split(':')[1])).map((f) => f.id)
    const [standen, lijnen] = await Promise.all([
      factuurStanden(admin, itemIds),
      rijenBijIds<Lijn>(itemIds, (blok, a, b) => admin.from('invoice_lines').select('id, invoice_id, artikel, omschrijving, aantal, eenheid, prijs_excl, korting_pct, korting_eur, gebundeld_uit').in('invoice_id', blok).order('id').range(a, b)),
    ])
    // Samengevoegd met een andere factuur die wegviel: dan staan die uren nergens meer op.
    const items = new Map(alleItems.filter((f) => standen.has(f.id)).map((f) => {
      const [, kaart_id, m] = f.voorstel_sleutel.split(':')
      return [f.id, { ...f, kaart_id, maand: m, gefactureerd: standen.get(f.id) === 'verstuurd' }]
    }))

    // Een uur dat nog op geen item staat: de maand waarin de app het gaat factureren.
    const los = new Map<string, string>()
    for (const p of projecten) {
      const eigen = [...items.values()].filter((f) => f.kaart_id === p.id).sort((x, y) => Number(!x.gebundeld_in) - Number(!y.gebundeld_in))
      const plan = urenPlan({
        uren: gestopt.filter((u) => u.kaart_id === p.id && !items.has(u.factuur_id ?? '')).map((u) => ({ ...u, factuur_id: null })),
        facturen: eigen.map((f) => ({ id: f.id, maand: f.maand, open: !f.gefactureerd && !f.gebundeld_in })), uurtarief: 0, huidigeMaand: vandaag.slice(0, 7),
      })
      for (const it of plan.items) for (const id of it.urenIds) los.set(id, it.maand)
    }
    // De maanden (per project) waar nog uren bij staan die niet gefactureerd zijn.
    const nog = new Set<string>()
    const uren = gestopt.map((u): KlantUurRegel => {
      const item = items.get(u.factuur_id ?? '')
      const m = item?.maand ?? los.get(u.id) ?? u.datum.slice(0, 7)
      if (!item?.gefactureerd) nog.add(urenSleutel(u.kaart_id, m))
      return {
        kaart_id: u.kaart_id, datum: u.datum, minuten: Number(u.minuten), wie: u.wie_naam, notitie: u.notitie, start_op: u.start_op,
        ...(m === u.datum.slice(0, 7) ? {} : { maand: m }), gefactureerd: !!item?.gefactureerd,
      }
    })

    // Meestal één item per project en maand; na een samenvoeging kan er een tweede bij komen.
    const facturen = new Map<string, KlantUurFactuur>()
    for (const f of items.values()) {
      if (!f.gefactureerd) continue
      const erop = lijnen.filter((l) => l.invoice_id === f.id), eigen = erop.filter((l) => !l.gebundeld_uit)
      const prijzen = new Set(eigen.filter((l) => l.eenheid === 'uur').map((l) => Number(l.prijs_excl)))
      const perUur = prijzen.size === 1 ? [...prijzen][0] : null
      // Zitten er andere facturen in dit item, dan is haar bedrag dat van alles samen: hier enkel de uren.
      const bedrag = eigen.length < erop.length ? bundelTotalen(regelsUitRijen(eigen, 0)).excl : Number(f.amount_excl) || 0
      const al = facturen.get(f.voorstel_sleutel)
      facturen.set(f.voorstel_sleutel, {
        kaart_id: f.kaart_id, maand: f.maand, gefactureerd: !nog.has(f.voorstel_sleutel), bedrag: (al?.bedrag ?? 0) + bedrag, perUur: !al || al.perUur === perUur ? perUur : null,
      })
    }
    return klantUren({ projecten, uren, facturen: [...facturen.values()], maand, vandaag })
  } catch { return null }
}
