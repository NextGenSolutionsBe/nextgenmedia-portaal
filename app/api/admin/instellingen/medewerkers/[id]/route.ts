import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { sanitizeModules } from '@/lib/staff'
import { eisHoofdbeheerder } from '@/lib/instellingen/api'
import { STAFF_ROLLEN } from '@/lib/instellingen/model'
import { isAdminId, adminUid, loginWeerOpen } from '@/lib/instellingen/medewerkers'
import { loginOokVoor } from '@/lib/instellingen/medewerkers-server'
import { netteBedrijven, bedrijvenLabel } from '@/lib/team/rollen'
import { zonderDealwaarden } from '@/lib/werking/medewerkers'
import { blokkeerLogin, laatLoginToe } from '@/lib/team/login-server'
import { uitloggenNaNieuwAdres } from '@/lib/twofa/server'
import { stopSessiesVan } from '@/lib/remote/server'
import { nietTeLezen, rijOfFout } from '@/lib/leesfout'
import { opNieuwste } from '@/lib/op-nieuwste'

export const dynamic = 'force-dynamic'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any

/** Hoeveel hoofdbeheerders kunnen er nog inloggen (niet geband)? */
async function actieveHoofdbeheerders(admin: Admin): Promise<number> {
  const { data: roles } = await admin.from('user_roles').select('user_id').eq('role', 'admin')
  const ids = ((roles ?? []) as { user_id: string }[]).map((r) => r.user_id)
  const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
  const nu = Date.now()
  return ((data?.users ?? []) as { id: string; banned_until?: string | null }[])
    .filter((u) => ids.includes(u.id) && !(u.banned_until && new Date(u.banned_until).getTime() > nu)).length
}

/** Het account zelf is dan al aangepast: geen fout, wel een duidelijke waarschuwing in het scherm en het logboek. */
const BLOK_FOUT = 'Het account is aangepast, maar de login blokkeren lukte niet. Maak het account weer actief en probeer het opnieuw.'
const SESSIE_FOUT = 'Het account is aangepast en de login geblokkeerd, maar wie nog ingelogd is kon niet uitgelogd worden. Maak het account weer actief en probeer het opnieuw.'
const VRIJ_FOUT = 'Het account is aangepast, maar de login weer openzetten lukte niet. Deactiveer het account en maak het opnieuw actief.'
const REMOTE_FOUT = 'De rechten zijn aangepast, maar een lopende Remote control stoppen lukte niet. Bewaar nog eens, of zet Remote control uit op die laptop.'

/** Wat er misging bij het blokkeren: de waarschuwing voor het scherm en de korte versie voor het logboek. */
async function blokkeer(admin: Admin, uid: string): Promise<{ waarschuwing: string; log: string } | null> {
  const { banFout, sessiesFout } = await blokkeerLogin(admin, uid)
  if (banFout) return { waarschuwing: BLOK_FOUT, log: 'login blokkeren mislukt' }
  return sessiesFout ? { waarschuwing: SESSIE_FOUT, log: 'uitloggen mislukt' } : null
}

/** Nieuw adres en nieuw wachtwoord in één keer: weigert de login het ene, dan verandert het andere ook niet. Geeft de fout, of null. */
async function zetLogin(admin: Admin, uid: string, login: { email?: string; password?: string }): Promise<string | null> {
  const { error } = await admin.auth.admin.updateUserById(uid, { ...login, email_confirm: true })
  if (!error) return null
  return login.email && /already|exists|registered/i.test(error.message) ? 'Dat adres is al in gebruik als login.' : error.message
}

const herlaad = () => { try { revalidatePath('/admin/werknemers'); revalidatePath('/admin/instellingen') } catch { /* */ } }

