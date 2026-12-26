import 'server-only'
import { bedrijfVanKaart, kolomInfo, kolomVan, projectNaam } from '@/lib/opdrachten-kanban'
import { voegNotitieToe, type Auteur } from '@/lib/opdrachten-notities'
import { appTaakUrl } from '@/lib/agenda/app-taken-server'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { koppelRegel, koppelSleutel, taakDag, zoekKaarten, type PipelineBedrijf, type PipelineKaart } from './pipeline'

/**
 * Agenda → Pipeline (4 dec 2026), de server. Zie lib/agenda/pipeline.ts.
 * - `kaartVanItem`: bij welke kaart een agendataak hoort (of null).
 * - `kaartenOmTeKoppelen`: lopende kaarten om aan te koppelen, met zoeken.
 * - `koppelItemAanKaart`: de taak wordt een taak van de kaart (`opdracht_taken`
 *   met `ag_item_id`). Hing ze al aan een andere kaart, dan verhuist enkel de
 *   koppeling. Nooit iets verwijderd.
 * Toegang (agenda, Pipeline, vast bedrijf) controleert de route.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

type KaartRij = { id: string; titel: string | null; client_id: string | null; klant_vrij: string | null; diensten: string[] | null; status: string | null; merk: string | null; bedrijf?: string | null; verantwoordelijke: string | null; updated_at: string | null }

const nu = () => new Date().toISOString()
const KAART_VELDEN = 'id, titel, client_id, klant_vrij, diensten, status, merk, bedrijf, verantwoordelijke, updated_at'

/** Media of Solutions voor een taak van de kaart (de tabel kent enkel die twee). */
const takBedrijf = (k: KaartRij): PipelineBedrijf => (bedrijfVanKaart(k) === 'nextgensolutions' ? 'nextgensolutions' : 'nextgenmedia')

async function leesKaarten(admin: Admin, filter: (q: any) => any, limiet: number): Promise<KaartRij[]> { // eslint-disable-line @typescript-eslint/no-explicit-any
  let r = await filter(admin.from('opdrachten').select(KAART_VELDEN)).limit(limiet)
  // Vóór de migratie van bedrijf of verantwoordelijke: zonder die kolommen.
  if (r.error && /bedrijf|verantwoordelijke/.test(r.error.message ?? '')) r = await filter(admin.from('opdrachten').select('id, titel, client_id, klant_vrij, diensten, status, merk, updated_at')).limit(limiet)
  if (r.error) throw new Error(r.error.message)
  return (r.data ?? []) as KaartRij[]
}

/** Klantnamen: voor een paar kaarten op id, voor de hele lijst in één keer (geen lange lijst id's in de vraag). */
async function klantNamen(admin: Admin, ids: string[]): Promise<Map<string, string>> {
  const uniek = [...new Set(ids.filter(Boolean))]
  if (!uniek.length) return new Map()
  const { data } = uniek.length <= 20
    ? await admin.from('clients').select('id, company_name').in('id', uniek)
    : await admin.from('clients').select('id, company_name').limit(5000)
  return new Map(((data ?? []) as { id: string; company_name: string | null }[]).map((c) => [c.id, c.company_name ?? 'Klant']))
}

function naarKaart(k: KaartRij, namen: Map<string, string>): PipelineKaart {
  const klant = k.client_id ? namen.get(k.client_id) ?? null : k.klant_vrij
  return { id: k.id, naam: projectNaam(klant, k.diensten, k.titel), fase: kolomInfo(kolomVan(k.status)).label, bedrijf: takBedrijf(k), verantwoordelijke: k.verantwoordelijke ?? null }
}

/** De kaart waar deze agendataak bij hoort, of null. Lukt het lezen niet, dan een fout: "geen kaart" gaf een tweede. */
export async function kaartVanItem(admin: Admin, itemId: string): Promise<PipelineKaart | null> {
  const data = rijOfFout<{ opdracht_id: string }[] | null>(await admin.from('opdracht_taken').select('opdracht_id').eq('ag_item_id', itemId).order('created_at', { ascending: false }).limit(1))
  const opdrachtId = data?.[0]?.opdracht_id
  if (!opdrachtId) return null
  const [kaart] = await leesKaarten(admin, (q) => q.eq('id', opdrachtId), 1)
  if (!kaart) return null
  return naarKaart(kaart, await klantNamen(admin, [kaart.client_id ?? '']))
}

