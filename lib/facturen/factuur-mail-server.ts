// De factuur per mail (server-only, 21 dec 2026).
//
// Voorstel (GET) en versturen (POST) vanuit de MailComposer; na een Peppol-verzending
// vertrekt dezelfde mail vanzelf als bevestiging (peppolBevestiging). Altijd met
// invoices@ in bcc. Ging de factuur niet via Peppol, dan gaat de pdf ook naar
// Clearfacts (één keer per nummer); via Peppol nooit (staat er al).
// Bij het versturen: dezelfde factuur als de pdf en Peppol (bereidFactuur),
// de pdf (en de xml van Peppol als de factuur zo vertrok) bewaard bij een
// persoonlijke link /factuur/<token> (enkel de SHA-256, 365 dagen), en een mail
// in de huisstijl met de knop "Bekijk factuur", de QR-code om te betalen en een
// linkje naar de algemene voorwaarden. In het E-mail Center zonder de link.
// Geen enkele factuur wordt hier aangepast.

import 'server-only'
import QRCode from 'qrcode'
import { createHash, randomBytes } from 'node:crypto'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { baseUrl, sendEmailMetAfzenderTerugval, EMAIL_FROM, resendKeyFor } from '@/lib/email'
import { buildEmailHtml, buildEmailText } from '@/lib/email-html'
import { handtekeningVoor } from '@/lib/mail-handtekening'
import { MERK_STIJL } from '@/lib/merk-mail'
import { laadMerkGegevens } from '@/lib/merk-mail-server'
import { bereidFactuur, isVoorbereid, type Voorbereid } from './factuur-server'
import { docWoord, factuurBestandsnaam } from './factuur-document'
import { maakFactuurPdf } from './factuur-pdf'
import { laatsteVerzending, recommandXml } from './peppol-server'
import { FACTUUR_BCC, LINK_DAGEN, VERKOOPFACTUUR_KOP, betaalBlokHtml, betaalTekst, clearfactsNaMail, factuurBlokHtml, factuurMailVoorstel, mailInfo, type FactuurMailInfo } from './factuur-mail'
import { naarClearfacts } from './clearfacts-verkoop-server'
import { VOORWAARDEN_URL } from './voorwaarden'
import { lijstOfFout, rijOfFout } from '@/lib/leesfout'

type Admin = ReturnType<typeof createAdminSupabaseClient>
const BUCKET = 'documenten'
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export const tokenHash = (t: string) => createHash('sha256').update(t).digest('hex')
const isToken = (t: string) => /^[A-Za-z0-9_-]{40,60}$/.test(t)

export type FactuurLink = {
  id: string; item_id: string; nummer: string; merk: string; info: FactuurMailInfo; pdf_pad: string; pdf_naam: string
  xml_pad: string | null; aan: string; status: string; verloopt_op: string; verstuurd_door: string | null; created_at: string
}
const VELDEN = 'id, item_id, nummer, merk, info, pdf_pad, pdf_naam, xml_pad, aan, status, verloopt_op, verstuurd_door, created_at'

/** Ging deze factuur (zelfde nummer) via Peppol? Dan de verzending, voor de xml. */
async function peppolVan(admin: Admin, v: Voorbereid) {
  const z = await laatsteVerzending(admin, [v.item.id])
  return z && z.status === 'verstuurd' && z.nummer === v.nummer ? z : null
}

type Fout = { status: number; body: Record<string, unknown> }
async function voorbereiden(admin: Admin, o: { id: string; nummer?: string | null; merk?: string | null }): Promise<Fout | { v: Voorbereid & { doc: NonNullable<Voorbereid['doc']> } }> {
  const v = await bereidFactuur(admin, { id: o.id, veld: o.nummer ?? null, merk: o.merk ?? null })
  if (!isVoorbereid(v)) return v
  if (!v.merk) return { status: 400, body: { error: 'Kies of de factuur in de huisstijl van NextGenMedia of NextGenSolutions komt.', code: 'merk' } }
  if (v.fouten.length > 0 || !v.doc) return { status: 422, body: { error: v.fouten[0] ?? 'De factuur kan niet gemaakt worden.', fouten: v.fouten } }
  return { v: v as Voorbereid & { doc: NonNullable<Voorbereid['doc']> } }
}

