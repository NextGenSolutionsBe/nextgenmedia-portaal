import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { waitUntil } from '@vercel/functions'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { cronToegang } from '@/lib/meetings/cron-toegang'
import { logAudit } from '@/lib/audit'
import { leesCsv } from '@/lib/abm'
import { leadsUitTabel } from '@/lib/bellijsten/model'
import { importeer, laadLijstRij, wieBenIk } from '@/lib/bellijsten/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BUCKET = 'archief'
const MAP = 'bellijsten-import'

/**
 * Een bestaande lijst in één keer in een bellijst zetten, met de gewone import
 * (`importeer`: zelfde kolommen, dubbels in de lijst overgeslagen, telt niet
 * in de statistieken). Enkel met het geheim van de scheduler.
 *  POST { actie: 'link', lijst_id }                 → { pad, url } om het csv-bestand rechtstreeks op te laden
 *  POST { actie: 'import', lijst_id, pad, user_id } → importeert het bestand als die beheerder, haalt het daarna weg
 */
export async function POST(req: NextRequest) {
  const toegang = await cronToegang(req)
  if (toegang === 'onbereikbaar') return NextResponse.json({ error: 'Databank even niet bereikbaar' }, { status: 503 })
  if (toegang !== 'ja') return NextResponse.json({ error: 'Niet geautoriseerd' }, { status: 401 })
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const lijstId = String(b.lijst_id ?? '')
  if (!UUID.test(lijstId)) return NextResponse.json({ error: 'Ongeldige lijst.' }, { status: 400 })
  const admin = createAdminSupabaseClient()
  try {
    const lijst = await laadLijstRij(admin, lijstId, null)

    if (b.actie === 'link') {
      const pad = `${MAP}/${randomUUID()}.csv`
      const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(pad)
      if (error || !data) return NextResponse.json({ error: error?.message ?? 'Geen link' }, { status: 500 })
      return NextResponse.json({ pad, url: data.signedUrl })
    }

    if (b.actie === 'import') {
      const pad = String(b.pad ?? '')
      const userId = String(b.user_id ?? '')
      if (!new RegExp(`^${MAP}/[0-9a-f-]{36}\\.csv$`).test(pad) || !UUID.test(userId)) return NextResponse.json({ error: 'Ongeldige vraag.' }, { status: 400 })
      const [{ data: rol }, { data: gebruiker }] = await Promise.all([
        admin.from('user_roles').select('role').eq('user_id', userId).maybeSingle(),
        admin.auth.admin.getUserById(userId),
      ])
      if ((rol as { role?: string } | null)?.role !== 'admin' || !gebruiker?.user?.email) return NextResponse.json({ error: 'Enkel als beheerder.' }, { status: 403 })
      const { data: bestand, error } = await admin.storage.from(BUCKET).download(pad)
      if (error || !bestand) return NextResponse.json({ error: 'Bestand niet gevonden.' }, { status: 404 })
      const { leads, overgeslagen } = leadsUitTabel(leesCsv(await bestand.text()))
      const ik = await wieBenIk(admin, { userId, email: gebruiker.user.email, naam: null })
      const r = await importeer(admin, lijst, leads, ik, true, (w) => waitUntil(w))
      await admin.storage.from(BUCKET).remove([pad]).catch(() => undefined)
      await logAudit({ action: 'bellijst.import', entityType: 'bellijst', entityId: lijstId, summary: `Bellijst "${lijst.naam}": ${r.toegevoegd} leads toegevoegd${r.overgeslagen ? `, ${r.overgeslagen} al in de lijst` : ''}`, actorUserId: userId, actorEmail: gebruiker.user.email })
      return NextResponse.json({ ok: true, ...r, zonderNaam: overgeslagen })
    }
    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Fout' }, { status: 500 })
  }
}
