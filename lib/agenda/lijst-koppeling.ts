// Een lijst uit de agenda aan een afspraak of shoot hangen (3 dec 2026): enkel
// een bestaande lijst die niet in de prullenbak staat. Leeg = geen lijst.

import type { createAdminSupabaseClient } from '@/lib/supabase/server'
import { isUuid } from './model'

type Admin = ReturnType<typeof createAdminSupabaseClient>

export async function agLijstUit(admin: Admin, v: unknown): Promise<{ ok: true; id: string | null } | { ok: false; fout: string }> {
  if (v === null || v === undefined || v === '') return { ok: true, id: null }
  if (!isUuid(v)) return { ok: false, fout: 'Ongeldige lijst.' }
  const { data } = await admin.from('ag_lijsten').select('id').eq('id', v).is('verwijderd_op', null).maybeSingle()
  return data ? { ok: true, id: v } : { ok: false, fout: 'Deze lijst bestaat niet (meer). Kies een andere.' }
}
