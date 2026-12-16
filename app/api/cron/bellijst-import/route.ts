import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { waitUntil } from '@vercel/functions'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { cronToegang } from '@/lib/meetings/cron-toegang'
import { logAudit } from '@/lib/audit'
import { leesCsv } from '@/lib/abm'
import { leadsUitTabel, sleutelsVan, SleutelIndex } from '@/lib/bellijsten/model'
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
 *  POST { actie: 'import', lijst_id, pad, user_id, andere_lijsten?, zonder_dubbels? }
 *    → importeert het bestand als die beheerder, haalt het daarna weg. Met andere_lijsten: wat daar al
 *      staat (zelfde btw, website, e-mail, telefoon of naam) komt er niet nog eens in.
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
      const { leads: alleLeads, overgeslagen } = leadsUitTabel(leesCsv(await bestand.text()))
      // Wat al in een andere lijst staat, niet nog eens.
      const andere = (Array.isArray(b.andere_lijsten) ? b.andere_lijsten.map(String) : []).filter((x) => UUID.test(x) && x !== lijstId)
      const idx = new SleutelIndex<string>()
      const lijstNaam = new Map<string, string>()
      if (andere.length) {
        const { data: lijsten } = await admin.from('abm_lijsten').select('id, naam').in('id', andere)
        for (const l of (lijsten ?? []) as { id: string; naam: string }[]) lijstNaam.set(l.id, l.naam)
        for (let van = 0; ; van += 1000) {
          const { data, error: fout } = await admin.from('abm_bedrijven').select('id, naam, lijst_id, naam_sleutel, web_sleutel, tel_sleutel, mail_sleutel, btw_sleutel')
            .in('lijst_id', andere).is('verwijderd_op', null).order('id').range(van, van + 999)
          if (fout) throw new Error(fout.message)
          const rijen = (data ?? []) as Record<string, string | null>[]
          for (const r of rijen) idx.voeg(`${r.naam} (${lijstNaam.get(String(r.lijst_id)) ?? 'andere lijst'})`, { naam: r.naam_sleutel, web: r.web_sleutel, tel: r.tel_sleutel, mail: r.mail_sleutel, btw: r.btw_sleutel })
          if (rijen.length < 1000) break
        }
      }
      const alInAndere: string[] = []
      const leads = alleLeads.filter((l) => {
        const hit = andere.length ? idx.zoek(sleutelsVan(l))[0] : null
        if (hit) alInAndere.push(`${l.naam} = ${hit.item} (${hit.reden})`)
        return !hit
      })
      const ik = await wieBenIk(admin, { userId, email: gebruiker.user.email, naam: null })
      const r = await importeer(admin, lijst, leads, ik, b.zonder_dubbels !== false, (w) => waitUntil(w))
      await admin.storage.from(BUCKET).remove([pad]).catch(() => undefined)
      await logAudit({ action: 'bellijst.import', entityType: 'bellijst', entityId: lijstId, summary: `Bellijst "${lijst.naam}": ${r.toegevoegd} leads toegevoegd${r.overgeslagen ? `, ${r.overgeslagen} al in de lijst` : ''}`, actorUserId: userId, actorEmail: gebruiker.user.email })
      return NextResponse.json({ ok: true, ...r, zonderNaam: overgeslagen, alInAndereLijst: alInAndere.length, voorbeelden: alInAndere.slice(0, 300) })
    }
    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Fout' }, { status: 500 })
  }
}
