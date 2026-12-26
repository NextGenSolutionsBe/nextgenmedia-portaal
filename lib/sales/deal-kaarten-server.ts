import 'server-only'
import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { kolomInfo, kolomVan, kolomRang } from '@/lib/opdrachten-kanban'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { eigenaarVanDomein } from '@/lib/werking/instellingen'
import { isFase, faseLabel } from '@/lib/ngs/model'
import { rijOfFout } from '@/lib/leesfout'
import { nieuweKaart, kaartBijwerken, dealNotitie, statusVoorDealFase, type KaartStand, type DealVoorKaart } from './deal-kaarten'

/**
 * Elke deal van NextGenSolutions heeft een kaart op Projecten (regels in
 * deal-kaarten.ts). Loopt na elke wijziging in de Pipeline (één deal), in het
 * vangnet van Projecten en in de planner (alle deals). Nooit iets verwijderen:
 * een verwijderde deal laat zijn kaart staan, een kaart verdwijnt nooit.
 * Twee keer tegelijk = één kaart (unieke index op opdrachten.ngs_deal_id).
 */

// Ook aanroepbaar met de losse Admin-types van de routes (enkel .from wordt gebruikt).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = ReturnType<typeof createAdminSupabaseClient> | { from: (t: string) => any }
type EchteAdmin = ReturnType<typeof createAdminSupabaseClient>
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MIST = /ngs_fase|ngs_waarde|ngs_notitie_id|ngs_deal_id|does not exist|could not find/i

const DEAL_KOLOMMEN = 'id, bedrijf, contactpersoon, email, telefoon, titel, fase, waarde_eenmalig, waarde_maandelijks, looptijd_maanden, bron, verantwoordelijke, verloren_reden, created_at, client_id'
const KAART_KOLOMMEN = 'id, status, status_bron, ngs_fase, ngs_waarde, bedrag_excl, client_id, verantwoordelijke, stop_reden, ngs_deal_id, btw_nummer'

export type DealKaartRonde = { nieuw: number; bijgewerkt: number; notities: number; overgeslagen?: string }

async function systeemNotitie(admin: Admin, opdrachtId: string, tekst: string) {
  await admin.from('opdracht_notities').insert({ opdracht_id: opdrachtId, tekst: tekst.slice(0, 4000), soort: 'systeem' }).then(() => null, () => null)
}

/** De verantwoordelijke van het domein Solutions (Instellingen → Werking), voor een deal zonder. */
async function standaardVerantwoordelijke(): Promise<string | null> {
  try { return eigenaarVanDomein((await leesInstellingen()).werking, 'solutions') } catch { return null }
}

/** De notities van de deals (die van mensen) op hun kaart, één keer elk. */
async function kopieerNotities(admin: Admin, kaartVan: Map<string, string>): Promise<number> {
  const dealIds = [...kaartVan.keys()]
  if (!dealIds.length) return 0
  const kaartIds = [...kaartVan.values()]
  const [{ data: nots, error }, { data: al, error: alFout }] = await Promise.all([
    admin.from('ngs_deal_notities').select('id, deal_id, tekst, soort, door, created_at').in('deal_id', dealIds).eq('soort', 'notitie').order('created_at', { ascending: true }).limit(5000),
    admin.from('opdracht_notities').select('ngs_notitie_id').in('opdracht_id', kaartIds).not('ngs_notitie_id', 'is', null).limit(10000),
  ])
  if (error || alFout) return 0
  const gehad = new Set(((al ?? []) as { ngs_notitie_id: string }[]).map((r) => r.ngs_notitie_id))
  const nieuw = ((nots ?? []) as { id: string; deal_id: string; tekst: string; door: string | null; created_at: string }[])
    .filter((n) => !gehad.has(n.id) && kaartVan.has(n.deal_id) && n.tekst?.trim())
    .map((n) => ({ opdracht_id: kaartVan.get(n.deal_id)!, tekst: n.tekst.slice(0, 4000), soort: 'notitie', auteur_naam: n.door, created_at: n.created_at, ngs_notitie_id: n.id }))
  if (!nieuw.length) return 0
  const { error: e } = await admin.from('opdracht_notities').insert(nieuw)
  if (!e) return nieuw.length
  // Iemand anders was ons voor met een paar: dan één per één, dubbels vallen weg.
  let n = 0
  for (const rij of nieuw) { const { error: f } = await admin.from('opdracht_notities').insert(rij); if (!f) n++ }
  return n
}

