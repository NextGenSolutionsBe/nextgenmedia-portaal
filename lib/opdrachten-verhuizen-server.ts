import 'server-only'
import { stopBijLeesfout } from './leesfout'

/**
 * Wat bij het samenvoegen én bij het verwijderen van een kaart op dezelfde manier naar een
 * andere kaart verhuist. Gebruikt door opdrachten-dubbel-server.ts en opdrachten-verwijderen-server.ts.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any
export const GEEN_TABEL = /does not exist|Could not find/i

/** De agendataken van een kaart: hun beschrijving linkt naar die kaart. Lezen vóór de taken verhuizen; lukt dat niet, dan een fout. */
export async function agendaTakenVan(admin: Admin, kaartId: string): Promise<string[]> {
  const { data, error } = await admin.from('opdracht_taken').select('ag_item_id').eq('opdracht_id', kaartId)
  stopBijLeesfout({ error })
  return ((data ?? []) as { ag_item_id: string | null }[]).map((t) => t.ag_item_id).filter((x): x is string => !!x)
}

/**
 * De link in die agendataken wijst voortaan naar de andere kaart (enkel het id, de rest blijft). Vóór de taken
 * verhuizen: lukt het niet, dan stopt het hier, en een nieuwe poging vindt ze nog bij deze kaart.
 */
export async function linkAgendaTaken(admin: Admin, agItems: string[], van: string, naar: string): Promise<void> {
  if (!agItems.length) return
  const { data: items, error } = await admin.from('ag_items').select('id, beschrijving, beschrijving_json').in('id', agItems)
  stopBijLeesfout({ error })
  for (const it of (items ?? []) as { id: string; beschrijving: string | null; beschrijving_json: unknown }[]) {
    const tekst = it.beschrijving ?? ''
    const json = it.beschrijving_json == null ? null : JSON.stringify(it.beschrijving_json)
    if (!tekst.includes(van) && !(json ?? '').includes(van)) continue
    const upd: Record<string, unknown> = {}
    if (tekst.includes(van)) upd.beschrijving = tekst.split(van).join(naar)
    if (json && json.includes(van)) upd.beschrijving_json = JSON.parse(json.split(van).join(naar))
    const { error: fout } = await admin.from('ag_items').update(upd).eq('id', it.id)
    if (fout) throw new Error(`ag_items: ${fout.message}`)
  }
}

/** "Opgevolgd" in de mail-opvolging: per kaart en sleutel één rij. Wat de andere kaart al heeft, staat er al. */
export async function verhuisAfgehandeld(admin: Admin, van: string, naar: string): Promise<void> {
  const { data: alB } = await admin.from('mail_opvolging_afgehandeld').select('sleutel').eq('opdracht_id', naar)
  const al = ((alB ?? []) as { sleutel: string }[]).map((r) => r.sleutel)
  let q = admin.from('mail_opvolging_afgehandeld').update({ opdracht_id: naar }).eq('opdracht_id', van)
  if (al.length) q = q.not('sleutel', 'in', `(${al.map((s) => `"${s.replace(/"/g, '')}"`).join(',')})`)
  const { error } = await q
  if (error && !GEEN_TABEL.test(String(error.message))) throw new Error(`mail_opvolging_afgehandeld: ${error.message}`)
}
