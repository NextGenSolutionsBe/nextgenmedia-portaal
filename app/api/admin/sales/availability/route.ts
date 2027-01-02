import { safeMessage } from '@/lib/api-error'
import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { getOrCreateSalesOrg } from '@/lib/sales/service'
import { magAfspraak, vasteVerkoop } from '@/lib/sales/afscherming-server'
import { dagVeranderd, isTijdzone, leesUitzonderingen, leesWerkuren, type RegelRij, type UitzonderingRij } from '@/lib/sales/werkuren'

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// GET — werkuren, uitzonderingen en boekingsregels van de pipeline (§8).
export async function GET(req: NextRequest) {
  try {
    if (!(await requireStaff())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const client = (await getOrCreateSalesOrg()).id
    const admin = createAdminSupabaseClient()
    const [rules, exceptions, c, conn] = await Promise.all([
      admin.from('sales_availability_rules').select('*').eq('sales_client_id', client).order('weekday'),
      admin.from('sales_availability_exceptions').select('*').eq('sales_client_id', client).order('date'),
      admin.from('sales_clients').select('*').eq('id', client).maybeSingle(),
      admin.from('sales_calendar_connections').select('id, name, provider, account_email, status, active').eq('sales_client_id', client).order('name'),
    ])
    // Opslaan vertrekt van wat hier staat: niet gelezen mag dus geen leeg rooster worden.
    stopBijLeesfout(rules, exceptions, c, conn)
    return NextResponse.json({ rules: rules.data ?? [], exceptions: exceptions.data ?? [], client: c.data, owners: conn.data ?? [] })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// POST — werkuren/uitzonderingen/regels opslaan. Werkuren worden in hun geheel
// vervangen: dat is eenvoudiger te begrijpen dan losse rijen bijwerken. Met
// `gezien` (wat het venster toonde) enkel de weekdagen en datums die daar
// veranderden: wat een collega intussen op een andere dag zette, blijft.
export async function POST(req: NextRequest) {
  try {
    const actor = await requireStaff()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = await req.json()
    const client = (await getOrCreateSalesOrg()).id
    const admin = createAdminSupabaseClient()

    // Alles nakijken vóór er iets verandert.
    const werkuren = Array.isArray(b.rules) ? leesWerkuren(b.rules) : null
    if (werkuren && !werkuren.ok) return NextResponse.json({ error: werkuren.fout }, { status: 400 })
    const uitzonderingen = Array.isArray(b.exceptions) ? leesUitzonderingen(b.exceptions) : null
    if (uitzonderingen && !uitzonderingen.ok) return NextResponse.json({ error: uitzonderingen.fout }, { status: 400 })
    const urenToen = Array.isArray(b.gezien?.rules) ? leesWerkuren(b.gezien.rules) : null
    const uitzonderingenToen = Array.isArray(b.gezien?.exceptions) ? leesUitzonderingen(b.gezien.exceptions) : null
    if (b.timezone && !isTijdzone(String(b.timezone))) return NextResponse.json({ error: 'Deze tijdzone bestaat niet.' }, { status: 400 })

    const settings: Record<string, unknown> = {}
    const nums = ['buffer_before_min','buffer_after_min','min_notice_min','max_horizon_days','max_per_day','slot_interval_min','default_duration_min'] as const
    for (const k of nums) if (b[k] !== undefined) settings[k] = Math.max(0, Number(b[k]) || 0)
    if (b.timezone) settings.timezone = String(b.timezone)

    // Herinneringsmails: lege lijst = uit. Ontdubbeld en gesorteerd, zodat
    // dezelfde dag niet twee keer in de lijst kan staan.
    if (Array.isArray(b.reminder_days_before)) {
      const days = [...new Set(
        b.reminder_days_before.map((d: unknown) => Math.round(Number(d))).filter((d: number) => Number.isFinite(d) && d >= 0 && d <= 60),
      )].sort((x, y) => (y as number) - (x as number))
      settings.reminder_days_before = days
    }
    if (b.reminder_sender_name !== undefined) {
      settings.reminder_sender_name = String(b.reminder_sender_name ?? '').trim() || null
    }

    // Voor wie gelden deze uren? Leeg = voor de hele klant (elke agenda zonder
    // eigen uren); een agenda-id = alleen voor die persoon.
    const v = await vasteVerkoop(actor.id)
    const scope: string | null = b.calendarId ? String(b.calendarId) : null
    if (scope) {
      const eigen = UUID.test(scope)
        ? rijOfFout(await admin.from('sales_calendar_connections').select('id, pipeline_id').eq('id', scope).eq('sales_client_id', client).maybeSingle())
        : null
      if (!eigen) return NextResponse.json({ error: 'Agenda niet gevonden' }, { status: 400 })
      if (eigen.pipeline_id && !magAfspraak(v, eigen.pipeline_id as string)) return NextResponse.json({ error: 'Deze agenda hoort bij het andere bedrijf.' }, { status: 403 })
    }
    if (v.vast) {
      // Uren voor alle agenda's en de boekingsregels gelden voor beide bedrijven. Het venster stuurt
      // die regels altijd mee: enkel een wijziging weigeren.
      const nu = rijOfFout(await admin.from('sales_clients').select('*').eq('id', client).maybeSingle())
      const anders = Object.keys(settings).some((k) => JSON.stringify(settings[k]) !== JSON.stringify((nu as Record<string, unknown> | null)?.[k] ?? (k === 'reminder_days_before' ? [] : null)))
      if (anders || (!scope && (werkuren || uitzonderingen))) {
        return NextResponse.json({ error: 'Dit geldt voor beide bedrijven. Vraag een beheerder om het aan te passen.' }, { status: 403 })
      }
    }
    const oudeRijen = async <T,>(tabel: 'sales_availability_rules' | 'sales_availability_exceptions'): Promise<(T & { id: string })[] | null> => {
      const q = admin.from(tabel).select('*').eq('sales_client_id', client)
      const { data, error } = await (scope ? q.eq('calendar_id', scope) : q.is('calendar_id', null))
      return error ? null : (data ?? []) as (T & { id: string })[]
    }
    const mislukt = (wat: string) => NextResponse.json({ error: `${wat} opslaan mislukt. Probeer het opnieuw.` }, { status: 500 })

    if (werkuren) {
      // Alleen de regels van dít bereik vervangen; die van andere personen
      // blijven staan. Eerst de nieuwe erbij, dan pas de oude weg: gaat er iets
      // mis, dan staat er nooit een lege week.
      const anders = dagVeranderd(urenToen, werkuren.rijen, (r) => r.weekday)
      const oude = (await oudeRijen<RegelRij>('sales_availability_rules'))?.filter((r) => anders(r.weekday))
      if (!oude) return mislukt('Werkuren')
      const rows = werkuren.rijen.filter((r) => anders(r.weekday)).map((r) => ({ sales_client_id: client, calendar_id: scope, ...r }))
      if (rows.length) {
        const { error } = await admin.from('sales_availability_rules').insert(rows)
        if (error) return mislukt('Werkuren')
      }
      if (oude.length) {
        const { error } = await admin.from('sales_availability_rules').delete().in('id', oude.map((r) => r.id))
        if (error) return mislukt('Werkuren')
      }
    }

    if (uitzonderingen) {
      // Eén uitzondering per dag en agenda (unieke index): hier moeten de oude
      // eerst weg. Lukt het toevoegen niet, dan komen ze terug.
      const anders = dagVeranderd(uitzonderingenToen, uitzonderingen.rijen, (e) => e.date)
      const oude = (await oudeRijen<UitzonderingRij>('sales_availability_exceptions'))?.filter((e) => anders(e.date.slice(0, 10)))
      if (!oude) return mislukt('Uitzonderingen')
      if (oude.length) {
        const { error } = await admin.from('sales_availability_exceptions').delete().in('id', oude.map((r) => r.id))
        if (error) return mislukt('Uitzonderingen')
      }
      const rows = uitzonderingen.rijen.filter((e) => anders(e.date)).map((e) => ({ sales_client_id: client, calendar_id: scope, ...e }))
      if (rows.length) {
        const { error } = await admin.from('sales_availability_exceptions').insert(rows)
        if (error) {
          if (oude.length) await admin.from('sales_availability_exceptions').insert(oude)
          return mislukt('Uitzonderingen')
        }
      }
    }

    if (Object.keys(settings).length) {
      const { error } = await admin.from('sales_clients').update(settings).eq('id', client)
      if (error) return mislukt('Boekingsregels')
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