/** Eén kaart op id, met naam en fase (voor een meeting die aan een kaart hangt). Ook hier: niet gelezen is een fout, niet "geen kaart". */
export async function kaartVanId(admin: Admin, opdrachtId: string | null | undefined): Promise<PipelineKaart | null> {
  if (!opdrachtId) return null
  const [kaart] = await leesKaarten(admin, (q) => q.eq('id', opdrachtId), 1)
  if (!kaart) return null
  return naarKaart(kaart, await klantNamen(admin, [kaart.client_id ?? '']))
}

/**
 * Een meeting uit de Meeting Inplanner aan een kaart hangen (16 dec 2026): de
 * route zet `klant_meetings.project_id`, hier enkel de regels op de kaart(en).
 * Hing ze al aan een andere kaart, dan staat dat ook op die kaart. Nooit iets verwijderd.
 */
export async function meldMeetingOpKaart(admin: Admin, p: { kaartId: string; vorige: string | null; titel: string; startsAt: string; door: Auteur }): Promise<void> {
  const wanneer = new Date(p.startsAt).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const titel = p.titel.trim().slice(0, 200) || 'Meeting'
  const naar = await kaartVanId(admin, p.kaartId).catch(() => null)
  await Promise.all([
    voegNotitieToe(admin, p.kaartId, `Meeting uit de agenda: ${titel}, ${wanneer}`, 'systeem', p.door),
    admin.from('opdrachten').update({ updated_at: nu() }).eq('id', p.kaartId),
    p.vorige && p.vorige !== p.kaartId ? voegNotitieToe(admin, p.vorige, `Meeting verhuisd naar ${naar?.naam ?? 'een andere kaart'}: ${titel}, ${wanneer}`, 'systeem', p.door) : Promise.resolve(null),
  ])
}

/** Lopende kaarten om aan te koppelen (wie aan één bedrijf vastzit: enkel dat bedrijf). */
export async function kaartenOmTeKoppelen(admin: Admin, zoek: string, vast: string | null): Promise<PipelineKaart[]> {
  const rijen = await leesKaarten(admin, (q) => q.order('updated_at', { ascending: false }), 600)
  const zichtbaar = vast ? rijen.filter((k) => bedrijfVanKaart(k) === vast) : rijen
  const namen = await klantNamen(admin, zichtbaar.map((k) => k.client_id ?? ''))
  const metNaam = zichtbaar.map((k) => {
    const kolom = kolomVan(k.status)
    const kaart = naarKaart(k, namen)
    return { kaart, naam: kaart.naam, afgesloten: kolom === 'afgerond' || kolom === 'stopgezet', bijgewerkt: k.updated_at ?? '' }
  })
  return zoekKaarten(metNaam, zoek).map((x) => x.kaart)
}

export type KoppelUitkomst = { kaart: PipelineKaart; herhaald: boolean; verhuisd: boolean }

