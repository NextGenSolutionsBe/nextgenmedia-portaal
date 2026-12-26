// Een lijst uit de agenda aan een afspraak of shoot hangen (3 dec 2026): enkel
// een bestaande lijst die niet in de prullenbak staat. Leeg = geen lijst.

import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { rijOfFout } from '@/lib/leesfout'
import { isUuid } from './model'

type Admin = ReturnType<typeof createAdminSupabaseClient>

/** Niet te lezen is een fout, nooit "bestaat niet": anders raakt de gekozen lijst stil kwijt. */
export async function agLijstUit(admin: Admin, v: unknown): Promise<{ ok: true; id: string | null } | { ok: false; fout: string }> {
  if (v === null || v === undefined || v === '') return { ok: true, id: null }
  if (!isUuid(v)) return { ok: false, fout: 'Ongeldige lijst.' }
  const lijst = rijOfFout(await admin.from('ag_lijsten').select('id').eq('id', v).is('verwijderd_op', null).maybeSingle())
  return lijst ? { ok: true, id: v } : { ok: false, fout: 'Deze lijst bestaat niet (meer). Kies een andere.' }
}

/** Het pad van een lijst zoals in de boom (bovenste map eerst): "Metaalwerken Bartels › Taken". */
export async function lijstPad(admin: Admin, id: string | null): Promise<{ id: string; pad: string[] } | null> {
  if (!id || !isUuid(id)) return null
  const l = rijOfFout(await admin.from('ag_lijsten').select('id, naam, map_id, space_id').eq('id', id).is('verwijderd_op', null).maybeSingle())
  if (!l) return null
  const pad: string[] = []
  let mapId = (l as { map_id: string | null }).map_id
  for (let n = 0; mapId && n < 6; n++) {
    const { data: m } = await admin.from('ag_mappen').select('naam, parent_id').eq('id', mapId).maybeSingle()
    if (!m) break
    pad.unshift(String((m as { naam: string }).naam ?? '').trim())
    mapId = (m as { parent_id: string | null }).parent_id
  }
  const naam = String((l as { naam: string }).naam ?? '').trim()
  if (naam && naam.toLowerCase() !== 'list') pad.push(naam)
  return { id, pad: pad.filter(Boolean) }
}