// PATCH — gegevens, rol, modules, actief/inactief, e-mail, wachtwoord.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const g = await eisHoofdbeheerder(); if (!g.ok) return g.response
    const { id } = await params
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Ongeldige gegevens.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const meta = requestMeta(req)

    // ── Hoofdbeheerder (admin-account): naam en actief/inactief ────────────
    if (isAdminId(id)) {
      const uid = adminUid(id)
      const { data: rol, error: rolFout } = await admin.from('user_roles').select('user_id').eq('user_id', uid).eq('role', 'admin').maybeSingle()
      nietTeLezen(rolFout)
      if (!rol) return NextResponse.json({ error: 'Hoofdbeheerder niet gevonden.' }, { status: 404 })
      const wijzigingen: string[] = []
      let waarschuwing: string | undefined
      if (typeof b.actief === 'boolean') {
        // Wie net gedeactiveerd is, mag dat niet zelf terugdraaien vanuit een venster dat nog open staat.
        if (b.actief && uid === g.persoon.userId) return NextResponse.json({ error: 'Je kunt je eigen account niet activeren.' }, { status: 400 })
        if (!b.actief) {
          if (uid === g.persoon.userId) return NextResponse.json({ error: 'Je kunt je eigen account niet deactiveren.' }, { status: 400 })
          if ((await actieveHoofdbeheerders(admin)) <= 1) return NextResponse.json({ error: 'Er moet minstens één actieve hoofdbeheerder overblijven.' }, { status: 400 })
        }
        const { banFout, sessiesFout } = b.actief ? { banFout: await laatLoginToe(admin, uid), sessiesFout: false } : await blokkeerLogin(admin, uid)
        if (banFout) throw new Error(banFout)
        wijzigingen.push(b.actief ? 'geactiveerd' : 'gedeactiveerd')
        if (sessiesFout) {
          waarschuwing = 'Het account is gedeactiveerd, maar wie nog ingelogd is kon niet uitgelogd worden. Zet het account weer actief en deactiveer het opnieuw.'
          wijzigingen.push('sessies niet ingetrokken')
        }
      }
      if (typeof b.voornaam === 'string' || typeof b.achternaam === 'string') {
        const naam = `${String(b.voornaam ?? '').trim()} ${String(b.achternaam ?? '').trim()}`.trim()
        if (naam) {
          const { error } = await admin.auth.admin.updateUserById(uid, { user_metadata: { full_name: naam, name: naam } })
          if (error) throw new Error(error.message)
          wijzigingen.push('naam')
        }
      }
      // E-mailadres (= login) en wachtwoord van een hoofdbeheerder.
      const login: { email?: string; password?: string } = {}
      if (typeof b.email === 'string' && b.email.trim()) {
        const nieuw = b.email.trim().toLowerCase()
        const { data: huidig } = await admin.auth.admin.getUserById(uid)
        if (nieuw !== (huidig?.user?.email ?? '').toLowerCase()) {
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(nieuw)) return NextResponse.json({ error: 'Dat is geen geldig e-mailadres.' }, { status: 400 })
          const bezet = rijOfFout(await admin.from('staff_members').select('id').eq('email', nieuw).maybeSingle())
          if (bezet) return NextResponse.json({ error: 'Dat adres is al van een werknemer.' }, { status: 409 })
          login.email = nieuw; wijzigingen.push(`e-mail → ${nieuw}`)
        }
      }
      if (typeof b.password === 'string' && b.password) {
        if (b.password.length < 8) return NextResponse.json({ error: 'Een wachtwoord telt minstens 8 tekens.' }, { status: 400 })
        login.password = b.password; wijzigingen.push('wachtwoord')
      }
      if (login.email || login.password) {
        const fout = await zetLogin(admin, uid, login)
        if (fout) return NextResponse.json({ error: fout }, { status: 400 })
      }
      // Behalve bij je eigen account: dan zou je jezelf uitloggen.
      if (login.email && uid !== g.persoon.userId) {
        const mis = await uitloggenNaNieuwAdres(uid)
        if (mis) { waarschuwing ??= mis; wijzigingen.push('uitloggen mislukt') }
      }
      await logAudit({
        action: 'staff.admin.updated', entityType: 'auth_user', entityId: uid, summary: `Hoofdbeheerder bijgewerkt (${wijzigingen.join(', ') || 'geen wijzigingen'})`,
        actorUserId: g.persoon.userId, actorEmail: g.persoon.email, actorRole: 'admin', metadata: { wijzigingen }, ip: meta.ip, userAgent: meta.userAgent,
      })
      herlaad()
      return NextResponse.json({ ok: true, waarschuwing })
    }

    // ── Werknemer ──────────────────────────────────────────────────────────
    const { data: staff, error: staffFout } = await admin.from('staff_members').select('id, auth_user_id, email, name, active, rol, verwijderd_at, start_datum, eind_datum').eq('id', id).maybeSingle()
    nietTeLezen(staffFout)
    if (!staff) return NextResponse.json({ error: 'Medewerker niet gevonden.' }, { status: 404 })

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    const wijzigingen: string[] = []
    if (typeof b.voornaam === 'string') { patch.voornaam = b.voornaam.trim().slice(0, 80) || null; wijzigingen.push('voornaam') }
    if (typeof b.achternaam === 'string') { patch.achternaam = b.achternaam.trim().slice(0, 80) || null; wijzigingen.push('achternaam') }
    if (typeof b.voornaam === 'string' || typeof b.achternaam === 'string') {
      const naam = `${String(patch.voornaam ?? '')} ${String(patch.achternaam ?? '')}`.trim()
      patch.name = naam || staff.name
    }
    if (typeof b.functie === 'string') { patch.functie = b.functie.trim().slice(0, 120) || null; wijzigingen.push('functie') }
    if (typeof b.rol === 'string') {
      if (!STAFF_ROLLEN.includes(b.rol as never)) return NextResponse.json({ error: 'Onbekende rol.' }, { status: 400 })
      patch.rol = b.rol; wijzigingen.push(`rol → ${b.rol}`)
    }
    if (Array.isArray(b.permissions)) { patch.permissions = sanitizeModules(b.permissions); wijzigingen.push('modules') }
    // Fase 4: toegang per bedrijf, rolsjabloon, start- en einddatum.
    if (Array.isArray(b.bedrijven)) { const bd = netteBedrijven(b.bedrijven); patch.bedrijven = bd.length ? bd : null; wijzigingen.push(`toegang → ${bedrijvenLabel(bd)}`) }
    if ('rol_sjabloon' in b) { patch.rol_sjabloon = typeof b.rol_sjabloon === 'string' && /^[a-z][a-z0-9_]{1,40}$/.test(b.rol_sjabloon) ? b.rol_sjabloon : null; wijzigingen.push(`sjabloon → ${patch.rol_sjabloon ?? 'geen'}`) }
    // Uitvoerder Solutions ziet nooit dealwaarden of cijfers (versie 3, fase 4): de pipeline gaat er altijd af.
    if ('permissions' in patch || 'rol_sjabloon' in patch) {
      const huidig = rijOfFout(await admin.from('staff_members').select('permissions, rol_sjabloon').eq('id', id).maybeSingle())
      const h = huidig as { permissions?: string[] | null; rol_sjabloon?: string | null } | null
      const sjabloonNa = 'rol_sjabloon' in patch ? (patch.rol_sjabloon as string | null) : h?.rol_sjabloon ?? null
      // Modules die een collega intussen aan- of uitzette, blijven zoals ze nu staan.
      if (patch.permissions) patch.permissions = opNieuwste(patch.permissions as string[], b.permissions_gezien, h?.permissions ?? [])
      const perms = (patch.permissions as string[] | undefined) ?? h?.permissions ?? []
      const zonder = zonderDealwaarden(perms, sjabloonNa)
      if (zonder.length !== perms.length) { patch.permissions = zonder; wijzigingen.push('zonder pipeline en cijfers (Uitvoerder Solutions)') }
    }
    for (const veld of ['start_datum', 'eind_datum'] as const) {
      if (!(veld in b)) continue
      const v = b[veld]
      if (v !== null && v !== '' && !(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))) return NextResponse.json({ error: 'Kies een geldige datum.' }, { status: 400 })
      patch[veld] = v || null; wijzigingen.push(`${veld === 'start_datum' ? 'start' : 'einde'} → ${v || 'geen'}`)
    }
    // Komt maar één van de twee mee, dan tegenover de datum die er al staat.
    const van = 'start_datum' in patch ? patch.start_datum : staff.start_datum, tot = 'eind_datum' in patch ? patch.eind_datum : staff.eind_datum
    if (('start_datum' in patch || 'eind_datum' in patch) && van && tot && String(tot) < String(van)) return NextResponse.json({ error: 'De einddatum ligt na de startdatum.' }, { status: 400 })
    if (typeof b.actief === 'boolean') {
      if (!b.actief && staff.auth_user_id === g.persoon.userId) return NextResponse.json({ error: 'Je kunt je eigen account niet deactiveren.' }, { status: 400 })
      patch.active = b.actief
      if (b.actief) patch.verwijderd_at = null
      wijzigingen.push(b.actief ? 'geactiveerd' : 'gedeactiveerd')
    }

    // E-mail = login: op twee plekken tegelijk, met terugdraaien als de tweede stap faalt.
    const nieuwEmail = typeof b.email === 'string' ? b.email.trim().toLowerCase() : null
    const login: { email?: string; password?: string } = {}
    let oudEmail: string | null = null
    if (nieuwEmail && nieuwEmail !== (staff.email ?? '').toLowerCase()) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(nieuwEmail)) return NextResponse.json({ error: 'Dat is geen geldig e-mailadres.' }, { status: 400 })
      const bezet = rijOfFout(await admin.from('staff_members').select('id').eq('email', nieuwEmail).neq('id', id).maybeSingle())
      if (bezet) return NextResponse.json({ error: 'Dat adres is al van een andere medewerker.' }, { status: 409 })
      login.email = nieuwEmail; patch.email = nieuwEmail; wijzigingen.push(`e-mail → ${nieuwEmail}`)
    }
    if (typeof b.password === 'string' && b.password) {
      if (b.password.length < 8) return NextResponse.json({ error: 'Een wachtwoord telt minstens 8 tekens.' }, { status: 400 })
      login.password = b.password; wijzigingen.push('wachtwoord')
    }
    if (staff.auth_user_id && (login.email || login.password)) {
      const fout = await zetLogin(admin, staff.auth_user_id, login)
      if (fout) return NextResponse.json({ error: fout }, { status: 400 })
      if (login.email) oudEmail = staff.email ?? null
    }

    let { error } = await admin.from('staff_members').update(patch).eq('id', id)
    // Vóór de migratie van fase 4: zonder de nieuwe velden.
    if (error && /bedrijven|rol_sjabloon|start_datum|eind_datum/.test(error.message)) {
      for (const k of ['bedrijven', 'rol_sjabloon', 'start_datum', 'eind_datum']) delete patch[k]
      ;({ error } = await admin.from('staff_members').update(patch).eq('id', id))
    }
    if (error) {
      const terug = oudEmail && staff.auth_user_id ? await admin.auth.admin.updateUserById(staff.auth_user_id, { email: oudEmail, email_confirm: true }) : null
      if (terug?.error) return NextResponse.json({ error: `De login is nu ${nieuwEmail}, maar de medewerker heeft nog het oude adres en terugzetten lukte niet. Bewaar opnieuw.` }, { status: 500 })
      throw new Error(error.message)
    }
    // Inloggen fysiek blokkeren of weer toelaten — de middleware weigert een
    // inactieve rij al, dit sluit ook de deur bij de authenticatie zelf.
    let waarschuwing: string | undefined
    if (typeof b.actief === 'boolean' && staff.auth_user_id) {
      const mis = !b.actief ? await blokkeer(admin, staff.auth_user_id)
        : (await laatLoginToe(admin, staff.auth_user_id)) ? { waarschuwing: VRIJ_FOUT, log: 'login openzetten mislukt' } : null
      if (mis) { waarschuwing = mis.waarschuwing; wijzigingen.push(mis.log) }
    }
    // Pas nu, want hierboven kan het oude adres nog teruggezet zijn. Niet bij je eigen account.
    if (patch.email && staff.auth_user_id && staff.auth_user_id !== g.persoon.userId) {
      const mis = await uitloggenNaNieuwAdres(staff.auth_user_id)
      if (mis) { waarschuwing ??= mis; wijzigingen.push('uitloggen mislukt') }
    }

    // Wie Remote control niet meer mag, houdt ook geen lopende sessie op een laptop over.
    if (staff.auth_user_id && Array.isArray(patch.permissions) && !patch.permissions.includes('remote') && !(await stopSessiesVan(admin, staff.auth_user_id))) {
      waarschuwing ??= REMOTE_FOUT; wijzigingen.push('Remote control stoppen mislukt')
    }

    await logAudit({
      action: 'staff.updated', entityType: 'staff_member', entityId: id, summary: `Medewerker bijgewerkt (${wijzigingen.join(', ') || 'geen wijzigingen'})`,
      actorUserId: g.persoon.userId, actorEmail: g.persoon.email, actorRole: 'admin',
      metadata: { wijzigingen, modules: Array.isArray(b.permissions) ? patch.permissions : undefined }, ip: meta.ip, userAgent: meta.userAgent,
    })
    herlaad()
    return NextResponse.json({ ok: true, waarschuwing })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// DELETE — standaard archiveren (inactief + verwijderd_at + login geblokkeerd).
