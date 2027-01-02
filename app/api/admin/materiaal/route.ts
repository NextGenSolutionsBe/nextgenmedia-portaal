import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import { safeMessage } from '@/lib/api-error'
import { sendEmail, EMAIL_FROM } from '@/lib/email'
import { buildEmailHtml, buildEmailText } from '@/lib/email-html'
import { mailUitgeleend, mailTeruggebracht, typeUitPersoneel, ONTLENER_TYPES, type Uitlening } from '@/lib/materiaal/model'
import { regelsUit } from '@/lib/materiaal/factuur'
import { lijstOfFout, nietTeLezen, rijOfFout } from '@/lib/leesfout'
import { isGewoonPad } from '@/lib/veilig-pad'
import { leesGetal } from '@/lib/getal'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Materiaalbeheer & uitleenregistratie.
 *  GET  → materiaal, categorieën, ontleners (personeel = centrale bron + externen),
 *         uitleningen en activiteiten.
 *  POST → acties. Rechten (backend, niet enkel knoppen):
 *    · bekijken     — alles zien
 *    · goedkeuren   — uitlenen, terugnemen, mail opnieuw, corrigeren (standaard enkel beheerders)
 *    · instellingen — materiaal, categorieën en medewerkers beheren
 * Atomair: een unieke index laat nooit twee actieve uitleningen per item toe;
 * terugnemen werkt enkel op een nog openstaande uitlening; elke handeling heeft
 * een actie_sleutel zodat dubbelklikken of opnieuw proberen niets dubbel doet.
 * Een mislukte mail maakt de registratie nooit ongedaan.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; storage: any }
const UUID = /^[0-9a-f-]{36}$/i
const ISO = /^\d{4}-\d{2}-\d{2}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const BUCKET = 'documenten'
const tekst = (v: unknown, max = 500) => { const t = String(v ?? '').trim(); return t ? t.slice(0, max) : null }
/** Lijstje (inhoud, kenmerken): uit een array of een tekstvak met één per regel; leeg = null. */
const lijstVan = (v: unknown) => { const l = regelsUit(v); return l.length ? l : null }
const FACTUUR_PAD = /^materiaal\/facturen\/[0-9a-f-]{36}\/[^/]{1,200}$/i
// Kolommen van 22 nov 2026: ontbreken ze nog (vóór de migratie), dan bewaren we zonder.
const NIEUWE_KOLOMMEN = ['omschrijving', 'inhoud', 'kenmerken', 'leverancier', 'factuurnummer', 'garantie_tot', 'factuur_pad', 'factuur_naam']
const zonderNieuw = <T extends Record<string, unknown>>(v: T) => Object.fromEntries(Object.entries(v).filter(([k]) => !NIEUWE_KOLOMMEN.includes(k))) as T
const kolomOntbreekt = (e: { message?: string } | null) => !!e && /column|could not find/i.test(e.message ?? '') && NIEUWE_KOLOMMEN.some((k) => (e.message ?? '').includes(k))
const tijdstip = (v: unknown): string | null => { if (!v) return null; const d = new Date(String(v)); return Number.isNaN(d.getTime()) ? null : d.toISOString() }

async function rechten() {
  const [bekijken, uitlenen, beheren] = await Promise.all([magIk('materiaal', 'bekijken'), magIk('materiaal', 'goedkeuren'), magIk('materiaal', 'instellingen')])
  const p = bekijken ?? uitlenen ?? beheren
  return { persoon: p, bekijken: !!(bekijken || uitlenen || beheren), uitlenen: !!uitlenen, beheren: !!beheren }
}
const wie = (p: { naam: string | null; email: string } | null) => (p ? p.naam || p.email : null)

async function log(admin: Admin, rij: { soort: string; item_id?: string | null; ontlener_id?: string | null; uitlening_id?: string | null; door: string | null; opmerking?: string | null; meta?: Record<string, unknown> | null }) {
  await admin.from('materiaal_activiteiten').insert({ ...rij, op: new Date().toISOString() })
}