/**
 * Kaarten maken en bijwerken voor de gegeven deals (of alle deals). Mislukt één
 * deal, dan gaan de andere gewoon door.
 */
export async function zorgVoorDealKaarten(admin: Admin, opties: { dealIds?: string[] } = {}): Promise<DealKaartRonde> {
  const ids = opties.dealIds?.filter((i) => UUID.test(i))
  if (opties.dealIds && !ids?.length) return { nieuw: 0, bijgewerkt: 0, notities: 0 }
  let q = admin.from('ngs_deals').select(DEAL_KOLOMMEN).is('verwijderd_op', null).limit(5000)
  if (ids) q = q.in('id', ids)
  const { data: dealRijen, error } = await q
  if (error) return { nieuw: 0, bijgewerkt: 0, notities: 0, overgeslagen: error.message }
  const deals = ((dealRijen ?? []) as (DealVoorKaart & { fase: string })[]).filter((d) => isFase(d.fase))
  if (!deals.length) return { nieuw: 0, bijgewerkt: 0, notities: 0 }

  const { data: kaartRijen, error: ek } = await admin.from('opdrachten').select(KAART_KOLOMMEN).in('ngs_deal_id', deals.map((d) => d.id)).limit(5000)
  if (ek) return { nieuw: 0, bijgewerkt: 0, notities: 0, overgeslagen: MIST.test(ek.message) ? 'migratie ontbreekt' : ek.message }
  const kaarten = new Map(((kaartRijen ?? []) as (KaartStand & { ngs_deal_id: string; btw_nummer: string | null })[]).map((k) => [k.ngs_deal_id, k]))

  const nu = new Date().toISOString()
  let nieuw = 0, bijgewerkt = 0
  const standaard = deals.some((d) => !kaarten.has(d.id)) ? await standaardVerantwoordelijke() : null
  const kaartVan = new Map<string, string>()

  for (const d of deals) {
    try {
      const k = kaarten.get(d.id)
      if (!k) {
        const rij = nieuweKaart(d, standaard, nu)
        const { data: gemaakt, error: ei } = await admin.from('opdrachten').insert(rij).select('id').single()
        if (ei || !gemaakt) {
          // Een andere ronde was ons voor (unieke index): die kaart is er dan al.
          const { data: bestaand } = await admin.from('opdrachten').select('id').eq('ngs_deal_id', d.id).maybeSingle()
          if (bestaand) kaartVan.set(d.id, String((bestaand as { id: string }).id))
          else console.warn('[deal-kaarten] kaart maken mislukt:', ei?.message)
          continue
        }
        const id = String((gemaakt as { id: string }).id)
        kaartVan.set(d.id, id)
        nieuw++
        const kolom = kolomVan(statusVoorDealFase(d.fase))
        const mist = kolomRang(kolom) >= kolomRang('offerte') && kolom !== 'stopgezet' ? ' Nog aan te vullen: btw-nummer.' : ''
        await systeemNotitie(admin, id, `Kaart gemaakt uit de Pipeline van NextGenSolutions (${faseLabel(d.fase)}).${mist}`)
        continue
      }
      kaartVan.set(d.id, k.id)
      const b = kaartBijwerken(k, d, nu)
      if (!Object.keys(b.patch).length) continue
      // Voorwaardelijk op de status die we lazen: wie de kaart net verplaatste, wint.
      const { data: gelukt, error: eu } = await admin.from('opdrachten').update(b.patch).eq('id', k.id).eq('status', k.status).select('id')
      if (eu || !(gelukt ?? []).length) continue
      bijgewerkt++
      if (b.patch.ngs_fase) await systeemNotitie(admin, k.id, dealNotitie(k.ngs_fase, d.fase, b.naar ? kolomInfo(kolomVan(b.naar)).label : null))
    } catch (e) {
      console.warn('[deal-kaarten]', d.id, e instanceof Error ? e.message : e)
    }
  }
  const notities = await kopieerNotities(admin, kaartVan).catch(() => 0)
  return { nieuw, bijgewerkt, notities }
}