/** Het voorstel voor de MailComposer (de afzender sluit af met zijn voornaam). */
export async function factuurMailVoorbereid(admin: Admin, o: { id: string; nummer?: string | null; merk?: string | null; naam?: string | null }) {
  const r = await voorbereiden(admin, o)
  if ('status' in r) return r
  const { v } = r
  const peppol = await peppolVan(admin, v)
  const info = mailInfo(v.doc, !!peppol)
  const voorstel = factuurMailVoorstel(info, { contact: v.doc.klant.contact, afzender: o.naam ?? null })
  const { data: eerder } = await admin.from('factuur_links').select('aan, created_at, status').eq('item_id', v.item.id).eq('status', 'verstuurd').order('created_at', { ascending: false }).limit(5)
  // Voorbeeld in de MailComposer: dezelfde blokken als in de mail, de QR-code als afbeelding in de pagina.
  const qrVoorbeeld = info.qr ? await QRCode.toDataURL(info.qr, { margin: 1, width: 240 }).catch(() => null) : null
  return {
    status: 200,
    body: {
      aan: v.doc.klant.email ?? '', ...voorstel, merk: v.doc.merk, nummer: v.nummer, bedrag: info.bedrag,
      bijlagen: [factuurBestandsnaam(v.doc), ...(peppol ? [`${docWoord(v.doc)} ${v.nummer}.xml`] : [])],
      viaPeppol: !!peppol, eerder: eerder ?? [],
      blokHtml: factuurBlokHtml(info), naKnopHtml: betaalBlokHtml(info, { qrUrl: qrVoorbeeld, voorwaarden: VOORWAARDEN_URL }),
    },
  }
}

/** Mails die voor dit item vertrokken (voor Factuur maken). */
export async function factuurMails(admin: Admin, itemIds: string[]) {
  const ids = itemIds.filter(Boolean)
  if (!ids.length) return []
  return lijstOfFout(admin.from('factuur_links').select('nummer, aan, status, verstuurd_door, created_at').in('item_id', ids).eq('status', 'verstuurd').order('created_at', { ascending: false }).limit(10))
}

type Door = { id: string | null; email: string | null }

export async function verstuurFactuurMail(admin: Admin, o: {
  id: string; nummer?: string | null; merk?: string | null
  aan: string; onderwerp: string; tekst: string; knop: string; sleutel: string | null; magUitreiken: boolean
  door: { id: string; email: string | null }
}): Promise<Fout> {
  const aan = o.aan.trim()
  const onderwerp = o.onderwerp.trim().slice(0, 200)
  if (!EMAIL.test(aan)) return { status: 400, body: { error: 'Vul een geldig e-mailadres in.' } }
  if (!onderwerp) return { status: 400, body: { error: 'Het onderwerp is verplicht.' } }
  if (/\{\{\s*[a-z_]+\s*\}\}/i.test(`${onderwerp}\n${o.tekst}`)) return { status: 400, body: { error: 'De mail bevat nog een niet ingevulde code tussen {{ }}.' } }

  const al = await alVerstuurd(admin, o.sleutel)
  if (al) return al

  const r = await voorbereiden(admin, o)
  if ('status' in r) return r
  const { v } = r
  if (!v.gefactureerd && !o.magUitreiken) return { status: 403, body: { error: 'Je mag facturen niet versturen.' } }
  const peppol = await peppolVan(admin, v)
  return verstuur(admin, v, peppol, { aan, onderwerp, tekst: () => o.tekst, knop: o.knop, sleutel: o.sleutel, door: o.door, vanzelf: false })
}

/**
 * De bevestigingsmail na een Peppol-verzending (vanzelf, op vraag 21 dec 2026):
 * dezelfde mail als Per mail sturen, naar het facturatieadres van de klant, met
 * invoices@ in bcc. Gaat nooit naar Clearfacts (de factuur staat er via Peppol).
 * Eén keer per Peppol-verzending (sleutel peppol-<verzending>).
 */