/** Personeel is de centrale bron: elke medewerker krijgt automatisch een ontlener (naam en e-mail volgen Personeel). Geeft wie daar een e-mailadres heeft. */
async function syncPersoneel(admin: Admin): Promise<Set<string>> {
  const [mensen, ontl] = await Promise.all([
    lijstOfFout<{ id: string; voornaam: string; achternaam: string | null; email: string | null; telefoon: string | null; type: string; actief: boolean }>(admin.from('personeel').select('id, voornaam, achternaam, email, telefoon, type, actief')),
    lijstOfFout<Record<string, unknown>>(admin.from('materiaal_ontleners').select('id, personeel_id, voornaam, achternaam, email, telefoon, type, gearchiveerd_op').not('personeel_id', 'is', null)),
  ])
  const per = new Map(ontl.map((o) => [String(o.personeel_id), o]))
  for (const m of mensen) {
    const o = per.get(m.id)
    if (!o) {
      if (m.actief === false) continue
      await admin.from('materiaal_ontleners').upsert({ personeel_id: m.id, voornaam: m.voornaam, achternaam: m.achternaam, email: m.email, telefoon: m.telefoon, type: typeUitPersoneel(m.type) }, { onConflict: 'personeel_id', ignoreDuplicates: true })
    } else if (o.voornaam !== m.voornaam || (o.achternaam ?? null) !== (m.achternaam ?? null) || (m.email && o.email !== m.email)) {
      await admin.from('materiaal_ontleners').update({ voornaam: m.voornaam, achternaam: m.achternaam, ...(m.email ? { email: m.email } : {}), updated_at: new Date().toISOString() }).eq('id', o.id)
    }
  }
  return new Set(mensen.filter((m) => m.email).map((m) => m.id))
}

