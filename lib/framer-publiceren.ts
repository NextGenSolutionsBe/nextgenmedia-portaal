// Publiceren van de werkkopie naar Framer: bestaande items wegschrijven en elke rij
// afronden. Los van framer-api en Supabase, zodat het te testen is (tests/cms-publiceren.test.ts).

import type { SupabaseClient } from '@supabase/supabase-js'
import { buildFieldDataInput, leeggemaakt, type FramerField, type VeldWaarden } from '@/lib/framer-velden'

export type PushItem = { framerItemId: string | null; slug: string; values: VeldWaarden }

/** Wat er per veld verstuurd werd (type + waarde), voor in een foutmelding. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const beschrijfVelden = (fields: FramerField[], fd: Record<string, any>): string => Object.entries(fd)
  .map(([k, val]) => { const f = fields.find((x) => x.id === k); return `${f?.name ?? k}(${val?.type})=${typeof val?.value === 'object' ? JSON.stringify(val.value) : String(val?.value)}` })
  .join(', ')

/**
 * Bestaande items bijwerken via addItems MÉT id (bewezen schrijfweg: probe toont dat
 * addItems met de {type,value}-vorm persistent + niet-draft is). Fallback per item via
 * item.setAttributes() als addItems-met-id faalt.
 *
 * Weigert Framer een leeggemaakt veld (bv. een verplichte foto), dan gaat de rest van het
 * item wel door. Geeft per item-id de namen terug van de velden die niet leeg raakten.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function schrijfUpdates(col: any, fields: FramerField[], updates: PushItem[]): Promise<Record<string, string[]>> {
  const nietLeeg: Record<string, string[]> = {}
  const invoer = (u: PushItem, metLeegmaken: boolean) => ({ slug: u.slug || undefined, fieldData: buildFieldDataInput(fields, u.values, { metLeegmaken }) })
  try {
    await col.addItems?.(updates.map((u) => ({ id: u.framerItemId as string, ...invoer(u, true) })))
  } catch (addErr) {
    const existing = (await col.getItems?.()) ?? []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const byId = new Map((existing as any[]).map((it) => [String(it.id ?? it.nodeId), it]))
    for (const u of updates) {
      const obj = byId.get(String(u.framerItemId))
      if (!obj?.setAttributes) throw new Error(`${addErr instanceof Error ? addErr.message : 'schrijffout'} — verstuurd: ${beschrijfVelden(fields, invoer(u, true).fieldData)}`)
      try {
        await obj.setAttributes(invoer(u, true))
      } catch (e) {
        const leeg = leeggemaakt(fields, u.values)
        if (leeg.length === 0) throw e
        await obj.setAttributes(invoer(u, false))
        nietLeeg[String(u.framerItemId)] = leeg
      }
    }
  }
  return nietLeeg
}

export type GepubliceerdeRij = { id: string; framer_item_id: string | null; slug: string | null; field_data?: unknown; updated_at: string }

/**
 * Een doorgeschreven rij afronden. Ze wordt enkel 'synced' als er sinds het lezen niets
 * aan veranderde: bewaart of verwijdert de klant ze terwijl het publiceren loopt, dan
 * blijft die wijziging openstaan voor de volgende keer.
 *
 * Een leeggemaakt veld (null) ging nu leeg door en wordt gewoon leeg (''): anders wist een
 * latere titelwijziging ook een foto die intussen rechtstreeks in Framer gezet werd.
 *
 * `updated_at` gaat terug zoals de databank het gaf; via Date vallen de microseconden weg.
 *
 * Geeft `true` als de klant een nieuw item intussen verwijderde: de rij is er niet meer,
 * maar het item staat wel al in Framer. Is niet bevestigd dat het nummer van een nieuw item
 * bewaard is, dan een fout: bleef de rij nieuw, dan kwam het er de volgende keer nog eens bij.
 *
 * `status` 'dirty': Framer gaf een fout, maar het item staat er. Het nummer is dan bewaard en
 * de volgende keer wordt het bijgewerkt.
 */
export async function rondRijAf(admin: SupabaseClient, row: GepubliceerdeRij, slug: string, nieuwId: string | undefined, status: 'synced' | 'dirty' = 'synced'): Promise<boolean> {
  const patch: Record<string, unknown> = { status }
  if (!row.framer_item_id && nieuwId) patch.framer_item_id = nieuwId
  if (!row.slug) patch.slug = slug
  const waarden = Object.entries((row.field_data ?? {}) as Record<string, unknown>)
  if (waarden.some(([, w]) => w === null)) patch.field_data = Object.fromEntries(waarden.map(([k, w]) => [k, w ?? '']))
  const { data } = await admin.from('cms_items').update(patch).eq('id', row.id).eq('updated_at', row.updated_at).select('id')
  if (data?.length) return false

  if (!row.slug) await admin.from('cms_items').update({ slug }).eq('id', row.id).or('slug.is.null,slug.eq.""')
  if (!row.framer_item_id && nieuwId) {
    const { error: idFout } = await admin.from('cms_items').update({ framer_item_id: nieuwId }).eq('id', row.id).is('framer_item_id', null)
    if (idFout) throw new Error(idFout.message)
    // Het item staat nu in Framer: de volgende keer bijwerken, niet nog eens toevoegen.
    await admin.from('cms_items').update({ status: 'dirty' }).eq('id', row.id).eq('status', 'new')
    const { data: nogDaar, error } = await admin.from('cms_items').select('id, framer_item_id').eq('id', row.id)
    if (error) throw new Error(error.message)
    // Staat er een ander nummer op de rij, dan zette een andere publicatie het item net al op de website: dit is er een te veel.
    if (nogDaar?.length && nogDaar[0].framer_item_id !== nieuwId) throw new Error('Dit item staat al op de website.')
    return !nogDaar?.length
  }
  return false
}
