import 'server-only'
import { lijstOfFout, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'
import { samenIds, samenObject } from '@/lib/samen-wijzigen'
import { controleerFaseKleuren, controleerLabel, controleerTypeKleuren, controleerWeergave, geldigeLabelIds, leegStijl, stijlUitRij, type ContentLabel, type KalenderStijl } from './kalender-stijl'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

/**
 * Labels en weergave (fase-, type- en kanaalkleuren, eigen namen, kleur van de vakjes) van één klantkalender. De oproeper heeft de toegang tot
 * die klant al gecontroleerd (portaal: geresolveerde clientId; admin: staff).
 * Vóór de migratie (tabellen ontbreken) is alles gewoon leeg.
 */

export class StijlFout extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

const MIST = /content_labels|content_kalender_stijl|labels|does not exist|could not find/i

/** De weergave van deze kalender. select('*'): kolommen die nog ontbreken (vóór de migratie) zijn gewoon leeg. */
async function leesKleuren(admin: Admin, clientId: string): Promise<Record<string, unknown> | null> {
  return (rijOfFout(await admin.from('content_kalender_stijl').select('*').eq('client_id', clientId).maybeSingle()) as Record<string, unknown> | null) ?? null
}

/** Kolommen van de weergave die (nog) niet bestaan: dan een duidelijke melding. */
const MIST_WEERGAVE = /type_kleuren|type_namen|kanaal_kleuren|kanaal_namen|blok_kleur|een_kleur/i

/**
 * Jouw wijziging op wat er nu bewaard is. Het venster stuurt mee wat het toonde (`gezien`): enkel wat jij aanpaste telt,
 * dus een kleur of naam die de klant of een collega intussen koos, blijft.
 */
async function opNu(admin: Admin, clientId: string, b: Record<string, unknown>, gezien: unknown): Promise<Record<string, unknown>> {
  if (!gezien || typeof gezien !== 'object') return b
  const nu = stijlUitRij(rijOfFout(await admin.from('content_kalender_stijl').select('*').eq('client_id', clientId).maybeSingle()))
  const uit = { ...b }
  for (const k of ['faseKleuren', 'typeKleuren', 'typeNamen', 'kanaalKleuren', 'kanaalNamen'] as const) {
    const van = (gezien as Record<string, unknown>)[k]
    if (k in b && van && typeof van === 'object') uit[k] = samenObject(nu[k] as Record<string, string>, van as Record<string, string>, (b[k] ?? {}) as Record<string, string>)
  }
  return uit
}

export async function leesKalenderStijl(admin: Admin, clientId: string): Promise<KalenderStijl> {
  const [l, s] = await Promise.all([
    admin.from('content_labels').select('id, naam, kleur').eq('client_id', clientId).order('naam'),
    leesKleuren(admin, clientId),
  ])
  if (l.error && MIST.test(l.error.message)) return leegStijl
  stopBijLeesfout(l)
  return {
    labels: ((l.data ?? []) as ContentLabel[]).map((x) => ({ id: x.id, naam: x.naam, kleur: x.kleur })),
    ...stijlUitRij(s),
  }
}

/** De stijl na een wijziging. Die staat er dan al: is hij even niet te lezen, dan houdt het scherm wat het toont. */
const naBewaren = (admin: Admin, clientId: string): Promise<KalenderStijl | undefined> => leesKalenderStijl(admin, clientId).catch(() => undefined)

export async function maakLabel(admin: Admin, clientId: string, b: { naam?: unknown; kleur?: unknown }, door: string | null): Promise<KalenderStijl | undefined> {
  const c = controleerLabel(b)
  if ('fout' in c) throw new StijlFout(c.fout)
  const tel = await admin.from('content_labels').select('id', { count: 'exact', head: true }).eq('client_id', clientId)
  stopBijLeesfout(tel)
  if ((tel.count ?? 0) >= 40) throw new StijlFout('Er zijn al 40 labels. Verwijder er eerst een.')
  const { error } = await admin.from('content_labels').insert({ client_id: clientId, ...c.label, created_by: door })
  if (error) {
    if (/duplicate|unique/i.test(error.message)) throw new StijlFout('Dat label bestaat al.')
    throw new Error(error.message)
  }
  return naBewaren(admin, clientId)
}

/** Naam en kleur van een label. Met `gezien` (het label zoals het venster het toonde) verandert enkel wat je aanpaste. */
export async function wijzigLabel(admin: Admin, clientId: string, id: string, b: { naam?: unknown; kleur?: unknown; gezien?: unknown }): Promise<KalenderStijl | undefined> {
  const c = controleerLabel(b)
  if ('fout' in c) throw new StijlFout(c.fout)
  const gewijzigd = b.gezien && typeof b.gezien === 'object' ? enkelGewijzigd(c.label, b.gezien) : c.label
  if (!Object.keys(gewijzigd).length) return leesKalenderStijl(admin, clientId)
  const { data, error } = await admin.from('content_labels').update(gewijzigd).eq('id', id).eq('client_id', clientId).select('id')
  if (error) {
    if (/duplicate|unique/i.test(error.message)) throw new StijlFout('Dat label bestaat al.')
    throw new Error(error.message)
  }
  if (!(data ?? []).length) throw new StijlFout('Label niet gevonden.', 404)
  return naBewaren(admin, clientId)
}

/** Label weg: ook van de posts waar het op stond. De posts zelf veranderen niet. */
export async function verwijderLabel(admin: Admin, clientId: string, id: string): Promise<KalenderStijl | undefined> {
  const met = await lijstOfFout(admin.from('social_content_items').select('id, labels').eq('client_id', clientId).contains('labels', [id])) as { id: string; labels: string[] }[]
  for (const it of met) {
    await admin.from('social_content_items').update({ labels: (it.labels ?? []).filter((x) => x !== id) }).eq('id', it.id).eq('client_id', clientId)
  }
  const { error } = await admin.from('content_labels').delete().eq('id', id).eq('client_id', clientId)
  if (error) throw new Error(error.message)
  return naBewaren(admin, clientId)
}

export async function zetFaseKleuren(admin: Admin, clientId: string, kleuren: unknown, door: string | null, gezien?: unknown): Promise<KalenderStijl | undefined> {
  const k = controleerFaseKleuren((await opNu(admin, clientId, { faseKleuren: kleuren }, gezien && { faseKleuren: gezien })).faseKleuren)
  const { error } = await admin.from('content_kalender_stijl').upsert({ client_id: clientId, fase_kleuren: k, updated_at: new Date().toISOString(), updated_by: door }, { onConflict: 'client_id' })
  if (error) throw new Error(error.message)
  return naBewaren(admin, clientId)
}

/** Een kleur per soort post (post, reel, story, carrousel). De fasekleuren blijven zoals ze zijn. */
export async function zetTypeKleuren(admin: Admin, clientId: string, kleuren: unknown, door: string | null): Promise<KalenderStijl | undefined> {
  const k = controleerTypeKleuren(kleuren)
  const { error } = await admin.from('content_kalender_stijl').upsert({ client_id: clientId, type_kleuren: k, updated_at: new Date().toISOString(), updated_by: door }, { onConflict: 'client_id' })
  if (error) {
    if (/type_kleuren/i.test(error.message)) throw new StijlFout('Kleuren per type zijn nog niet beschikbaar. Probeer het straks opnieuw.', 503)
    throw new Error(error.message)
  }
  return naBewaren(admin, clientId)
}

/**
 * De weergave aanpassen: eigen namen en kleuren per type en kanaal, en waarop
 * de vakjes hun kleur krijgen. Enkel de velden die meekomen; de rest blijft.
 */
export async function zetWeergave(admin: Admin, clientId: string, b: Record<string, unknown>, door: string | null): Promise<KalenderStijl | undefined> {
  const c = controleerWeergave(await opNu(admin, clientId, b, b.gezien))
  if ('fout' in c) throw new StijlFout(c.fout)
  const { error } = await admin.from('content_kalender_stijl').upsert({ client_id: clientId, ...c.kolommen, updated_at: new Date().toISOString(), updated_by: door }, { onConflict: 'client_id' })
  if (error) {
    if (MIST_WEERGAVE.test(error.message)) throw new StijlFout('Deze instelling is nog niet beschikbaar. Probeer het straks opnieuw.', 503)
    throw new Error(error.message)
  }
  return naBewaren(admin, clientId)
}

/**
 * De labels van één post zetten (enkel labels van deze klant). Inhoud en status blijven zoals ze zijn. Met `gezien` (de
 * labels die het venster toonde) komt enkel bij of gaat enkel weg wat je aantikte: klant en team doen dit tegelijk.
 */
export async function zetItemLabels(admin: Admin, clientId: string, itemId: string, ids: unknown, gezien?: unknown): Promise<string[]> {
  const item = rijOfFout(await admin.from('social_content_items').select('id, labels').eq('id', itemId).eq('client_id', clientId).maybeSingle()) as { labels?: string[] | null } | null
  if (!item) throw new StijlFout('Post niet gevonden.', 404)
  const gewenst = Array.isArray(ids) && Array.isArray(gezien) ? samenIds(item.labels ?? [], gezien, ids) : ids
  // Labels niet te lezen is een fout: anders gingen alle labels van de post eraf.
  const l = rijOfFout(await admin.from('content_labels').select('id').eq('client_id', clientId))
  const geldig = geldigeLabelIds(gewenst, new Set(((l ?? []) as { id: string }[]).map((x) => x.id)))
  const { error } = await admin.from('social_content_items').update({ labels: geldig }).eq('id', itemId).eq('client_id', clientId)
  if (error) throw new Error(error.message)
  return geldig
}

/** Eén ingang voor de routes: { actie, ... } → de nieuwe stijl (of de labels van een post). */
export async function stijlActie(admin: Admin, clientId: string, b: Record<string, unknown>, door: string | null): Promise<{ stijl?: KalenderStijl; labels?: string[] }> {
  const id = typeof b.id === 'string' && /^[0-9a-f-]{36}$/i.test(b.id) ? b.id : null
  switch (b.actie) {
    case 'label_maak': return { stijl: await maakLabel(admin, clientId, b, door) }
    case 'label_wijzig': if (!id) throw new StijlFout('Ongeldige vraag.'); return { stijl: await wijzigLabel(admin, clientId, id, b) }
    case 'label_verwijder': if (!id) throw new StijlFout('Ongeldige vraag.'); return { stijl: await verwijderLabel(admin, clientId, id) }
    case 'kleuren': return { stijl: await zetFaseKleuren(admin, clientId, b.kleuren, door, b.gezien) }
    case 'type_kleuren': return { stijl: await zetTypeKleuren(admin, clientId, b.kleuren, door) }
    case 'weergave': return { stijl: await zetWeergave(admin, clientId, b, door) }
    case 'item_labels': {
      const item = typeof b.item === 'string' && /^[0-9a-f-]{36}$/i.test(b.item) ? b.item : null
      if (!item) throw new StijlFout('Ongeldige vraag.')
      return { labels: await zetItemLabels(admin, clientId, item, b.labels, b.gezien) }
    }
    default: throw new StijlFout('Onbekende actie.')
  }
}