export async function peppolBevestiging(admin: Admin, o: {
  id: string; nummer: string; merk: string | null; verzendingId: string
  door: Door; naam: string | null
}): Promise<{ ok: true; aan: string } | { ok: false; reden: string }> {
  const sleutel = `peppol-${o.verzendingId}`.slice(0, 64)
  // Peppol is al vertrokken. Niet te lezen: dan houdt de unieke sleutel zelf een tweede mail tegen.
  const al = await alVerstuurd(admin, sleutel).catch(() => null)
  if (al) return al.status === 200 ? { ok: true, aan: '' } : { ok: false, reden: String(al.body.error ?? 'Al bezig.') }
  const r = await voorbereiden(admin, { id: o.id, nummer: o.nummer, merk: o.merk })
  if ('status' in r) return { ok: false, reden: String(r.body.error ?? 'De factuur kon niet gemaakt worden.') }
  const { v } = r
  const aan = (v.doc.klant.email ?? '').trim()
  if (!EMAIL.test(aan)) return { ok: false, reden: 'Er staat geen e-mailadres bij de klant.' }
  const peppol = await peppolVan(admin, v)
  if (!peppol) return { ok: false, reden: 'De Peppol-verzending is niet gevonden.' }
  const info = mailInfo(v.doc, true)
  const basis = factuurMailVoorstel(info, { contact: v.doc.klant.contact, afzender: o.naam })
  const u = await verstuur(admin, v, peppol, {
    aan, onderwerp: basis.onderwerp, knop: basis.knop, sleutel, door: o.door, vanzelf: true,
    tekst: (xml) => factuurMailVoorstel(info, { contact: v.doc.klant.contact, afzender: o.naam, xml }).tekst,
  })
  return u.status === 200 ? { ok: true, aan } : { ok: false, reden: String(u.body.error ?? 'Versturen mislukt') }
}

// Van elke factuurmail komt een kopie in invoices@: enkel daar zie je of ze echt vertrok.
const ONZEKER = `Het is niet zeker of de mail vertrok. Kijk of de kopie in ${FACTUUR_BCC} zit voor je opnieuw verstuurt.`

/** Een mail die zeker niet vertrok, geeft haar sleutel vrij: opnieuw op Versturen klikken moet kunnen. */
async function geefSleutelVrij(admin: Admin, sleutel: string | null) {
  if (!sleutel) return
  await Promise.all([
    admin.from('factuur_links').update({ verzend_sleutel: null }).eq('verzend_sleutel', sleutel).eq('status', 'mislukt'),
    admin.from('email_messages').update({ verzend_sleutel: null }).eq('verzend_sleutel', sleutel).eq('status', 'error').eq('kind', 'factuur'),
  ])
}

/** Zelfde sleutel = één mail (dubbelklik, opnieuw proberen). Weten we niet of ze al vertrok, dan een fout en vertrekt er niets. */
async function alVerstuurd(admin: Admin, sleutel: string | null): Promise<Fout | null> {
  if (!sleutel) return null
  const al = rijOfFout(await admin.from('factuur_links').select('id, status, created_at').eq('verzend_sleutel', sleutel).maybeSingle())
  if (al && (al as { status: string }).status === 'verstuurd') return { status: 200, body: { ok: true, al_verstuurd: true, verstuurd_op: (al as { created_at: string }).created_at } }
  if (!al) return null
  const rij = al as { status: string; created_at: string }
  if (rij.status === 'mislukt') { await geefSleutelVrij(admin, sleutel); return null }
  // Afgebroken tijdens het versturen, of geen duidelijk antwoord: nooit stil een tweede mail.
  if (rij.status === 'onzeker' || Date.now() - new Date(rij.created_at).getTime() > 2 * 60_000) return { status: 409, body: { error: ONZEKER } }
  return { status: 409, body: { error: 'Deze mail wordt al verstuurd. Wacht even en vernieuw.' } }
}