// Met ?definitief=1 (enkel voor een gearchiveerde werknemer): de werknemer en
// het login-account worden echt verwijderd. Is hetzelfde login-account ook
// klant, klant-subaccount of freelancer, dan blijft de login bestaan en
// verdwijnt enkel de werknemerstoegang.
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const g = await eisHoofdbeheerder(); if (!g.ok) return g.response
    const { id } = await params
    if (isAdminId(id)) return NextResponse.json({ error: 'Een hoofdbeheerder kan niet verwijderd worden. Deactiveer het account als het niet meer mag inloggen.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const { data: staff, error: staffFout } = await admin.from('staff_members').select('id, auth_user_id, email, name, active, verwijderd_at').eq('id', id).maybeSingle()
    nietTeLezen(staffFout)
    if (!staff) return NextResponse.json({ error: 'Medewerker niet gevonden.' }, { status: 404 })
    if (staff.auth_user_id === g.persoon.userId) return NextResponse.json({ error: 'Je kunt je eigen account niet verwijderen.' }, { status: 400 })

    if (new URL(req.url).searchParams.get('definitief') === '1') {
      const uid = staff.auth_user_id as string | null
      // Hangt aan dezelfde login nog iets anders dan de werknemerstoegang?
      const ookAnders = uid ? await loginOokVoor(admin, uid) : []
      // Vóór het verwijderen: met het account verdwijnen ook de sessierijen die het stopbericht nodig heeft.
      const remoteGestopt = uid ? await stopSessiesVan(admin, uid) : true
      const { error: dErr } = await admin.from('staff_members').delete().eq('id', id)
      if (dErr) throw new Error(dErr.message)
      let loginVerwijderd = false
      let waarschuwing: string | undefined
      let mis: Awaited<ReturnType<typeof blokkeer>> = null
      if (uid && ookAnders.length === 0) {
        try { await admin.from('user_roles').delete().eq('user_id', uid) } catch { /* cascade doet de rest */ }
        const { error } = await admin.auth.admin.deleteUser(uid)
        if (error) {
          // De werknemer is weg; het login-account blijft geblokkeerd bestaan.
          mis = await blokkeer(admin, uid)
          if (mis) waarschuwing = `De werknemer is verwijderd, maar de login verwijderen lukte niet (${mis.log}). Verwijder de login in Supabase.`
        } else loginVerwijderd = true
      } else if (uid && loginWeerOpen(staff, ookAnders)) {
        // De login was geblokkeerd bij het archiveren, maar de klant of freelancer moet er weer in kunnen.
        // Eerst het personeelsdossier dicht, anders gaat ook /team weer open.
        const { error: pErr } = await admin.from('personeel').update({ account_status: 'geblokkeerd', updated_at: new Date().toISOString() }).eq('auth_user_id', uid)
        const { error: bErr } = pErr ? { error: pErr } : await admin.auth.admin.updateUserById(uid, { ban_duration: 'none' })
        if (bErr) {
          console.error('[medewerkers] login heropenen mislukt:', bErr.message)
          waarschuwing = `De werknemer is verwijderd, maar de login van ${staff.email ?? 'deze persoon'} staat nog geblokkeerd, ook als ${ookAnders.join(', ')}.`
        }
      }
      // Is de login ook weg, dan stopt een laptop vanzelf (de sessie bestaat niet meer). Blijft ze bestaan, dan niet.
      if (!remoteGestopt && ookAnders.length) waarschuwing ??= 'De werknemer is verwijderd, maar een lopende Remote control stoppen lukte niet. Loopt er nog een, zet Remote control dan uit op die laptop.'
      const meta = requestMeta(req)
      await logAudit({
        action: 'staff.deleted', entityType: 'staff_member', entityId: id,
        summary: `Medewerker definitief verwijderd: ${staff.email ?? id}${loginVerwijderd ? ' (login verwijderd)' : ookAnders.length ? ` (login behouden: ook ${ookAnders.join(', ')})` : mis ? ` (${mis.log})` : ''}`,
        actorUserId: g.persoon.userId, actorEmail: g.persoon.email, actorRole: 'admin', metadata: { loginVerwijderd, ookAnders, waarschuwing }, ip: meta.ip, userAgent: meta.userAgent,
      })
      herlaad()
      return NextResponse.json({ ok: true, loginVerwijderd, ookAnders, waarschuwing })
    }
    const { error } = await admin.from('staff_members').update({ active: false, verwijderd_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', id)
    if (error) throw new Error(error.message)
    const mis = staff.auth_user_id ? await blokkeer(admin, staff.auth_user_id) : null
    const meta = requestMeta(req)
    await logAudit({
      action: 'staff.archived', entityType: 'staff_member', entityId: id, summary: `Medewerker verwijderd (gearchiveerd): ${staff.email ?? id}${mis ? ` (${mis.log})` : ''}`,
      actorUserId: g.persoon.userId, actorEmail: g.persoon.email, actorRole: 'admin', ip: meta.ip, userAgent: meta.userAgent,
    })
    herlaad()
    return NextResponse.json({ ok: true, waarschuwing: mis?.waarschuwing })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// POST — herstellen uit het archief.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const g = await eisHoofdbeheerder(); if (!g.ok) return g.response
    const { id } = await params
    if (isAdminId(id)) return NextResponse.json({ error: 'Niet van toepassing op een hoofdbeheerder.' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const { data: staff, error: staffFout } = await admin.from('staff_members').select('id, auth_user_id, email, verwijderd_at').eq('id', id).maybeSingle()
    nietTeLezen(staffFout)
    if (!staff) return NextResponse.json({ error: 'Medewerker niet gevonden.' }, { status: 404 })
    const { error } = await admin.from('staff_members').update({ active: true, verwijderd_at: null, updated_at: new Date().toISOString() }).eq('id', id)
    if (error) throw new Error(error.message)
    const waarschuwing = staff.auth_user_id && (await laatLoginToe(admin, staff.auth_user_id)) ? VRIJ_FOUT : undefined
    const meta = requestMeta(req)
    await logAudit({
      action: 'staff.restored', entityType: 'staff_member', entityId: id, summary: `Medewerker hersteld: ${staff.email ?? id}${waarschuwing ? ' (login openzetten mislukt)' : ''}`,
      actorUserId: g.persoon.userId, actorEmail: g.persoon.email, actorRole: 'admin', ip: meta.ip, userAgent: meta.userAgent,
    })
    herlaad()
    return NextResponse.json({ ok: true, waarschuwing })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
