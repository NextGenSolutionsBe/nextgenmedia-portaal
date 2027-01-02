import 'server-only'
import { leesWerking } from '@/lib/werking/instellingen'
import { maakAppTaak, appPersonen, kiesPersoon, type LijstSoort } from '@/lib/agenda/app-taken-server'
import { nietTeLezen, rijOfFout } from '@/lib/leesfout'
import { controleerDoorverwijzing, isDoorverwezen, cadeauTaak, cadeauDeadline } from './doorverwijzing'

/**
 * Doorverwijzingen op de server (werking versie 3, fase 5). Per projectkaart of
 * deal: wie ons aanraadde. Bij de handtekening van de nieuwe klant (contract of
 * auditrapport) één taak in de Agenda bij de verantwoordelijke, idempotent op
 * `bron_ref` (doorverwijzing-cadeau:<id>). Nooit een korting, nooit een mail.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const vandaagBrussel = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })

export class DoorverwijzingFout extends Error { constructor(m: string, public status = 400) { super(m) } }

export type Waarbij = { opdracht_id: string } | { ngs_deal_id: string }
export type DoorverwijzingRij = { id: string; door_client_id: string | null; door_naam: string | null; door_klant: string | null; cadeau_taak_id: string | null; cadeau_op: string | null }

const kolom = (w: Waarbij) => ('opdracht_id' in w ? 'opdracht_id' : 'ngs_deal_id')
const waarde = (w: Waarbij) => ('opdracht_id' in w ? w.opdracht_id : w.ngs_deal_id)

export function waarbijVan(b: Record<string, unknown>): Waarbij {
  if (typeof b.opdracht_id === 'string' && UUID.test(b.opdracht_id)) return { opdracht_id: b.opdracht_id }
  if (typeof b.ngs_deal_id === 'string' && UUID.test(b.ngs_deal_id)) return { ngs_deal_id: b.ngs_deal_id }
  throw new DoorverwijzingFout('Kaart of deal niet gevonden.', 404)
}

export async function leesDoorverwijzing(admin: Admin, w: Waarbij): Promise<DoorverwijzingRij | null> {
  const { data, error } = await admin.from('doorverwijzingen').select('id, door_client_id, door_naam, cadeau_taak_id, cadeau_op').eq(kolom(w), waarde(w)).maybeSingle()
  nietTeLezen(error)
  if (!data) return null
  const r = data as Omit<DoorverwijzingRij, 'door_klant'>
  let klant: string | null = null
  if (r.door_client_id) {
    const k = rijOfFout(await admin.from('clients').select('company_name').eq('id', r.door_client_id).maybeSingle())
    klant = (k as { company_name?: string } | null)?.company_name ?? null
  }
  return { ...r, door_klant: klant }
}

/** Wie ons aanraadde bewaren (of aanpassen). Een al gemaakte cadeautaak blijft. */
export async function zetDoorverwijzing(admin: Admin, w: Waarbij, b: Record<string, unknown>, door: string | null): Promise<void> {
  const c = controleerDoorverwijzing(b)
  if (!c.ok) throw new DoorverwijzingFout(c.fout)
  const al = rijOfFout(await admin.from('doorverwijzingen').select('id').eq(kolom(w), waarde(w)).maybeSingle())
  const nu = new Date().toISOString()
  const r = al
    ? await admin.from('doorverwijzingen').update({ ...c.waarde, updated_at: nu }).eq('id', (al as { id: string }).id)
    : await admin.from('doorverwijzingen').insert({ ...w, ...c.waarde, created_by: door })
  if (r.error) throw new Error(/doorverwijzingen|Could not find/.test(r.error.message) ? 'Doorverwijzingen bewaren kan pas na de update van de databank.' : r.error.message)
}

type Doel = { rij: { id: string; door_client_id: string | null; door_naam: string | null; cadeau_taak_id: string | null }; bron: string | null; verantwoordelijke: string | null; nieuweKlant: string; lijst: LijstSoort; clientId: string | null }

/**
 * Na een handtekening (contract getekend of auditrapport getekend): de cadeautaak
 * voor elke doorverwijzing die erbij hoort en nog geen taak heeft. Faalt nooit
 * luid: de handtekening staat al vast.
 */
