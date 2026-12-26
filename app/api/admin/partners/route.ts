import { safeMessage } from '@/lib/api-error'
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createAdminSupabaseClient, insertResilient , isActiveStaff } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { ilikeExact, zelfdeTekst } from '@/lib/ilike'
import { haalLoginWeg } from '@/lib/login-weg'

// Gebruikt cookies/sessie: nooit statisch renderen.
export const dynamic = 'force-dynamic'

function randomPassword(): string {
  const bytes = new Uint8Array(18)
  crypto.getRandomValues(bytes)
  return btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, 'x')
}

export async function POST(req: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Niet ingelogd' }, { status: 401 })
    const { data: roleData } = await supabase.from('user_roles').select('role').eq('user_id', user.id).maybeSingle()
    if (roleData?.role !== 'admin' && !(await isActiveStaff(user.id))) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })

    const admin = createAdminSupabaseClient()
    const body = await req.json()
    const {
      full_name, company_name, phone, vat_number,
      roles, hourly_rate, default_commission_pct, region, password,
    } = body
    const email = String(body.email ?? '').trim().toLowerCase()

    // Een personeelsdossier zonder login koppelt zich op e-mail aan wie inlogt: een partner mag dat adres nooit krijgen.
    if (email) {
      const team = await Promise.all(['personeel', 'staff_members'].map((tabel) => admin.from(tabel).select('email').ilike('email', ilikeExact(email)).limit(20)))
      for (const { data, error } of team) {
        if (error) throw new Error(error.message)
        if (((data ?? []) as { email: string | null }[]).some((r) => zelfdeTekst(r.email, email))) return NextResponse.json({ error: 'Dit e-mailadres hoort bij een teamlid.' }, { status: 409 })
      }
    }

    const finalPassword = password && password.length >= 8 ? password : randomPassword()
    const adminSetPassword = Boolean(password && password.length >= 8)

    const { data: created, error: authErr } = await admin.auth.admin.createUser({
      email,
      password: finalPassword,
      email_confirm: true,
      user_metadata: { name: full_name },
    })
    if (authErr || !created.user) throw new Error(authErr?.message || 'Aanmaken mislukt')

    const { error: rolErr } = await admin.from('user_roles').insert({ user_id: created.user.id, role: 'freelancer' })
    if (rolErr) {
      const bleef = await haalLoginWeg(admin, created.user.id)
      return NextResponse.json({ error: `De partner is niet aangemaakt. Probeer het opnieuw.${bleef}` }, { status: 500 })
    }

    // Two schema versions of `freelancers` exist across migrations:
    //  - legacy: full_name (NOT NULL), status, no commission_pct/company/vat
    //  - newer:  name, company, vat_number, commission_pct, active
    // We send keys for BOTH and let insertResilient drop whatever the live DB
    // lacks. We send name AND full_name so the NOT NULL name field is always set
    // regardless of which schema is live.
    const { data: partner, error: partnerErr } = await insertResilient(
      admin,
      'freelancers',
      {
        user_id: created.user.id,
        email,
        name: full_name,
        full_name: full_name,
        company: company_name || null,
        company_name: company_name || null,
        phone: phone || null,
        vat_number: vat_number || null,
        iban: body.iban || null,
        notes: body.notes || null,
        bio: body.bio || null,
        roles: roles ?? [],
        hourly_rate: hourly_rate ?? null,
        commission_pct: default_commission_pct ?? 10,
        default_commission_pct: default_commission_pct ?? 10,
        region: region || null,
        active: true,
      },
      { required: ['user_id', 'email'] },
    )

    if (partnerErr) {
      // Roll back the auth user so we don't leave an orphaned login
      const bleef = await haalLoginWeg(admin, created.user.id)
      return NextResponse.json({ error: `De partner is niet aangemaakt. Probeer het opnieuw.${bleef}` }, { status: 500 })
    }

    let inviteLink: string | null = null
    if (!adminSetPassword) {
      try {
        const { data: link } = await admin.auth.admin.generateLink({
          type: 'recovery',
          email,
        })
        inviteLink = link?.properties?.action_link ?? null
      } catch {
        inviteLink = null
      }
    }

    await logAudit({
      action: 'partner.create', entityType: 'partner', entityId: (partner as { id?: string } | null)?.id ?? null, summary: `Partner "${full_name ?? ''}" aangemaakt`,
      actorUserId: user.id, actorEmail: user.email ?? null, actorRole: 'admin', ...requestMeta(req),
    })

    return NextResponse.json({ id: partner?.id, inviteLink, passwordSet: adminSetPassword })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
