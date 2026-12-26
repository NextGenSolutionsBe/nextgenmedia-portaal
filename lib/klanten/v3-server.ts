import 'server-only'
import { leesWerking, type WerkingInstellingen } from '@/lib/werking/instellingen'
import { maakAppTaak, appPersonen, kiesPersoon, appTaakUrl } from '@/lib/agenda/app-taken-server'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { stopperVan, zelfdePersoon, gunstenDitKwartaal, controleerGunst, controleerStop, isOnbetaald, dagenTeLaat, type Gunst, type Tak } from './v3'

/**
 * Klanten en betalingen (werking versie 3, fase 8): gunsten, een klant stoppen
 * per tak, en onbetaalde facturen doorgeven aan Solutions. Nooit een mail;
 * werk stoppen beslissen de vennoten zelf, de app doet dat niet.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any
export class KlantFout extends Error { constructor(m: string, public status = 400) { super(m) } }

const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
/** Hier staat wie een klant mag stoppen en hoeveel gunsten er mogen: niet te lezen is een fout, nooit de beginwaarden. */
export async function werking(admin: Admin): Promise<WerkingInstellingen> {
  return leesWerking(rijOfFout<{ value: unknown } | null>(await admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle())?.value)
}

// ── Gunsten ─────────────────────────────────────────────────────────────────

export async function gunsten(admin: Admin, clientId: string): Promise<Gunst[]> {
  const r = await admin.from('klant_gunsten').select('id, wat, normaal_bedrag, op, door').eq('client_id', clientId).order('op', { ascending: false }).limit(50)
  stopBijLeesfout(r)
  return (r.data ?? []) as Gunst[]
}

/**
 * Een gunst geven. Staat er dit kwartaal al het maximum bij deze klant, dan
 * eerst een waarschuwing (409); met `bevestigd` gaat het toch door.
 */
export async function geefGunst(admin: Admin, clientId: string, v: { wat?: unknown; normaal_bedrag?: unknown; bevestigd?: unknown }, door: string | null): Promise<Gunst> {
  const c = controleerGunst(v)
  if (!c.ok) throw new KlantFout(c.fout)
  const [w, lijst] = await Promise.all([werking(admin), gunsten(admin, clientId)])
  const dit = gunstenDitKwartaal(lijst, vandaag())
  if (dit.length >= w.klanten.gunsten_per_kwartaal && v.bevestigd !== true) {
    throw new KlantFout(`Deze klant kreeg dit kwartaal al ${dit.length === 1 ? 'een gunst' : `${dit.length} gunsten`} (${dit.map((g) => g.wat).join(', ')}). Toch geven?`, 409)
  }
  const { data, error } = await admin.from('klant_gunsten').insert({ client_id: clientId, wat: c.wat, normaal_bedrag: c.normaal_bedrag, door }).select('id, wat, normaal_bedrag, op, door').single()
  if (error) throw new KlantFout(error.message, 500)
  return data as Gunst
}

// ── Klant stoppen of weigeren, per tak ──────────────────────────────────────

export type Stop = { id: string; bedrijf: Tak; soort: 'gestopt' | 'geweigerd'; reden: string; door: string | null; op: string; teruggezet_op: string | null }

export async function stops(admin: Admin, clientId: string): Promise<Stop[]> {
  const { data, error } = await admin.from('klant_stops').select('id, bedrijf, soort, reden, door, op, teruggezet_op').eq('client_id', clientId).order('op', { ascending: false })
  stopBijLeesfout({ error })
  return (data ?? []) as Stop[]
}

/** Wie iets stopt: `naam` komt in de geschiedenis, `magNaam` (zie vasteNaam) beslist of het mag. */
type Stopper = { naam: string | null; email: string | null; magNaam: string | null }

/** Wie mag stoppen bij elke tak, en mag ik dat. Geef de vaste naam mee, nooit de naam die iemand zelf koos. */
export async function stopRechten(admin: Admin, ikNaam: string | null): Promise<Record<Tak, { wie: string; mag: boolean }>> {
  const w = await werking(admin)
  const r = (t: Tak) => { const wie = stopperVan(w, t); return { wie, mag: zelfdePersoon(wie, ikNaam) } }
  return { nextgenmedia: r('nextgenmedia'), nextgensolutions: r('nextgensolutions') }
}

export async function stopKlant(admin: Admin, clientId: string, v: { tak?: unknown; soort?: unknown; reden?: unknown }, ik: Stopper): Promise<Stop> {
  const c = controleerStop(v)
  if (!c.ok) throw new KlantFout(c.fout)
  const rechten = await stopRechten(admin, ik.magNaam)
  if (!rechten[c.tak].mag) throw new KlantFout(`Enkel ${rechten[c.tak].wie || 'de verantwoordelijke van die tak'} kan een klant van ${c.tak === 'nextgenmedia' ? 'Media' : 'Solutions'} stoppen.`, 403)
  const open = (await stops(admin, clientId)).find((s) => s.bedrijf === c.tak && !s.teruggezet_op)
  if (open) throw new KlantFout('Deze klant staat bij die tak al op gestopt of geweigerd.', 409)
  const { data, error } = await admin.from('klant_stops').insert({ client_id: clientId, bedrijf: c.tak, soort: c.soort, reden: c.reden, door: ik.naam ?? ik.email }).select('id, bedrijf, soort, reden, door, op, teruggezet_op').single()
  if (error) throw new KlantFout(error.message, 500)
  return data as Stop
}