/** Na een wijziging in de Pipeline: de kaart van die ene deal. Fouten stil (de deal zelf is al juist). */
export async function zorgVoorDealKaart(admin: Admin, dealId: string | null | undefined): Promise<void> {
  if (!dealId || !UUID.test(dealId)) return
  await zorgVoorDealKaarten(admin, { dealIds: [dealId] }).catch((e) => console.warn('[deal-kaarten]', e instanceof Error ? e.message : e))
}

/**
 * Kaart → deal: wie een kaart met een deal op Verloren zet, zet de deal op
 * Closed Lost (met dezelfde reden). Al de rest volgt de Pipeline. Best effort:
 * de kaart is al verplaatst, een fout hier houdt dat niet tegen. Geen ronde
 * haalt dit later in: daarom bij een fout nog één keer, en anders een regel op
 * de kaart.
 */
export async function dealNaVerloren(admin: Admin, opdrachtId: string, reden: string | null, door: string | null): Promise<void> {
  const zet = async () => {
    const k = rijOfFout(await admin.from('opdrachten').select('ngs_deal_id, status').eq('id', opdrachtId).maybeSingle()) as { ngs_deal_id: string | null; status: string } | null
    if (!k?.ngs_deal_id) return
    const d = rijOfFout(await admin.from('ngs_deals').select('id, fase').eq('id', k.ngs_deal_id).is('verwijderd_op', null).maybeSingle()) as { id: string; fase: string } | null
    if (!d || d.fase === 'lost' || d.fase === 'won') return
    const { verplaatsDeal } = await import('@/lib/ngs/server')
    await verplaatsDeal(admin as EchteAdmin, d.id, { naar: 'lost', reden: reden || 'Verloren op Projecten' }, door)
    // De kaart volgt nu al: ngs_fase meteen gelijk, zodat de volgende ronde niets meer doet.
    await admin.from('opdrachten').update({ ngs_fase: 'lost' }).eq('id', opdrachtId)
  }
  await zet().catch(zet).catch(async (e) => {
    await systeemNotitie(admin, opdrachtId, 'Staat er bij deze kaart nog een deal van NextGenSolutions open? Zet die dan zelf op Closed Lost: vanzelf lukte dat niet.')
    throw e
  })
}

/** Een notitie op een kaart met een deal komt ook bij de deal (en niet nog eens terug op de kaart). */
export async function notitieNaarDeal(admin: Admin, opdrachtId: string, notitieId: string, tekst: string, door: string | null): Promise<void> {
  const { data } = await admin.from('opdrachten').select('ngs_deal_id').eq('id', opdrachtId).maybeSingle()
  const dealId = (data as { ngs_deal_id: string | null } | null)?.ngs_deal_id
  if (!dealId) return
  // Eerst de verwijzing op de kaart, dan pas de notitie bij de deal: zo kopieert een
  // ronde die net tussendoor loopt ze nooit nog eens terug naar de kaart.
  const nid = crypto.randomUUID()
  const { error: e1 } = await admin.from('opdracht_notities').update({ ngs_notitie_id: nid }).eq('id', notitieId)
  if (e1) return
  const { error } = await admin.from('ngs_deal_notities').insert({ id: nid, deal_id: dealId, tekst: tekst.slice(0, 5000), soort: 'notitie', door })
  if (error) await admin.from('opdracht_notities').update({ ngs_notitie_id: null }).eq('id', notitieId)
}