export async function GET() {
  try {
    const r = await rechten()
    if (!r.bekijken) return NextResponse.json({ error: 'Geen toegang tot Materiaalbeheer.' }, { status: 403 })
    const admin = createAdminSupabaseClient() as unknown as Admin
    // Personeel is een gemak, geen vereiste.
    const metAdres = await syncPersoneel(admin).catch(() => new Set<string>())
    const [items, categorieen, ontleners, uitleningen, activiteiten] = await Promise.all([
      lijstOfFout<Record<string, unknown> & { id: string; foto_pad: string | null }>(admin.from('materiaal_items').select('*').order('naam')),
      lijstOfFout(admin.from('materiaal_categorieen').select('*').order('volgorde').order('naam')),
      lijstOfFout<Record<string, unknown> & { personeel_id: string | null }>(admin.from('materiaal_ontleners').select('*').order('voornaam')),
      lijstOfFout(admin.from('materiaal_uitleningen').select('*').order('uitgeleend_op', { ascending: false }).limit(5000)),
      lijstOfFout(admin.from('materiaal_activiteiten').select('*').order('op', { ascending: false }).limit(2000)),
    ])
    // Foto's: tijdelijke links (privé-bucket).
    const metFoto = items.filter((i) => i.foto_pad)
    const urls = new Map<string, string>()
    if (metFoto.length) {
      const { data } = await admin.storage.from(BUCKET).createSignedUrls(metFoto.map((i) => i.foto_pad), 3600)
      for (const [i, d] of ((data ?? []) as { signedUrl?: string }[]).entries()) if (d?.signedUrl) urls.set(metFoto[i].id, d.signedUrl)
    }
    return NextResponse.json({
      items: items.map((i) => ({ ...i, foto_url: urls.get(i.id) ?? null })),
      // Een adres uit Personeel pas je daar aan: hier aangepast stond meteen daarna het oude er weer.
      categorieen, ontleners: ontleners.map((o) => ({ ...o, email_uit_personeel: !!o.personeel_id && metAdres.has(o.personeel_id) })), uitleningen, activiteiten,
      kan: { uitlenen: r.uitlenen, beheren: r.beheren }, ik: wie(r.persoon),
    })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

type Ontlener = { id: string; voornaam: string; achternaam: string | null; email: string | null }
type Item = { id: string; naam: string }

/** Mail versturen en de status op de uitlening(en) bijhouden. Een mislukte mail laat de registratie staan. */
async function verstuurMail(admin: Admin, soort: 'uit' | 'terug', ontlener: Ontlener, uitleningIds: string[], onderwerp: string, body: string, door: string | null): Promise<'verzonden' | 'mislukt' | 'geen_email'> {
  const kol = soort === 'uit' ? 'mail_uit' : 'mail_terug'
  if (!ontlener.email || !EMAIL.test(ontlener.email)) {
    await admin.from('materiaal_uitleningen').update({ [`${kol}_status`]: 'geen_email', [`${kol}_fout`]: 'Geen geldig e-mailadres', [`${kol}_op`]: new Date().toISOString() }).in('id', uitleningIds)
    return 'geen_email'
  }
  await admin.from('materiaal_uitleningen').update({ [`${kol}_status`]: 'bezig', [`${kol}_fout`]: null }).in('id', uitleningIds)
  const html = buildEmailHtml({ bodyText: body }), text = buildEmailText({ bodyText: body })
  const res = await sendEmail({ to: ontlener.email, subject: onderwerp, text, html })
  await admin.from('materiaal_uitleningen').update({ [`${kol}_status`]: res.ok ? 'verzonden' : 'mislukt', [`${kol}_fout`]: res.ok ? null : res.error ?? 'Onbekende fout', [`${kol}_id`]: res.id ?? null, [`${kol}_op`]: new Date().toISOString() }).in('id', uitleningIds)
  try { await admin.from('email_messages').insert({ to_email: ontlener.email, subject: onderwerp, body, html, from_email: EMAIL_FROM, kind: 'materiaal', audience: 'medewerker', status: res.ok ? 'sent' : 'error', error: res.ok ? null : res.error, provider_id: res.id ?? null, sent_by_email: door, related_id: uitleningIds[0] }) } catch { /* logboek E-mailcenter is een extra */ }
  return res.ok ? 'verzonden' : 'mislukt'
}

/** Wie en wat voor de mail. Lukt het lezen niet, dan vertrekt er geen halve mail: ze staat op mislukt en kan opnieuw. */
async function voorDeMail(admin: Admin, soort: 'uit' | 'terug', u: Uitlening): Promise<{ ontlener: Ontlener | null; item: Item | null } | null> {
  const [o, i] = await Promise.all([admin.from('materiaal_ontleners').select('id, voornaam, achternaam, email').eq('id', u.ontlener_id).maybeSingle(), admin.from('materiaal_items').select('id, naam').eq('id', u.item_id).maybeSingle()])
  if (!o.error && !i.error) return { ontlener: o.data, item: i.data }
  const kol = soort === 'uit' ? 'mail_uit' : 'mail_terug'
  await admin.from('materiaal_uitleningen').update({ [`${kol}_status`]: 'mislukt', [`${kol}_fout`]: 'De gegevens voor de mail konden niet gelezen worden.', [`${kol}_op`]: new Date().toISOString() }).eq('id', u.id)
  return null
}

export async function POST(req: NextRequest) {
  try {
    const r = await rechten()
    if (!r.bekijken) return NextResponse.json({ error: 'Geen toegang tot Materiaalbeheer.' }, { status: 403 })
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const actie = String(b.actie ?? '')
    const admin = createAdminSupabaseClient() as unknown as Admin
    const ik = wie(r.persoon)
    const nu = new Date().toISOString()
    const mag = (soort: 'uitlenen' | 'beheren') => (r[soort] ? null : NextResponse.json({ error: soort === 'uitlenen' ? 'Enkel een bevoegde beheerder kan materiaal uitlenen of terugnemen.' : 'Enkel een beheerder kan materiaal en medewerkers beheren.' }, { status: 403 }))

    // ── Uitlenen (één of meerdere items aan dezelfde persoon) ──
    if (actie === 'uitlenen') {
      const nee = mag('uitlenen'); if (nee) return nee
      const ids = (Array.isArray(b.item_ids) ? b.item_ids : [b.item_id]).map(String).filter((x) => UUID.test(x))
      const ontlenerId = String(b.ontlener_id ?? '')
      const sleutel = typeof b.sleutel === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(b.sleutel) ? b.sleutel : null
      if (!ids.length) return NextResponse.json({ error: 'Kies het materiaal.' }, { status: 400 })
      if (!UUID.test(ontlenerId)) return NextResponse.json({ error: 'Kies aan wie je uitleent.' }, { status: 400 })
      if (!sleutel) return NextResponse.json({ error: 'Ongeldige handeling — herlaad het venster.' }, { status: 400 })
      const op = tijdstip(b.uitgeleend_op) ?? nu
      const verwacht = typeof b.verwacht_terug === 'string' && ISO.test(b.verwacht_terug) ? b.verwacht_terug : null
      const opmerking = tekst(b.opmerking, 1000)
      const { data: ontlener, error: ontlenerFout } = await admin.from('materiaal_ontleners').select('id, voornaam, achternaam, email, gearchiveerd_op').eq('id', ontlenerId).maybeSingle()
      nietTeLezen(ontlenerFout)
      if (!ontlener) return NextResponse.json({ error: 'Medewerker niet gevonden.' }, { status: 404 })
      if (ontlener.gearchiveerd_op) return NextResponse.json({ error: 'Deze medewerker is gearchiveerd.' }, { status: 400 })
      const items = await lijstOfFout<Item & { gearchiveerd_op: string | null }>(admin.from('materiaal_items').select('id, naam, gearchiveerd_op').in('id', ids))
      const gelukt: { uitlening_id: string; item: Item; nieuw: boolean }[] = []; const fouten: string[] = []
      let hapert = false
      const nietGelukt = (i: Item) => fouten.push(`${i.naam} kon niet uitgeleend worden, probeer het opnieuw`)
      for (const id of ids) {
        const item = items.find((x) => x.id === id)
        if (!item) { fouten.push('Onbekend materiaal'); continue }
        if (item.gearchiveerd_op) { fouten.push(`${item.naam} is gearchiveerd`); continue }
        if (hapert) { nietGelukt(item); continue }
        const actieSleutel = `${sleutel}:${id}`
        const { data, error } = await admin.from('materiaal_uitleningen').insert({ item_id: id, ontlener_id: ontlenerId, uitgeleend_op: op, verwacht_terug: verwacht, opmerking, uitgeleend_door: ik, actie_sleutel: actieSleutel }).select('id').single()
        if (error) {
          if (/actie_sleutel/.test(error.message) || (error.code === '23505' && /actie_sleutel/.test(String(error.details ?? '')))) {
            // Dezelfde handeling liep al (dubbelklik/netwerk): niets dubbel, geen tweede mail.
            const { data: al } = await admin.from('materiaal_uitleningen').select('id').eq('actie_sleutel', actieSleutel).maybeSingle()
            if (al) { gelukt.push({ uitlening_id: al.id, item, nieuw: false }); continue }
          }
          if (error.code === '23505') { fouten.push(`${item.naam} is al uitgeleend`); continue }
          // Hapert de databank, dan proberen we de rest niet meer. Wat al uitgeleend is, krijgt zo toch zijn mail.
          console.error('[materiaal] uitlenen:', error.message)
          hapert = true; nietGelukt(item); continue
        }
        gelukt.push({ uitlening_id: data.id, item, nieuw: true })
        await log(admin, { soort: 'uitgeleend', item_id: id, ontlener_id: ontlenerId, uitlening_id: data.id, door: ik, opmerking, meta: { uitgeleend_op: op, verwacht_terug: verwacht } })
      }
      const nieuw = gelukt.filter((g) => g.nieuw)
      let mail: string | null = null
      if (nieuw.length) {
        const m = mailUitgeleend(ontlener.voornaam, nieuw.map((g) => ({ naam: g.item.naam, uitgeleend_op: op, verwacht_terug: verwacht })))
        mail = await verstuurMail(admin, 'uit', ontlener, nieuw.map((g) => g.uitlening_id), m.onderwerp, m.tekst, ik)
      }
      if (!gelukt.length) return NextResponse.json({ error: fouten.join(' · ') || 'Niets uitgeleend.' }, { status: 409 })
      return NextResponse.json({ ok: true, uitgeleend: gelukt.length, fouten, mail })
    }

    // ── Terugnemen (één item, één klik + bevestiging) ──
    if (actie === 'terugnemen') {
      const nee = mag('uitlenen'); if (nee) return nee
      const uid = String(b.uitlening_id ?? '')
      if (!UUID.test(uid)) return NextResponse.json({ error: 'Onbekende uitlening.' }, { status: 400 })
      const op = tijdstip(b.teruggebracht_op) ?? nu
      const terugOpmerking = tekst(b.terug_opmerking, 1000)
      // Atomair: enkel een nog openstaande uitlening — een tweede klik vindt niets meer.
      const { data: rijen, error } = await admin.from('materiaal_uitleningen').update({ teruggebracht_op: op, terug_opmerking: terugOpmerking, teruggenomen_door: ik }).eq('id', uid).is('teruggebracht_op', null).is('geannuleerd_op', null).select('*')
      if (error) throw new Error(error.message)
      const u = ((rijen ?? []) as Uitlening[])[0]
      if (!u) return NextResponse.json({ error: 'Dit materiaal is al als teruggebracht geregistreerd.', code: 'al_terug' }, { status: 409 })
      await log(admin, { soort: 'teruggebracht', item_id: u.item_id, ontlener_id: u.ontlener_id, uitlening_id: u.id, door: ik, opmerking: terugOpmerking, meta: { teruggebracht_op: op } })
      const g = await voorDeMail(admin, 'terug', u)
      if (!g) return NextResponse.json({ ok: true, mail: 'mislukt' })
      const { ontlener, item } = g
      const m = mailTeruggebracht(ontlener?.voornaam ?? '', { naam: item?.naam ?? 'Materiaal', uitgeleend_op: u.uitgeleend_op, teruggebracht_op: op })
      const mail = ontlener ? await verstuurMail(admin, 'terug', ontlener, [u.id], m.onderwerp, m.tekst, ik) : null
      return NextResponse.json({ ok: true, mail })
    }

    // ── Mislukte mail opnieuw verzenden ──
    if (actie === 'mail.opnieuw') {
      const nee = mag('uitlenen'); if (nee) return nee
      const uid = String(b.uitlening_id ?? ''); const soort = b.soort === 'terug' ? 'terug' : 'uit'
      const kol = soort === 'uit' ? 'mail_uit_status' : 'mail_terug_status'
      // Enkel een mislukte (of zonder adres) mail; tegelijk klikken verstuurt maar één keer.
      const { data: rijen, error } = await admin.from('materiaal_uitleningen').update({ [kol]: 'bezig' }).eq('id', uid).in(kol, ['mislukt', 'geen_email']).select('*')
      if (error) throw new Error(error.message)
      const u = ((rijen ?? []) as Uitlening[])[0]
      if (!u) return NextResponse.json({ error: 'Deze mail is niet mislukt of wordt al verstuurd.' }, { status: 409 })
      if (soort === 'terug' && !u.teruggebracht_op) return NextResponse.json({ error: 'Nog niet teruggebracht.' }, { status: 400 })
      const g = await voorDeMail(admin, soort, u)
      if (!g) return NextResponse.json({ ok: true, mail: 'mislukt' })
      const { ontlener, item } = g
      const m = soort === 'uit' ? mailUitgeleend(ontlener?.voornaam ?? '', [{ naam: item?.naam ?? 'Materiaal', uitgeleend_op: u.uitgeleend_op, verwacht_terug: u.verwacht_terug }]) : mailTeruggebracht(ontlener?.voornaam ?? '', { naam: item?.naam ?? 'Materiaal', uitgeleend_op: u.uitgeleend_op, teruggebracht_op: u.teruggebracht_op })
      const mail = ontlener ? await verstuurMail(admin, soort, ontlener, [u.id], m.onderwerp, m.tekst, ik) : 'mislukt'
      await log(admin, { soort: 'mail_opnieuw', item_id: u.item_id, ontlener_id: u.ontlener_id, uitlening_id: u.id, door: ik, meta: { soort, resultaat: mail } })
      return NextResponse.json({ ok: true, mail })
    }

    // ── Correctie of annulering van een foutieve registratie (met audittrail) ──
    if (actie === 'uitlening.corrigeer' || actie === 'uitlening.annuleer') {
      const nee = mag('uitlenen'); if (nee) return nee
      const uid = String(b.uitlening_id ?? '')
      const reden = tekst(b.reden, 500)
      if (!UUID.test(uid)) return NextResponse.json({ error: 'Onbekende uitlening.' }, { status: 400 })
      if (!reden) return NextResponse.json({ error: 'Geef de reden van de correctie.' }, { status: 400 })
      const { data: oud, error: oudFout } = await admin.from('materiaal_uitleningen').select('*').eq('id', uid).maybeSingle()
      nietTeLezen(oudFout)
      if (!oud) return NextResponse.json({ error: 'Onbekende uitlening.' }, { status: 404 })
      if (oud.geannuleerd_op) return NextResponse.json({ error: 'Deze registratie is al geannuleerd.' }, { status: 409 })
      if (actie === 'uitlening.annuleer') {
        const { data: rij, error } = await admin.from('materiaal_uitleningen').update({ geannuleerd_op: nu, geannuleerd_door: ik, annuleer_reden: reden }).eq('id', uid).is('geannuleerd_op', null).select('id')
        if (error) throw new Error(error.message)
        if (!rij?.length) return NextResponse.json({ error: 'Deze registratie is al geannuleerd.' }, { status: 409 })
        await log(admin, { soort: 'geannuleerd', item_id: oud.item_id, ontlener_id: oud.ontlener_id, uitlening_id: uid, door: ik, opmerking: reden, meta: { oud } })
        return NextResponse.json({ ok: true })
      }
      const patch: Record<string, unknown> = {}
      if ('uitgeleend_op' in b) { const t = tijdstip(b.uitgeleend_op); if (!t) return NextResponse.json({ error: 'Ongeldige uitleendatum.' }, { status: 400 }); patch.uitgeleend_op = t }
      if ('verwacht_terug' in b) patch.verwacht_terug = typeof b.verwacht_terug === 'string' && ISO.test(b.verwacht_terug) ? b.verwacht_terug : null
      if ('teruggebracht_op' in b && oud.teruggebracht_op) { const t = tijdstip(b.teruggebracht_op); if (!t) return NextResponse.json({ error: 'Ongeldige retourdatum.' }, { status: 400 }); patch.teruggebracht_op = t }
      if ('opmerking' in b) patch.opmerking = tekst(b.opmerking, 1000)
      if (!Object.keys(patch).length) return NextResponse.json({ error: 'Niets gewijzigd.' }, { status: 400 })
      const terug = String(patch.teruggebracht_op ?? oud.teruggebracht_op ?? ''), uit = String(patch.uitgeleend_op ?? oud.uitgeleend_op)
      if (terug && terug < uit) return NextResponse.json({ error: 'De retourdatum ligt vóór de uitleendatum.' }, { status: 400 })
      const { error } = await admin.from('materiaal_uitleningen').update(patch).eq('id', uid)
      if (error) throw new Error(error.message)
      await log(admin, { soort: 'correctie', item_id: oud.item_id, ontlener_id: oud.ontlener_id, uitlening_id: uid, door: ik, opmerking: reden, meta: { oud: Object.fromEntries(Object.keys(patch).map((k) => [k, oud[k]])), nieuw: patch } })
      return NextResponse.json({ ok: true })
    }

    // ── Vanaf hier: beheer (materiaal, categorieën, medewerkers) ──
    const nee = mag('beheren'); if (nee) return nee

    if (actie === 'item.maak' || actie === 'item.wijzig') {
      const id = String(b.id ?? '')
      const oud = actie === 'item.wijzig' ? rijOfFout<Record<string, unknown> | null>(await admin.from('materiaal_items').select('*').eq('id', id).maybeSingle()) : null
      if (actie === 'item.wijzig' && !oud) return NextResponse.json({ error: 'Materiaal niet gevonden.' }, { status: 404 })
      // Bij wijzigen komt enkel mee wat in het venster veranderde; de rest blijft zoals het bewaard staat.
      const w: Record<string, unknown> = { ...oud, ...b }
      const naam = tekst(w.naam, 160)
      const categorie = typeof w.categorie_id === 'string' && UUID.test(w.categorie_id) ? w.categorie_id : null
      if (!naam) return NextResponse.json({ error: 'Geef het materiaal een naam.' }, { status: 400 })
      if (!categorie) return NextResponse.json({ error: 'Kies een categorie.' }, { status: 400 })
      const waarde = leesGetal(w.aankoopwaarde)
      if (String(w.aankoopwaarde ?? '').trim() && (waarde === null || waarde < 0)) return NextResponse.json({ error: 'De waarde is geen geldig bedrag.' }, { status: 400 })
      const alles: Record<string, unknown> = {
        naam, categorie_id: categorie, merk: tekst(w.merk, 120), model: tekst(w.model, 120), serienummer: tekst(w.serienummer, 120),
        aankoopdatum: typeof w.aankoopdatum === 'string' && ISO.test(w.aankoopdatum) ? w.aankoopdatum : null, aankoopwaarde: waarde === null ? null : Math.round(waarde * 100) / 100, opmerkingen: tekst(w.opmerkingen, 2000),
        // Wat het is, wat erbij zit en de aankoop (ook uit de factuur gelezen).
        omschrijving: tekst(w.omschrijving, 1000), inhoud: lijstVan(w.inhoud), kenmerken: lijstVan(w.kenmerken),
        leverancier: tekst(w.leverancier, 160), factuurnummer: tekst(w.factuurnummer, 80),
        garantie_tot: typeof w.garantie_tot === 'string' && ISO.test(w.garantie_tot) ? w.garantie_tot : null,
      }
      const velden = oud ? Object.fromEntries(Object.entries(alles).filter(([k]) => k in b)) : alles
      // De factuur: een net opgeladen bestand (moet echt in de opslag staan) of weghalen. Anders blijft ze zoals ze is.
      const f = b.factuur as { pad?: unknown; naam?: unknown } | null | undefined
      if (f && typeof f.pad === 'string') {
        if (!FACTUUR_PAD.test(f.pad) || !isGewoonPad(f.pad)) return NextResponse.json({ error: 'De factuur is niet goed opgeladen. Probeer opnieuw.' }, { status: 400 })
        const map = f.pad.split('/').slice(0, 3).join('/')
        const { data: bestanden } = await admin.storage.from(BUCKET).list(map, { limit: 5 })
        if (!((bestanden ?? []) as { name: string }[]).some((x) => `${map}/${x.name}` === f.pad)) return NextResponse.json({ error: 'De factuur is niet (volledig) opgeladen. Probeer opnieuw.' }, { status: 400 })
        velden.factuur_pad = f.pad
        velden.factuur_naam = typeof f.naam === 'string' && f.naam.trim() ? f.naam.trim().slice(0, 200) : f.pad.split('/').pop()
      } else if (b.factuur_weg === true) { velden.factuur_pad = null; velden.factuur_naam = null }
      if (actie === 'item.maak') {
        // Zelfde serienummer twee keer = waarschijnlijk dubbel geregistreerd.
        if (velden.serienummer) { const al = rijOfFout<Item | null>(await admin.from('materiaal_items').select('id, naam').eq('serienummer', velden.serienummer).is('gearchiveerd_op', null).limit(1).maybeSingle()); if (al) return NextResponse.json({ error: `Serienummer ${velden.serienummer} is al geregistreerd (${al.naam}).` }, { status: 409 }) }
        let { data, error } = await admin.from('materiaal_items').insert({ ...velden, created_by: ik }).select('id').single()
        if (kolomOntbreekt(error)) ({ data, error } = await admin.from('materiaal_items').insert({ ...zonderNieuw(velden), created_by: ik }).select('id').single())
        if (error) throw new Error(error.message)
        await log(admin, { soort: 'item_toegevoegd', item_id: data.id, door: ik, meta: velden })
        return NextResponse.json({ ok: true, id: data.id })
      }
      let { error } = await admin.from('materiaal_items').update({ ...velden, updated_at: nu }).eq('id', id)
      if (kolomOntbreekt(error)) ({ error } = await admin.from('materiaal_items').update({ ...zonderNieuw(velden), updated_at: nu }).eq('id', id))
      if (error) throw new Error(error.message)
      const gewijzigd = Object.fromEntries(Object.entries(velden).filter(([k, v]) => String(oud?.[k] ?? '') !== String(v ?? '')))
      if (Object.keys(gewijzigd).length) await log(admin, { soort: 'item_gewijzigd', item_id: id, door: ik, meta: { oud: Object.fromEntries(Object.keys(gewijzigd).map((k) => [k, oud?.[k]])), nieuw: gewijzigd } })
      return NextResponse.json({ ok: true, id })
    }
    if (actie === 'item.archiveer' || actie === 'item.herstel') {
      const id = String(b.id ?? '')
      if (actie === 'item.archiveer') {
        const act = rijOfFout(await admin.from('materiaal_uitleningen').select('id').eq('item_id', id).is('teruggebracht_op', null).is('geannuleerd_op', null).maybeSingle())
        if (act) return NextResponse.json({ error: 'Dit materiaal is uitgeleend. Neem het eerst terug.' }, { status: 409 })
      }
      const { error } = await admin.from('materiaal_items').update(actie === 'item.archiveer' ? { gearchiveerd_op: nu, gearchiveerd_door: ik } : { gearchiveerd_op: null, gearchiveerd_door: null }).eq('id', id)
      if (error) throw new Error(error.message)
      await log(admin, { soort: actie === 'item.archiveer' ? 'item_gearchiveerd' : 'item_hersteld', item_id: id, door: ik })
      return NextResponse.json({ ok: true })
    }
    if (actie === 'categorie.maak') {
      const naam = tekst(b.naam, 60)
      if (!naam) return NextResponse.json({ error: 'Geef de categorie een naam.' }, { status: 400 })
      const { data, error } = await admin.from('materiaal_categorieen').insert({ naam }).select('id').single()
      if (error) return NextResponse.json({ error: /duplicate|unique/i.test(error.message) ? 'Die categorie bestaat al.' : error.message }, { status: 400 })
      return NextResponse.json({ ok: true, id: data.id })
    }
    if (actie === 'ontlener.maak' || actie === 'ontlener.wijzig') {
      const id = String(b.id ?? '')
      const oud = actie === 'ontlener.wijzig' ? rijOfFout<Record<string, unknown> | null>(await admin.from('materiaal_ontleners').select('*').eq('id', id).maybeSingle()) : null
      if (actie === 'ontlener.wijzig' && !oud) return NextResponse.json({ error: 'Medewerker niet gevonden.' }, { status: 404 })
      const w: Record<string, unknown> = { ...oud, ...b }
      const voornaam = tekst(w.voornaam, 80), achternaam = tekst(w.achternaam, 80), email = tekst(w.email, 200)
      if (!voornaam || !achternaam) return NextResponse.json({ error: 'Voornaam en achternaam zijn verplicht.' }, { status: 400 })
      if (!email || !EMAIL.test(email)) return NextResponse.json({ error: 'Een geldig e-mailadres is nodig voor de bevestigingsmails.' }, { status: 400 })
      const type = ONTLENER_TYPES.some((t) => t.key === w.type) ? w.type : null
      const velden = { voornaam, achternaam, email, telefoon: tekst(w.telefoon, 40), type }
      if (actie === 'ontlener.maak') {
        const al = rijOfFout<{ voornaam: string; achternaam: string | null } | null>(await admin.from('materiaal_ontleners').select('id, voornaam, achternaam').ilike('email', email).limit(1).maybeSingle())
        if (al) return NextResponse.json({ error: `${al.voornaam} ${al.achternaam ?? ''} staat al in de lijst met dit e-mailadres.`.trim() }, { status: 409 })
        const { data, error } = await admin.from('materiaal_ontleners').insert({ ...velden, created_by: ik }).select('id').single()
        if (error) throw new Error(error.message)
        await log(admin, { soort: 'ontlener_toegevoegd', ontlener_id: data.id, door: ik, meta: velden })
        return NextResponse.json({ ok: true, id: data.id })
      }
      // Gekoppeld aan Personeel: naam komt uit Personeel (één bron); e-mail, telefoon en type mogen hier. Enkel wat meekomt, verandert.
      const patch = Object.fromEntries(Object.entries(oud?.personeel_id ? { email, telefoon: velden.telefoon, type } : velden).filter(([k]) => k in b))
      if (!Object.keys(patch).length) return NextResponse.json({ ok: true, id })
      const { error } = await admin.from('materiaal_ontleners').update({ ...patch, updated_at: nu }).eq('id', id)
      if (error) throw new Error(error.message)
      await log(admin, { soort: 'ontlener_gewijzigd', ontlener_id: id, door: ik, meta: { oud: Object.fromEntries(Object.keys(patch).map((k) => [k, oud?.[k]])), nieuw: patch } })
      return NextResponse.json({ ok: true, id })
    }
    if (actie === 'ontlener.archiveer' || actie === 'ontlener.herstel') {
      const id = String(b.id ?? '')
      if (actie === 'ontlener.archiveer') {
        const act = rijOfFout(await admin.from('materiaal_uitleningen').select('id').eq('ontlener_id', id).is('teruggebracht_op', null).is('geannuleerd_op', null).limit(1).maybeSingle())
        if (act) return NextResponse.json({ error: 'Deze persoon heeft nog materiaal in gebruik.' }, { status: 409 })
      }
      const { error } = await admin.from('materiaal_ontleners').update({ gearchiveerd_op: actie === 'ontlener.archiveer' ? nu : null }).eq('id', id)
      if (error) throw new Error(error.message)
      await log(admin, { soort: 'ontlener_gearchiveerd', ontlener_id: id, door: ik, meta: { gearchiveerd: actie === 'ontlener.archiveer' } })
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}