export async function stopTerugzetten(admin: Admin, clientId: string, stopId: string, ik: Stopper): Promise<void> {
  const s = (await stops(admin, clientId)).find((x) => x.id === stopId)
  if (!s) throw new KlantFout('Niet gevonden.', 404)
  const rechten = await stopRechten(admin, ik.magNaam)
  if (!rechten[s.bedrijf].mag) throw new KlantFout(`Enkel ${rechten[s.bedrijf].wie || 'de verantwoordelijke van die tak'} kan dit terugzetten.`, 403)
  const { error } = await admin.from('klant_stops').update({ teruggezet_op: new Date().toISOString(), teruggezet_door: ik.naam ?? ik.email }).eq('id', stopId).is('teruggezet_op', null)
  if (error) throw new Error(error.message)
}

// ── Onbetaalde facturen ─────────────────────────────────────────────────────

export type Onbetaald = { id: string; nummer: string | null; client_id: string | null; klant: string | null; bedrijf: string | null; due_date: string; te_laat: number; bedrag: number | null; doorgegeven_op: string | null; taak_url: string | null }

export async function onbetaaldeFacturen(admin: Admin): Promise<Onbetaald[]> {
  const dag = vandaag()
  const { data, error } = await admin.from('invoices').select('id, extern_factuurnummer, client_id, bedrijf, due_date, status, betaalstatus, amount_incl, clients(company_name)')
    .eq('status', 'verstuurd').or('betaalstatus.is.null,betaalstatus.neq.betaald').lt('due_date', dag).order('due_date').limit(300)
  if (error) return []
  return mapOnbetaald(admin, data ?? [], dag)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function mapOnbetaald(admin: Admin, rijen: any[], dag: string): Promise<Onbetaald[]> {
  const lijst = rijen.filter((f) => isOnbetaald(f, dag))
  if (!lijst.length) return []
  const { data: opv } = await admin.from('factuur_opvolging').select('invoice_id, doorgegeven_op, ag_item_id').in('invoice_id', lijst.map((f) => f.id))
  const door = new Map(((opv ?? []) as { invoice_id: string; doorgegeven_op: string | null; ag_item_id: string | null }[]).map((o) => [o.invoice_id, o]))
  return lijst.map((f) => ({
    id: f.id, nummer: f.extern_factuurnummer ?? null, client_id: f.client_id, klant: f.clients?.company_name ?? null,
    bedrijf: f.bedrijf ?? null, due_date: String(f.due_date).slice(0, 10), te_laat: dagenTeLaat(String(f.due_date), dag),
    bedrag: f.amount_incl === null || f.amount_incl === undefined ? null : Number(f.amount_incl),
    doorgegeven_op: door.get(f.id)?.doorgegeven_op ?? null, taak_url: door.get(f.id)?.ag_item_id ? appTaakUrl(door.get(f.id)!.ag_item_id!) : null,
  }))
}

/** Bij Solutions: de verantwoordelijke van Solutions krijgt een taak in de Agenda. Twee klikken = één taak. */
export async function doorgevenAanSolutions(admin: Admin, invoiceId: string, ik: { naam: string | null; email: string | null }): Promise<{ taak_url: string }> {
  const f = (await onbetaaldeFacturen(admin)).find((x) => x.id === invoiceId)
  if (!f) throw new KlantFout('Deze factuur staat niet (meer) als onbetaald.', 404)
  if (f.bedrijf !== 'nextgensolutions') throw new KlantFout('Enkel facturen van NextGenSolutions geef je door. Die van Media volg je zelf op.')
  const w = await werking(admin)
  const personen = await appPersonen(admin)
  const wie = kiesPersoon(personen, { naam: w.domeinen.solutions })
  const deadline = vandaag()
  const itemId = await maakAppTaak(admin, {
    bron_ref: `onbetaald:${invoiceId}`,
    titel: `Onbetaalde factuur opvolgen – ${f.klant ?? 'klant'}`,
    beschrijving: `Factuur ${f.nummer ?? ''} van ${f.klant ?? 'de klant'} is ${f.te_laat} dag${f.te_laat === 1 ? '' : 'en'} over de betaaltermijn (vervaldag ${f.due_date})${f.bedrag !== null ? `, € ${f.bedrag.toFixed(2).replace('.', ',')}` : ''}.\nDoorgegeven door ${ik.naam ?? ik.email ?? 'iemand van het team'}. Werk stoppen beslissen we zelf.`,
    deadline, lijst: 'nextgensolutions', toegewezen: wie ? [wie] : [], client_id: f.client_id, gemaakt_door: ik.email ?? 'De app',
  })
  await admin.from('factuur_opvolging').upsert({ invoice_id: invoiceId, doorgegeven_op: new Date().toISOString(), doorgegeven_door: ik.naam ?? ik.email, ag_item_id: itemId }, { onConflict: 'invoice_id' })
  return { taak_url: appTaakUrl(itemId) }
}