/** De agendataak wordt een taak van de kaart. Twee keer = één koppeling. */
export async function koppelItemAanKaart(admin: Admin, p: { itemId: string; opdrachtId: string; door: Auteur }): Promise<KoppelUitkomst> {
  const [{ data: itemRij, error: itemFout }, kaarten, { data: wieRijen, error: wieFout }, { data: bestaande, error: alFout }] = await Promise.all([
    admin.from('ag_items').select('id, titel, soort, status, afgerond_op, deadline_op, start_op, client_id, verwijderd_op').eq('id', p.itemId).maybeSingle(),
    leesKaarten(admin, (q) => q.eq('id', p.opdrachtId), 1),
    admin.from('ag_toegewezen').select('persoon_id, ag_personen ( id, naam )').eq('item_id', p.itemId),
    admin.from('opdracht_taken').select('id, opdracht_id').eq('ag_item_id', p.itemId).order('created_at', { ascending: false }).limit(1),
  ])
  // Niet gelezen of ze al aan een kaart hangt: dan niets doen, anders hangt ze straks aan twee kaarten (of staat ze er bij niemand).
  stopBijLeesfout({ error: itemFout }, { error: alFout }, { error: wieFout })
  const item = itemRij as { id: string; titel: string; soort: string | null; status: string; afgerond_op: string | null; deadline_op: string | null; start_op: string | null; client_id: string | null; verwijderd_op: string | null } | null
  if (!item || item.verwijderd_op) throw new Error('Deze taak bestaat niet meer.')
  const kaart = kaarten[0]
  if (!kaart) throw new Error('Die kaart bestaat niet (meer) in de Pipeline.')
  const namen = await klantNamen(admin, [kaart.client_id ?? ''])
  const uit = naarKaart(kaart, namen)
  const al = ((bestaande ?? []) as { id: string; opdracht_id: string }[])[0]
  if (al && al.opdracht_id === kaart.id) return { kaart: uit, herhaald: true, verhuisd: false }

  const regel = koppelRegel(item)
  if (al) {
    // Hing al aan een andere kaart: enkel de koppeling verhuist (de taak zelf blijft zoals ze is).
    const { error } = await admin.from('opdracht_taken').update({ opdracht_id: kaart.id, merk: takBedrijf(kaart), updated_at: nu() }).eq('id', al.id)
    if (error) throw new Error(error.message)
    await Promise.all([
      voegNotitieToe(admin, al.opdracht_id, `Taak verhuisd naar ${uit.naam}: ${item.titel.trim().slice(0, 200)}`, 'systeem', p.door),
      voegNotitieToe(admin, kaart.id, regel, 'systeem', p.door),
      admin.from('opdrachten').update({ updated_at: nu() }).eq('id', kaart.id),
    ])
    return { kaart: uit, herhaald: false, verhuisd: true }
  }

  const wie = ((wieRijen ?? []) as { persoon_id: string; ag_personen: { id: string; naam: string } | { id: string; naam: string }[] | null }[])
    .map((r) => (Array.isArray(r.ag_personen) ? r.ag_personen[0] : r.ag_personen)).filter((x): x is { id: string; naam: string } => !!x)
  const klaar = item.status === 'klaar' || !!item.afgerond_op
  const rij = {
    opdracht_id: kaart.id, aanvraag_sleutel: koppelSleutel(item.id), omschrijving: item.titel.trim().slice(0, 300) || 'Taak',
    deadline: taakDag(item), merk: takBedrijf(kaart),
    clickup_assignee_naam: wie.length ? wie.map((w) => w.naam).join(', ') : null, persoon_id: wie[0]?.id ?? null,
    ag_item_id: item.id, clickup_url: appTaakUrl(item.id), clickup_status: klaar ? 'klaar' : 'open', clickup_status_type: klaar ? 'closed' : 'open',
    afgerond_op: klaar ? item.afgerond_op ?? nu() : null, status_gelezen_op: nu(), sync_status: 'ok',
    created_by: p.door.id, created_by_email: p.door.email,
  }
  const { error } = await admin.from('opdracht_taken').insert(rij)
  if (error) {
    // Net tegelijk gekoppeld (twee klikken): dan is het al gebeurd.
    if (/duplicate|unique|23505/i.test(error.message ?? '')) return { kaart: uit, herhaald: true, verhuisd: false }
    throw new Error(error.message)
  }
  await Promise.all([
    voegNotitieToe(admin, kaart.id, regel, 'systeem', p.door),
    admin.from('opdrachten').update({ updated_at: nu() }).eq('id', kaart.id),
    // De taak krijgt de klant van de kaart als ze er nog geen heeft (label en kleur in de agenda).
    kaart.client_id && !item.client_id
      ? admin.from('ag_items').update({ client_id: kaart.client_id, updated_at: nu() }).eq('id', item.id).is('client_id', null)
      : Promise.resolve(null),
  ])
  return { kaart: uit, herhaald: false, verhuisd: false }
}