async function verstuur(admin: Admin, v: Voorbereid & { doc: NonNullable<Voorbereid['doc']> }, peppol: Awaited<ReturnType<typeof peppolVan>>, o: {
  aan: string; onderwerp: string; tekst: (xml: boolean) => string; knop: string; sleutel: string | null; door: Door; vanzelf: boolean
}): Promise<Fout> {
  const { aan, onderwerp } = o
  const doc = v.doc
  const info = mailInfo(doc, !!peppol)

  // De bestanden zoals ze bij deze mail horen.
  const token = randomBytes(32).toString('base64url')
  const linkId = crypto.randomUUID()
  const pdfPad = `verkoopfacturen/mail/${linkId}.pdf`
  const pdfNaam = factuurBestandsnaam(doc)
  const pdf = await maakFactuurPdf(doc)
  const up = await admin.storage.from(BUCKET).upload(pdfPad, pdf, { contentType: 'application/pdf', upsert: false })
  if (up.error) return { status: 500, body: { error: 'De pdf kon niet bewaard worden. Er is niets verstuurd.' } }
  let xmlPad: string | null = null
  if (peppol?.recommand_id) {
    const xml = await recommandXml(peppol.recommand_id)
    if (xml) {
      const p = `verkoopfacturen/mail/${linkId}.xml`
      // De bucket laat geen application/xml toe: als tekst bewaard, met .xml in de naam.
      const ux = await admin.storage.from(BUCKET).upload(p, new TextEncoder().encode(xml), { contentType: 'text/plain', upsert: false })
      if (!ux.error) xmlPad = p
      else console.error('[factuurmail:xml]', v.nummer, ux.error.message)
    } else console.error('[factuurmail:xml]', v.nummer, 'geen xml van Recommand')
  }
  const tekst = o.tekst(!!xmlPad)

  const nu = new Date()
  const { error: le } = await admin.from('factuur_links').insert({
    id: linkId, token_hash: tokenHash(token), item_id: v.item.id, invoice_id: v.item.invoice_id, nummer: v.nummer, merk: doc.merk,
    info, pdf_pad: pdfPad, pdf_naam: pdfNaam, xml_pad: xmlPad, aan, verzend_sleutel: o.sleutel, status: 'bezig',
    verloopt_op: new Date(nu.getTime() + LINK_DAGEN * 86_400_000).toISOString(), verstuurd_door: o.door.email,
  })
  if (le) {
    if (le.code === '23505') return { status: 409, body: { error: 'Deze mail wordt al verstuurd. Wacht even en vernieuw.' } }
    return { status: 500, body: { error: 'De link kon niet bewaard worden. Er is niets verstuurd.' } }
  }

  const basis = baseUrl()
  const link = `${basis}/factuur/${token}`
  const qrUrl = info.qr ? `${basis}/factuur/${token}/qr` : null
  const merk = doc.merk
  await laadMerkGegevens()
  const handtekening = handtekeningVoor(o.door.email, merk)
  const knop = o.knop.trim() || `Bekijk ${docWoord(doc).toLowerCase()}`
  const opts = {
    bodyText: tekst, ctaText: knop, ctaLink: link, merk, handtekening,
    blokHtml: factuurBlokHtml(info), naKnopHtml: betaalBlokHtml(info, { qrUrl, voorwaarden: VOORWAARDEN_URL }), naKnopTekst: betaalTekst(info, VOORWAARDEN_URL),
  }
  const html = buildEmailHtml(opts)
  const text = buildEmailText(opts)
  const zonderLink = (s: string) => s.split(link).join(`${basis}/factuur/(persoonlijke link)`).split(qrUrl ?? '\u0000').join(`${basis}/factuur/(persoonlijke link)/qr`)

  // Bijlagen: korte links naar de privébucket (Resend haalt ze zelf op).
  const bijlagen: { filename: string; path: string }[] = []
  const { data: pl } = await admin.storage.from(BUCKET).createSignedUrl(pdfPad, 3600)
  if (!pl?.signedUrl) { await admin.from('factuur_links').update({ status: 'mislukt', verzend_sleutel: null }).eq('id', linkId); return { status: 500, body: { error: 'De pdf staat niet in de opslag. Er is niets verstuurd.' } } }
  bijlagen.push({ filename: pdfNaam, path: pl.signedUrl })
  if (xmlPad) {
    const { data: xl } = await admin.storage.from(BUCKET).createSignedUrl(xmlPad, 3600)
    if (xl?.signedUrl) bijlagen.push({ filename: `${docWoord(doc)} ${v.nummer}.xml`, path: xl.signedUrl })
  }

  const van = merk === 'nextgenmedia' ? EMAIL_FROM : MERK_STIJL[merk].van
  const t = () => new Date().toISOString()
  let logId: string | null = null
  try {
    const { data: rij } = await admin.from('email_messages').insert({
      to_email: aan, to_client_id: v.item.detail.klant?.id ?? null, subject: onderwerp, body: zonderLink(tekst), html: zonderLink(html), from_email: van,
      bcc: FACTUUR_BCC, kind: 'factuur', audience: 'client', trigger_type: o.vanzelf ? 'event' : 'manual',
      related_id: v.item.invoice_id ?? null, verzend_sleutel: o.sleutel, status: 'bezig',
      sent_by: o.door.id, sent_by_email: o.door.email, updated_at: t(),
    }).select('id').single()
    logId = (rij as { id: string } | null)?.id ?? null
  } catch { /* logboek mag het versturen niet tegenhouden */ }

  const res = await sendEmailMetAfzenderTerugval({
    to: aan, subject: onderwerp, text, html, from: merk === 'nextgenmedia' ? null : van, apiKey: resendKeyFor(merk),
    // invoices@ in bcc (de verstuurde factuur staat daar ook); de kop laat de aankoopfacturen deze mail overslaan.
    bcc: aan.toLowerCase() === FACTUUR_BCC ? null : [FACTUUR_BCC], headers: { [VERKOOPFACTUUR_KOP]: v.nummer },
    attachments: bijlagen,
    // Per poging: elke poging heeft een eigen link, en dezelfde sleutel met een andere mail weigert Resend.
    // Dubbel versturen houdt verzend_sleutel op factuur_links tegen.
    idempotencyKey: `factuurmail-${linkId}`,
  })
  if (logId) await admin.from('email_messages').update({ status: res.ok ? 'sent' : res.onzeker ? 'onzeker' : 'error', error: res.ok ? null : res.onzeker ? ONZEKER : res.error ?? 'Onbekende fout', provider_id: res.id ?? null, updated_at: t() }).eq('id', logId)
  await admin.from('factuur_links').update({ status: res.ok ? 'verstuurd' : res.onzeker ? 'onzeker' : 'mislukt', email_id: logId }).eq('id', linkId)
  if (!res.ok && res.onzeker) return { status: 409, body: { error: ONZEKER } }
  if (!res.ok) await geefSleutelVrij(admin, o.sleutel)
  if (!res.ok) return { status: 400, body: { error: res.error || 'Verzenden mislukt' } }

  // Zonder Peppol (bv. een buitenlandse klant): dezelfde pdf ook naar Clearfacts, één keer per factuurnummer.
  // Via Peppol staat ze er al; een tweede kopie gaf een dubbel (2027-0018).
  const naarCf = clearfactsNaMail({ viaPeppol: !!peppol, gefactureerd: v.gefactureerd })
  let clearfactsMislukt = false
  if (naarCf) {
    try {
      const u = await naarClearfacts(admin, {
        nummer: v.nummer, itemId: v.item.id, invoiceId: v.item.invoice_id, recurringId: v.item.recurring_id, maand: v.item.maand, kanaal: 'pdf',
        pdf, door: o.door.email ?? 'de app',
      })
      if (!u.ok) console.error('[factuurmail:clearfacts]', v.nummer, u.fout)
      // Staat de kopie klaar, dan probeert de planner ze opnieuw en toont Factuur maken de stand. Anders weet niemand het, tenzij dit antwoord het zegt.
      clearfactsMislukt = !u.ok && u.rij === null
    } catch (e) { clearfactsMislukt = true; console.error('[factuurmail:clearfacts]', e) }
  }
  return { status: 200, body: { ok: true, id: logId, nummer: v.nummer, credit: !!v.doc?.credit, xml: !!xmlPad, clearfacts: naarCf, clearfacts_mislukt: clearfactsMislukt, verstuurd_op: t() } }
}

/** De link van de klant (publieke pagina en downloads). null = onbekend, verlopen of een mail die niet vertrok. */
export async function leesFactuurLink(admin: Admin, token: string): Promise<FactuurLink | null> {
  if (!isToken(token)) return null
  const l = rijOfFout(await admin.from('factuur_links').select(VELDEN).eq('token_hash', tokenHash(token)).neq('status', 'mislukt').maybeSingle()) as FactuurLink | null
  if (!l || new Date(l.verloopt_op).getTime() < Date.now()) return null
  return l
}
