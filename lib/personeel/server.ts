import 'server-only'
import { NextResponse } from 'next/server'
import { createAdminSupabaseClient, getSessionUser } from '@/lib/supabase/server'
import { magIk, leesPersoon, type IngelogdePersoon } from '@/lib/instellingen/laden'
import { sendEmail, baseUrl } from '@/lib/email'
import { buildEmailHtml, buildEmailText } from '@/lib/email-html'
import type { Actie } from '@/lib/instellingen/model'
import { normaliseerTarief, periodeKost, type Tarief, type Werkstuk } from './kost'
import { besluitBoeking, bronSleutel, boekdatum, kostNaam, type ActuelePost } from './kostenposten'
import { dagBrussel, gewerkteMinuten, type Pauze } from './tijd'
import { ilikeExact } from '@/lib/ilike'
import { lijstOfFout, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { tweedeStapVoltooid } from '@/lib/twofa/server'
import { enigeOpEmail, magOpEmailKoppelen } from './koppel-regels'
import { normaliseerMeldingInstellingen, type MeldingEvent, type MeldingInstellingen } from './model'

/**
 * Serverlaag van Personeel. Twee ingangen, strikt gescheiden:
 *  · beheer  (/api/admin/personeel) — enkel hoofdbeheerders (module 'personeel', adminOnly);
 *    financiële gegevens enkel met rechten op Financiën, gevoelige
 *    persoonsgegevens enkel met instellingenrecht op Personeel.
 *  · team    (/api/team) — de ingelogde medewerker, uitsluitend eigen data.
 */

export type Admin = ReturnType<typeof createAdminSupabaseClient>
export const BUCKET = 'personeel'

// ── Beheer: rechten ──────────────────────────────────────────────────────────

type Guard = { ok: true; persoon: IngelogdePersoon; admin: Admin } | { ok: false; response: NextResponse }

export async function eisPersoneel(actie: Actie): Promise<Guard> {
  const persoon = await magIk('personeel', actie)
  // Dubbel slot: Personeel is enkel voor hoofdbeheerders, wat de rechten ook zeggen.
  if (!persoon || !persoon.isAdmin) return { ok: false, response: NextResponse.json({ error: actie === 'bekijken' ? 'Geen toegang tot Personeel.' : 'Je hebt hiervoor geen recht in Personeel.' }, { status: 403 }) }
  return { ok: true, persoon, admin: createAdminSupabaseClient() }
}

/** Mag deze persoon lonen, tarieven en personeelskosten zien? */
export async function magFinancieel(persoon: IngelogdePersoon | null): Promise<boolean> {
  if (!persoon) return false
  if (persoon.isAdmin) return true
  return !!(await magIk('finance', 'bekijken'))
}

/** Mag deze persoon gevoelige persoonsgegevens (rijksregister, IBAN, adres…) zien? */
export async function magGevoelig(persoon: IngelogdePersoon | null): Promise<boolean> {
  if (!persoon) return false
  if (persoon.isAdmin) return true
  return !!(await magIk('personeel', 'instellingen'))
}

export async function eisFinancieel(): Promise<Guard> {
  const g = await eisPersoneel('bekijken'); if (!g.ok) return g
  if (!(await magFinancieel(g.persoon))) return { ok: false, response: NextResponse.json({ error: 'Financiële personeelsgegevens zijn enkel zichtbaar met rechten op Financiën.' }, { status: 403 }) }
  return g
}

// ── Team: de ingelogde medewerker ────────────────────────────────────────────

export type TeamLid = { id: string; voornaam: string; achternaam: string | null; email: string | null; type: string; functie: string | null; profielfoto_pad: string | null; auth_user_id: string }

type LoginStand = { ok: boolean; rol: string | null; staffActief: boolean | null }

/** Rol en werknemersrij van deze login. ok = false: niet kunnen lezen. */
async function loginStand(userId: string): Promise<LoginStand> {
  const admin = createAdminSupabaseClient()
  const [r, s] = await Promise.all([
    admin.from('user_roles').select('role').eq('user_id', userId).limit(1).maybeSingle(),
    admin.from('staff_members').select('active').eq('auth_user_id', userId).limit(1).maybeSingle(),
  ])
  const staff = s.data as { active?: boolean | null } | null
  return { ok: !r.error && !s.error, rol: (r.data as { role?: string } | null)?.role ?? null, staffActief: staff ? staff.active !== false : null }
}

/**
 * De medewerker achter de sessie. Enkel actieve medewerkers met een niet-
 * geblokkeerde login. Staat de koppeling nog op e-mailadres (uitnodiging net
 * aanvaard), dan leggen we ze hier bij het eerste bezoek.
 */
export async function leesTeamLid(): Promise<TeamLid | null> {
  return (await leesLidEnLogin())?.lid ?? null
}

/** De medewerker samen met de stand van de login, zodat eisTeamLid die niet nog eens moet lezen (Mijn werk vraagt elke minuut naar meldingen). */
async function leesLidEnLogin(): Promise<{ lid: TeamLid; login: LoginStand } | null> {
  const user = await getSessionUser()
  if (!user) return null
  const admin = createAdminSupabaseClient()
  const kol = 'id, voornaam, achternaam, email, type, functie, profielfoto_pad, auth_user_id, actief, account_status'
  const eigen = () => admin.from('personeel').select(kol).eq('auth_user_id', user.id).maybeSingle()
  const [eerste, login] = await Promise.all([eigen(), loginStand(user.id)])
  // Wie als werknemer op non-actief staat (of vertrokken is), komt ook hier niet meer binnen.
  if (login.staffActief === false && login.rol !== 'admin') return null
  let data = eerste.data
  if (!data && !eerste.error && user.email && login.ok && magOpEmailKoppelen(login.rol)) {
    const { data: rijen } = await admin.from('personeel').select(kol).ilike('email', ilikeExact(user.email)).is('auth_user_id', null).limit(20)
    const opEmail = enigeOpEmail(rijen, user.email)
    if (opEmail && opEmail.account_status !== 'geblokkeerd') {
      const { data: gekoppeld } = await admin.from('personeel').update({ auth_user_id: user.id, account_status: 'actief', updated_at: new Date().toISOString() })
        .eq('id', opEmail.id).is('auth_user_id', null).select(kol).maybeSingle()
      // Niets aangepast: een ander verzoek was net voor (het eerste bezoek stuurt er meerdere tegelijk).
      data = gekoppeld ?? (await eigen()).data
    }
  }
  if (!data || data.actief === false || data.account_status === 'geblokkeerd') return null
  if (data.account_status === 'uitgenodigd') await admin.from('personeel').update({ account_status: 'actief' }).eq('id', data.id)
  return { lid: data as TeamLid, login }
}

type TeamGuard = { ok: true; lid: TeamLid; admin: Admin } | { ok: false; response: NextResponse }
export async function eisTeamLid(): Promise<TeamGuard> {
  const gelezen = await leesLidEnLogin()
  if (!gelezen) return { ok: false, response: NextResponse.json({ error: 'Geen toegang.' }, { status: 403 }) }
  const { lid, login } = gelezen
  // Beheerders en werknemers doen overal de tweede stap, dus ook hier. Wie enkel een dossier heeft, niet.
  if (!login.ok) return { ok: false, response: NextResponse.json({ error: 'De databank reageert even niet. Probeer het zo opnieuw.' }, { status: 503 }) }
  if (login.rol === 'admin' || login.staffActief) {
    if (!(await tweedeStapVoltooid(lid.auth_user_id))) return { ok: false, response: NextResponse.json({ error: 'Verificatie vereist', code: '2fa_required' }, { status: 401 }) }
  }
  return { ok: true, lid, admin: createAdminSupabaseClient() }
}

// ── Bestanden ────────────────────────────────────────────────────────────────

/**
 * Een net opgeladen bestand weer weghalen omdat de rij niet aangepast kon worden. Enkel als de
 * rij er zeker niet naar wijst: na een time-out kan de wijziging toch gelukt zijn. Niet kunnen
 * nakijken = laten staan (een los bestand is minder erg dan een verdwenen document).
 */
export async function ruimNieuwOp(admin: Admin, tabel: 'personeel' | 'personeel_documenten', kolom: string, id: string, pad: string): Promise<void> {
  const { data, error } = await admin.from(tabel).select('*').eq('id', id).maybeSingle()
  if (error || (data as Record<string, unknown> | null)?.[kolom] === pad) return
  await admin.storage.from(BUCKET).remove([pad])
}

// ── Audit ────────────────────────────────────────────────────────────────────

export async function audit(admin: Admin, r: {
  personeel_id: string | null; entiteit: string; entiteit_id?: string | null; actie: string
  oud?: unknown; nieuw?: unknown; reden?: string | null; actor_email?: string | null; actor_id?: string | null
}): Promise<void> {
  try {
    await admin.from('personeel_audit').insert({
      personeel_id: r.personeel_id, entiteit: r.entiteit, entiteit_id: r.entiteit_id ?? null, actie: r.actie,
      oud: r.oud ?? null, nieuw: r.nieuw ?? null, reden: r.reden ?? null, actor_email: r.actor_email ?? null, actor_id: r.actor_id ?? null,
    })
  } catch (e) { console.error('[personeel-audit]', e instanceof Error ? e.message : e) }
}

// ── Tarieven en kosten ───────────────────────────────────────────────────────

/** Alle tariefversies. Een leesfout is een fout: zonder tarief lijkt een uur niets te kosten, en wie tarieven wijzigt vertrekt nooit van een lege lijst. */
export async function laadTarieven(admin: Admin, personeelId: string): Promise<Tarief[]> {
  return (await lijstOfFout<Record<string, unknown>>(admin.from('personeel_tarieven').select('*').eq('personeel_id', personeelId).order('geldig_vanaf', { ascending: true }))).map(normaliseerTarief)
}

/**
 * Een nieuwe tariefversie: de lopende afsluiten, dan de nieuwe toevoegen. Lukt een stap niet, dan
 * lopen de afgesloten versies weer zoals ervoor; anders heeft de medewerker vanaf dan geen tarief.
 */
export async function voegTariefToe(admin: Admin, bestaand: Tarief[], afsluiten: { id: string; geldig_tot: string }[], rij: Record<string, unknown>): Promise<Record<string, unknown> & { id: string }> {
  const zetTot = async (id: string, geldig_tot: string | null) => (await admin.from('personeel_tarieven').update({ geldig_tot }).eq('id', id)).error
  const geprobeerd: string[] = []
  const zetTerug = async () => {
    for (const id of geprobeerd) {
      const fout = await zetTot(id, bestaand.find((t) => t.id === id)?.geldig_tot ?? null)
      if (fout) console.error('[personeel-tarief] terugzetten', id, fout.message)
    }
  }
  for (const a of afsluiten) {
    geprobeerd.push(a.id)
    const fout = await zetTot(a.id, a.geldig_tot)
    if (fout) { await zetTerug(); throw new Error(fout.message) }
  }
  const { data, error } = await admin.from('personeel_tarieven').insert(rij).select('*').single()
  if (error || !data) { await zetTerug(); throw new Error(error?.message ?? 'Tarief bewaren mislukt') }
  return data
}

/**
 * De laatste versie weghalen, enkel als er zeker geen goedgekeurde uren mee berekend zijn. De vorige
 * loopt dan weer door, en gaat daarom eerst open: lukt dat niet, dan is er nog niets weg. Even twee
 * open versies kan geen kwaad, want de meest recente telt.
 */
export async function verwijderTarief(admin: Admin, id: string, vorigeId: string | null): Promise<'ok' | 'in_gebruik'> {
  const { count, error } = await admin.from('personeel_sessies').select('id', { count: 'exact', head: true }).eq('tarief_id', id)
  if (error || typeof count !== 'number') throw new Error(error?.message || 'Kon niet nakijken of dit tarief gebruikt is. Probeer het opnieuw.')
  if (count > 0) return 'in_gebruik'
  let vorigTot: string | null = null
  if (vorigeId) {
    const { data: vorige, error: leesFout } = await admin.from('personeel_tarieven').select('geldig_tot').eq('id', vorigeId).single()
    if (leesFout) throw new Error(leesFout.message)
    vorigTot = (vorige as { geldig_tot: string | null }).geldig_tot
    const { error: openFout } = await admin.from('personeel_tarieven').update({ geldig_tot: null }).eq('id', vorigeId)
    if (openFout) throw new Error(openFout.message)
  }
  const { error: wisFout } = await admin.from('personeel_tarieven').delete().eq('id', id)
  if (wisFout) {
    if (vorigeId) {
      const { error: terugFout } = await admin.from('personeel_tarieven').update({ geldig_tot: vorigTot }).eq('id', vorigeId)
      if (terugFout) console.error('[personeel-tarief] terugzetten', vorigeId, terugFout.message)
    }
    throw new Error(wisFout.message)
  }
  return 'ok'
}

type SessieRij = { id: string; start_at: string; eind_at: string | null; pauzes: Pauze[] | null; status: string; kost_bedrag: number | null; client_id: string | null; project: string | null }

/** Goedgekeurde sessies van een maand als werkstukken (met hun vastgelegde kost). */
export async function goedgekeurdeWerkstukken(admin: Admin, personeelId: string, periode: string): Promise<{ werk: Werkstuk[]; ids: string[] }> {
  const van = `${periode}-01`
  const tot = boekdatum(periode)
  // Ruim ophalen (een dag rond de grenzen), daarna exact op Brusselse dag filteren.
  const sessies = await lijstOfFout<SessieRij>(admin.from('personeel_sessies').select('id, start_at, eind_at, pauzes, status, kost_bedrag, client_id, project')
    .eq('personeel_id', personeelId).eq('status', 'goedgekeurd')
    .gte('start_at', `${van}T00:00:00Z`).lte('start_at', `${tot}T23:59:59Z`))
  const werk: Werkstuk[] = []
  const ids: string[] = []
  for (const s of sessies) {
    const dag = dagBrussel(s.start_at)
    if (dag.slice(0, 7) !== periode) continue
    ids.push(s.id)
    werk.push({ dag, minuten: gewerkteMinuten(s), vasteKost: s.kost_bedrag === null ? null : Number(s.kost_bedrag), ref: s.id, client_id: s.client_id, project: s.project })
  }
  return { werk, ids }
}

/**
 * De definitieve personeelskost van één maand (her)boeken in Financiën.
 * Idempotent: zelfde bedrag = geen boeking; ander bedrag = nieuwe versie en de
 * kost in Financiën wordt bijgewerkt; nul = de kost wordt ingetrokken. Elke
 * versie blijft bewaard, zodat een correctie altijd terug te vinden is.
 */
export async function herboekMaand(admin: Admin, personeelId: string, periode: string, actor: string | null, reden: string): Promise<{ actie: string; verschil?: number }> {
  const [pQ, tarieven, { werk, ids }] = await Promise.all([
    admin.from('personeel').select('voornaam, achternaam').eq('id', personeelId).maybeSingle(),
    laadTarieven(admin, personeelId),
    goedgekeurdeWerkstukken(admin, personeelId, periode),
  ])
  const p = rijOfFout<{ voornaam: string | null; achternaam: string | null } | null>(pQ)
  const naam = [p?.voornaam, p?.achternaam].filter(Boolean).join(' ') || 'Medewerker'
  const kost = periodeKost(tarieven, werk, { van: `${periode}-01`, tot: boekdatum(periode) })
  // Wat er al geboekt is: niet te lezen is nooit "nog niets", anders is de kost al aangepast voor de nieuwe versie geweigerd wordt.
  const act = rijOfFout<{ id: string; versie: number; bedrag: number; uren: number; cost_entry_id: string | null } | null>(await admin.from('personeel_kostenposten').select('id, versie, bedrag, uren, cost_entry_id')
    .eq('personeel_id', personeelId).eq('periode', periode).eq('soort', 'definitief').eq('actueel', true).maybeSingle())
  const actueel: ActuelePost | null = act ? { id: act.id, versie: Number(act.versie), bedrag: Number(act.bedrag), uren: Number(act.uren), cost_entry_id: act.cost_entry_id } : null
  const besluit = besluitBoeking(kost, actueel)
  if (besluit.actie === 'geen') return { actie: 'geen' }

  const sleutel = bronSleutel(personeelId, periode)
  const btwPct = tarieven.length ? tarieven[tarieven.length - 1].btw_pct : 0
  const notitie = `Automatisch uit Personeel: ${kost.uren} goedgekeurde uren, ${kost.dagen} gewerkte dagen. Opbouw: ${kost.regels.map((r) => `${r.label} € ${r.bedrag.toFixed(2)}`).join('; ')}.`

  if (besluit.actie === 'intrekken') {
    await admin.from('personeel_kostenposten').update({ actueel: false }).eq('id', besluit.vorigeId)
    const { data: nieuw } = await admin.from('personeel_kostenposten').insert({
      personeel_id: personeelId, periode, soort: 'definitief', bedrag: 0, uren: 0, berekening: kost, sessie_ids: ids,
      versie: (actueel?.versie ?? 0) + 1, actueel: true, vorige_id: besluit.vorigeId, verschil: besluit.verschil, reden, created_by: actor,
    }).select('id').single()
    if (nieuw) await admin.from('personeel_kostenposten').update({ vervangen_door: nieuw.id }).eq('id', besluit.vorigeId)
    await admin.from('cost_entries').delete().eq('bron_sleutel', sleutel)
    await audit(admin, { personeel_id: personeelId, entiteit: 'kostenpost', entiteit_id: periode, actie: 'kost_ingetrokken', oud: { bedrag: actueel?.bedrag }, nieuw: { bedrag: 0 }, reden, actor_email: actor })
    return { actie: 'intrekken', verschil: besluit.verschil }
  }

  // Kost in Financiën aanmaken of bijwerken (één rij per medewerker en maand).
  const kostRij = {
    name: kostNaam(naam, periode), category: 'Personeel', type: 'one_time', cost_date: boekdatum(periode), start_date: null, end_date: null,
    billing_frequency: 'monthly', amount_excl: besluit.bedrag, vat_pct: btwPct, notes: notitie, bron: 'personeel', bron_sleutel: sleutel,
  }
  const bestaandeKost = rijOfFout<{ id: string } | null>(await admin.from('cost_entries').select('id').eq('bron_sleutel', sleutel).maybeSingle())
  let costId: string | null = bestaandeKost?.id ?? null
  if (costId) await admin.from('cost_entries').update(kostRij).eq('id', costId)
  else {
    const { data: ins, error } = await admin.from('cost_entries').insert(kostRij).select('id').single()
    if (error) throw new Error(`Kost boeken in Financiën mislukt: ${error.message}`)
    costId = ins.id
  }

  if (actueel) await admin.from('personeel_kostenposten').update({ actueel: false }).eq('id', actueel.id)
  const { data: post, error: postFout } = await admin.from('personeel_kostenposten').insert({
    personeel_id: personeelId, periode, soort: 'definitief', bedrag: besluit.bedrag, uren: besluit.uren, berekening: kost, sessie_ids: ids,
    versie: besluit.versie, actueel: true, vorige_id: actueel?.id ?? null, verschil: besluit.actie === 'correctie' ? besluit.verschil : besluit.bedrag,
    cost_entry_id: costId, reden, created_by: actor,
  }).select('id').single()
  if (postFout) throw new Error(`Kostenpost bewaren mislukt: ${postFout.message}`)
  if (actueel && post) await admin.from('personeel_kostenposten').update({ vervangen_door: post.id }).eq('id', actueel.id)
  await audit(admin, {
    personeel_id: personeelId, entiteit: 'kostenpost', entiteit_id: periode, actie: besluit.actie === 'nieuw' ? 'kost_geboekt' : 'kost_gecorrigeerd',
    oud: actueel ? { bedrag: actueel.bedrag, uren: actueel.uren, versie: actueel.versie } : null,
    nieuw: { bedrag: besluit.bedrag, uren: besluit.uren, versie: besluit.versie }, reden, actor_email: actor,
  })
  return { actie: besluit.actie, verschil: besluit.actie === 'correctie' ? besluit.verschil : besluit.bedrag }
}

// ── Meldingen ────────────────────────────────────────────────────────────────

/** De instellingen per soort. Lukt het lezen niet, dan de standaard (om te melden) of een fout (`streng`: om te tonen en te bewaren). */
export async function leesMeldingInstellingen(admin: Admin, streng = false): Promise<MeldingInstellingen> {
  try {
    const { data, error } = await admin.from('app_settings').select('value').eq('key', 'personeel_meldingen').maybeSingle()
    if (streng) stopBijLeesfout({ error })
    return normaliseerMeldingInstellingen(data?.value)
  } catch (e) { if (streng) throw e; return normaliseerMeldingInstellingen(null) }
}

/**
 * Een melding: in-app (tabel personeel_meldingen) en/of e-mail, volgens de
 * instellingen per soort. personeel_id null = voor de admins. Een `sleutel`
 * voorkomt dat dezelfde herinnering twee keer vertrekt. Best-effort: een
 * mislukte melding breekt nooit de actie zelf.
 */
export async function meld(admin: Admin, m: { personeel_id: string | null; event: MeldingEvent; titel: string; tekst?: string; link?: string; sleutel?: string; mail?: { tekst: string; knop?: string } }): Promise<void> {
  try {
    const inst = (await leesMeldingInstellingen(admin))[m.event]
    // Documenten komen elke dag opnieuw langs. Weten we niet of er al gemeld is, dan volgt het morgen en vertrekt er nu geen (tweede) mail.
    const dagelijks = m.event === 'documenten'
    if (inst.inapp) {
      const { error } = await admin.from('personeel_meldingen').insert({ personeel_id: m.personeel_id, event: m.event, titel: m.titel, tekst: m.tekst ?? null, link: m.link ?? null, sleutel: m.sleutel ?? null })
      if (error && (/duplicate|unique/i.test(error.message) || dagelijks)) return // al gemeld
    }
    if (!inst.email) return
    let naar: string | null = null
    if (m.personeel_id) {
      const { data } = await admin.from('personeel').select('email, account_status').eq('id', m.personeel_id).maybeSingle()
      if (data?.email && data.account_status !== 'geblokkeerd') naar = data.email
    } else {
      const { data } = await admin.from('app_settings').select('value').eq('key', 'organisatie').maybeSingle()
      naar = ((data?.value as { email?: string } | null)?.email) || process.env.ADMIN_NOTIFY_EMAIL || null
    }
    if (!naar) return
    // Staat de melding in de app uit, dan bewaakt de sleutel in het maillogboek dat dezelfde herinnering maar één keer vertrekt.
    let logId: string | null = null
    if (!inst.inapp && m.sleutel) {
      const { data: log, error } = await admin.from('email_messages').insert({
        to_email: naar, subject: m.titel, body: m.mail?.tekst ?? m.tekst ?? m.titel, kind: 'personeel_melding', audience: 'medewerker', trigger_type: 'auto',
        status: 'bezig', verzend_sleutel: `personeel-${m.sleutel}`,
      }).select('id').single()
      if (error && (/duplicate|unique/i.test(error.message) || dagelijks)) return // al gemaild
      logId = (log as { id: string } | null)?.id ?? null
    }
    const verstuur = async (mail: Parameters<typeof sendEmail>[0]) => {
      const r = await sendEmail(mail)
      if (logId) await admin.from('email_messages').update({ status: r.ok ? 'sent' : 'error', error: r.ok ? null : String(r.error ?? '').slice(0, 300) }).eq('id', logId)
    }
    const link = m.link ? `${baseUrl()}${m.link}` : null
    // Uitgebreide mail (bv. een inboeking met alle details en een knop), of de korte tekst.
    if (m.mail) {
      const opts = { bodyText: m.mail.tekst, ctaText: link ? m.mail.knop ?? 'Openen in de app' : undefined, ctaLink: link ?? undefined }
      await verstuur({ to: naar, subject: m.titel, text: buildEmailText(opts), html: buildEmailHtml(opts) })
      return
    }
    await verstuur({ to: naar, subject: m.titel, text: [m.tekst ?? m.titel, link ? `\n${link}` : ''].join('\n') })
  } catch (e) { console.error('[personeel-melding]', e instanceof Error ? e.message : e) }
}

export { leesPersoon }