export async function cadeauNaTekenen(admin: Admin, o: { contractId?: string | null; ngsDealId?: string | null; opdrachtId?: string | null }): Promise<number> {
  const opdrachten = new Set<string>(), deals = new Set<string>()
  if (o.opdrachtId && UUID.test(o.opdrachtId)) opdrachten.add(o.opdrachtId)
  if (o.ngsDealId && UUID.test(o.ngsDealId)) deals.add(o.ngsDealId)
  if (o.contractId && UUID.test(o.contractId)) {
    const [{ data: kaarten }, { data: c }] = await Promise.all([
      admin.from('opdrachten').select('id').eq('contract_id', o.contractId),
      admin.from('contracts').select('ngs_deal_id').eq('id', o.contractId).maybeSingle(),
    ])
    for (const k of (kaarten ?? []) as { id: string }[]) opdrachten.add(k.id)
    const d = (c as { ngs_deal_id?: string | null } | null)?.ngs_deal_id
    if (d) deals.add(d)
  }
  if (!opdrachten.size && !deals.size) return 0
  const [r1, r2] = await Promise.all([
    opdrachten.size ? admin.from('doorverwijzingen').select('id, opdracht_id, door_client_id, door_naam, cadeau_taak_id').in('opdracht_id', [...opdrachten]).is('cadeau_taak_id', null) : { data: [] },
    deals.size ? admin.from('doorverwijzingen').select('id, ngs_deal_id, door_client_id, door_naam, cadeau_taak_id').in('ngs_deal_id', [...deals]).is('cadeau_taak_id', null) : { data: [] },
  ])
  const doelen: Doel[] = []
  for (const r of ((r1.data ?? []) as { id: string; opdracht_id: string; door_client_id: string | null; door_naam: string | null; cadeau_taak_id: string | null }[])) {
    const { data: k } = await admin.from('opdrachten').select('bron, verantwoordelijke, client_id, klant_vrij, titel, merk').eq('id', r.opdracht_id).maybeSingle()
    if (!k) continue
    const kaart = k as { bron: string | null; verantwoordelijke: string | null; client_id: string | null; klant_vrij: string | null; titel: string | null; merk: string | null }
    let naam = kaart.klant_vrij ?? kaart.titel ?? 'De nieuwe klant'
    if (kaart.client_id) { const { data: c } = await admin.from('clients').select('company_name').eq('id', kaart.client_id).maybeSingle(); naam = (c as { company_name?: string } | null)?.company_name ?? naam }
    doelen.push({ rij: r, bron: kaart.bron, verantwoordelijke: kaart.verantwoordelijke, nieuweKlant: naam, lijst: kaart.merk === 'nextgensolutions' ? 'nextgensolutions' : 'nextgenmedia', clientId: kaart.client_id })
  }
  for (const r of ((r2.data ?? []) as { id: string; ngs_deal_id: string; door_client_id: string | null; door_naam: string | null; cadeau_taak_id: string | null }[])) {
    const { data: d } = await admin.from('ngs_deals').select('bron, verantwoordelijke, bedrijf, client_id').eq('id', r.ngs_deal_id).maybeSingle()
    if (!d) continue
    const deal = d as { bron: string | null; verantwoordelijke: string | null; bedrijf: string; client_id: string | null }
    doelen.push({ rij: r, bron: deal.bron, verantwoordelijke: deal.verantwoordelijke, nieuweKlant: deal.bedrijf, lijst: 'nextgensolutions', clientId: deal.client_id })
  }
  const lopend = doelen.filter((x) => isDoorverwezen(x.bron))
  if (!lopend.length) return 0
  const [{ data: inst }, personen] = await Promise.all([
    admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle(),
    appPersonen(admin).catch(() => []), // deze ronde komt maar één keer: dan liever een taak zonder iemand erop dan geen
  ])
  const dagen = leesWerking((inst as { value?: unknown } | null)?.value).klantcontact.cadeau_dagen
  let n = 0
  for (const x of lopend) {
    let door = x.rij.door_naam
    if (x.rij.door_client_id) { const { data: c } = await admin.from('clients').select('company_name, contact_name').eq('id', x.rij.door_client_id).maybeSingle(); const k = c as { company_name?: string; contact_name?: string | null } | null; door = k ? (k.contact_name ? `${k.contact_name} (${k.company_name})` : k.company_name ?? door) : door }
    if (!door) continue
    const t = cadeauTaak({ door, nieuweKlant: x.nieuweKlant, getekendOp: new Date().toISOString() })
    const wie = kiesPersoon(personen, { naam: x.verantwoordelijke })
    try {
      const id = await maakAppTaak(admin, {
        bron_ref: `doorverwijzing-cadeau:${x.rij.id}`, titel: t.titel, beschrijving: t.beschrijving, deadline: cadeauDeadline(vandaagBrussel(), dagen),
        lijst: x.lijst, toegewezen: wie ? [wie] : [], client_id: x.rij.door_client_id ?? x.clientId, gemaakt_door: 'De app',
      })
      await admin.from('doorverwijzingen').update({ cadeau_taak_id: id, cadeau_op: new Date().toISOString() }).eq('id', x.rij.id).is('cadeau_taak_id', null)
      n++
    } catch (e) { console.warn('[doorverwijzing] cadeautaak mislukt:', e instanceof Error ? e.message : e) }
  }
  return n
}
