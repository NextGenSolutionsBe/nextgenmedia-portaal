import 'server-only'
import { createHash, randomBytes } from 'crypto'
import { datumRegel, leesHandtekening, controleerNaam } from '@/lib/contracten/tegenhandtekening'
import { baseUrl, sendEmail, sendEmailMetAfzenderTerugval, resendKeyFor, EMAIL_FROM } from '@/lib/email'
import { logPoging, MAIL_BEZIG } from '@/lib/email-poging'
import { mailSleutel } from '@/lib/email-verzoek'
import { buildEmailHtml, buildEmailText } from '@/lib/email-html'
import { handtekeningVoor } from '@/lib/mail-handtekening'
import { MERK_STIJL } from '@/lib/merk-mail'
import { INFO_ADRES } from '@/lib/meetings/meeting-mail'
import { laadMerkGegevens } from '@/lib/merk-mail-server'
import { leesWerking } from '@/lib/werking/instellingen'
import { akkoordVoorwaardenTekst, controleerAkkoord, eigenVoorwaardenVoor, zelfdeVersie, AKKOORD_PRIVACY_TEKST, PRIVACY_PAD, PRIVACY_VERSIE, VOORWAARDEN_URL, type EigenVoorwaarden } from '@/lib/voorwaarden'
import { klantWorkflow, type KlantWorkflow } from './audit'
import { laadRapport } from './audit-server'
import { controleerBuitenApp, controleerKeuze, gekozenTotaal, rapportMail, rapportStand, viaLabel, type RapportStand } from './verkoop-v3'
import { lijstOfFout, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { tochBewaard } from '@/lib/toch-bewaard'
import { haalBestand } from '@/lib/opslag-lezen'

/**
 * Het auditrapport naar de klant (werking versie 3, fase 5): een persoonlijke
 * link zoals een offerte. De klant kiest welke workflows hij neemt en tekent;
 * of het team duidt aan dat het buiten de app getekend werd (mail, papier,
 * bestelbon). Pas daarna kan de deal naar Closed Won.
 *
 * - De link bewaart enkel de SHA-256 van de token (ngs_rapport_links).
 * - Alles wat de klant ziet, gaat door klantWorkflow: nooit de formule, de
 *   uurwaarde of de uurprijs.
 * - Versturen enkel via de MailComposer (voorbeeld en klik), nooit vanzelf.
 * - Na de handtekening: een interne melding naar info@, nooit een mail naar de klant.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any
export const RAPPORT_BUCKET = 'ngs-rapporten'

const RAPPORT_AANGEPAST = 'Het rapport werd net aangepast. Herlaad de pagina en kijk het opnieuw na.'

export class RapportLinkFout extends Error { constructor(m: string, public status = 400) { super(m) } }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const tokenHash = (t: string) => createHash('sha256').update(`ngs-rapport:${t}`).digest('hex')
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
const basis = () => baseUrl().replace(/\/$/, '')
const nu = () => new Date().toISOString()

/** Lukt het lezen niet, dan een fout: anders tekent de klant bij andere voorwaarden of geldt zijn link niet zo lang als in Instellingen staat. */
async function werking(admin: Admin) {
  const { data, error } = await admin.from('app_settings').select('value').eq('key', 'werking').maybeSingle()
  stopBijLeesfout({ error })
  return leesWerking(data?.value)
}

async function systeem(admin: Admin, dealId: string, tekst: string, door: string | null) {
  await admin.from('ngs_deal_notities').insert({ deal_id: dealId, tekst, soort: 'systeem', door }).then(() => null, () => null)
}

/** Wat de klant ziet: per workflow enkel de klantversie, met het id om te kiezen. */
export type PubliekeWorkflow = KlantWorkflow & { id: string; gekozen: boolean | null }

export type RapportVoorKlant = {
  dealId: string; bedrijf: string; contact: string | null; afgerond_op: string | null
  workflows: PubliekeWorkflow[]
  getekend: null | { op: string; door: string | null; via: string | null; workflows: PubliekeWorkflow[]; totaal: number; handtekening: boolean }
  voorwaarden: EigenVoorwaarden | null
  betaling: { tekst: string; versie: string } | null
  nazorgWeken: number
}

type DealRij = {
  id: string; bedrijf: string; contactpersoon: string | null; email: string | null; client_id: string | null; rapport_afgerond_op: string | null
  rapport_getekend_op: string | null; rapport_getekend_door: string | null; rapport_getekend_via: string | null; rapport_akkoord_details: Record<string, unknown> | null
  rapport_handtekening_pad: string | null; rapport_geopend_op: string | null; fase: string; verantwoordelijke: string | null
}
const DEAL_KOL = 'id, bedrijf, contactpersoon, email, client_id, fase, verantwoordelijke, rapport_afgerond_op, rapport_getekend_op, rapport_getekend_door, rapport_getekend_via, rapport_akkoord_details, rapport_handtekening_pad, rapport_geopend_op'

async function leesDeal(admin: Admin, id: unknown): Promise<DealRij> {
  if (typeof id !== 'string' || !UUID.test(id)) throw new RapportLinkFout('Deal niet gevonden.', 404)
  const { data, error } = await admin.from('ngs_deals').select(DEAL_KOL).eq('id', id).is('verwijderd_op', null).maybeSingle()
  if (error && /rapport_getekend|could not find/i.test(error.message)) throw new RapportLinkFout('Het rapport laten tekenen kan pas na de update van de databank.', 503)
  stopBijLeesfout({ error })
  if (!data) throw new RapportLinkFout('Deal niet gevonden.', 404)
  return data as DealRij
}

/** De workflows van het rapport in de klantversie, met wat de klant koos. */
async function klantversie(admin: Admin, dealId: string): Promise<PubliekeWorkflow[]> {
  const r = await laadRapport(admin, dealId)
  // Niet te lezen: een fout, anders lijkt de klant alles genomen te hebben.
  const data = await lijstOfFout<{ id: string; klant_gekozen: boolean | null }>(admin.from('ngs_workflows').select('id, klant_gekozen').eq('deal_id', dealId).is('verwijderd_op', null))
  const keuze = new Map(data.map((w) => [w.id, w.klant_gekozen ?? null]))
  return r.workflows.map((w) => ({ ...klantWorkflow(w, r.processen, r.prijzen), id: w.id, gekozen: keuze.get(w.id) ?? null }))
}

/** De snapshot van wat getekend werd (uit het akkoord), anders de gekozen workflows van nu. */
function getekendeWorkflows(d: DealRij, nuLijst: PubliekeWorkflow[]): PubliekeWorkflow[] {
  const snap = (d.rapport_akkoord_details as { workflows?: PubliekeWorkflow[] } | null)?.workflows
  if (Array.isArray(snap) && snap.length) return snap
  const gekozen = nuLijst.filter((w) => w.gekozen === true)
  return gekozen.length ? gekozen : nuLijst.filter((w) => w.gekozen !== false)
}

async function voorKlant(admin: Admin, d: DealRij): Promise<RapportVoorKlant> {
  const [workflows, w] = await Promise.all([klantversie(admin, d.id), werking(admin)])
  const juridisch = w.juridisch
  const getekend = d.rapport_getekend_op ? getekendeWorkflows(d, workflows) : null
  return {
    dealId: d.id, bedrijf: d.bedrijf, contact: d.contactpersoon, afgerond_op: d.rapport_afgerond_op, workflows,
    getekend: d.rapport_getekend_op && getekend
      ? { op: d.rapport_getekend_op, door: d.rapport_getekend_door, via: d.rapport_getekend_via, workflows: getekend, totaal: gekozenTotaal(getekend), handtekening: !!d.rapport_handtekening_pad }
      : null,
    voorwaarden: eigenVoorwaardenVoor('nextgensolutions', juridisch),
    betaling: juridisch.verwijlintrest.tekst.trim() && juridisch.verwijlintrest.versie.trim() ? juridisch.verwijlintrest : null,
    nazorgWeken: w.levering.nazorg_weken,
  }
}

// ── De persoonlijke link ────────────────────────────────────────────────────

export async function maakRapportLink(admin: Admin, dealId: string, email: string | null, door: string | null, dagen: number): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  const verloopt = new Date(Date.now() + dagen * 86_400_000).toISOString()
  const { error } = await admin.from('ngs_rapport_links').insert({ deal_id: dealId, token_hash: tokenHash(token), email, verloopt_op: verloopt, created_by: door })
  if (error) throw new RapportLinkFout(/ngs_rapport_links|Could not find/.test(error.message) ? 'De persoonlijke link kan pas na de update van de databank.' : error.message, 500)
  return `${basis()}/rapport/${token}`
}

/** Het rapport achter een link, of null (onbekend, verlopen of het rapport is niet meer afgerond). */
export async function rapportVanToken(admin: Admin, token: string): Promise<{ linkId: string; deal: DealRij; rapport: RapportVoorKlant } | null> {
  if (!/^[A-Za-z0-9_-]{30,80}$/.test(token)) return null
  const l = rijOfFout<{ id: string; deal_id: string; verloopt_op: string } | null>(await admin.from('ngs_rapport_links').select('id, deal_id, verloopt_op').eq('token_hash', tokenHash(token)).maybeSingle())
  if (!l) return null
  try {
    const deal = await leesDeal(admin, l.deal_id)
    // Getekend blijft altijd te bekijken; anders enkel zolang de link geldt en het rapport afgerond is.
    if (!deal.rapport_getekend_op && (new Date(l.verloopt_op).getTime() < Date.now() || !deal.rapport_afgerond_op)) return null
    return { linkId: l.id, deal, rapport: await voorKlant(admin, deal) }
  } catch (e) { if (e instanceof RapportLinkFout) return null; throw e }
}

/** De klant opende het rapport (niet het team, geen linkvoorbeeld: dat beslist de pagina). */
export async function registreerRapportGeopend(admin: Admin, linkId: string, dealId: string): Promise<void> {
  const t = nu()
  await admin.from('ngs_rapport_links').update({ geopend_op: t }).eq('id', linkId).is('geopend_op', null)
  const { data } = await admin.from('ngs_deals').update({ rapport_geopend_op: t }).eq('id', dealId).is('rapport_geopend_op', null).select('id')
  if ((data ?? []).length) await systeem(admin, dealId, 'De klant opende het auditrapport', null)
}

// ── Tekenen ─────────────────────────────────────────────────────────────────

/**
 * Er staat al een handtekening. Wie zelf tekende (nog eens geklikt), krijgt zijn bedankje; een ander leest dat het
 * niet zijn naam en niet zijn keuze van workflows is die vaststaat.
 */
function alGetekend(g: NonNullable<RapportVoorKlant['getekend']>, naam: unknown): { op: string; aantal: number; totaal: number } {
  const gelijk = (x: unknown) => String(x ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
  if (g.via !== 'app') throw new RapportLinkFout('Dit rapport staat al als getekend. Herlaad de pagina.', 409)
  if (gelijk(g.door) !== gelijk(naam)) throw new RapportLinkFout(`Dit rapport werd net al getekend door ${g.door ?? 'iemand anders'}. Herlaad de pagina.`, 409)
  return { op: g.op, aantal: g.workflows.length, totaal: g.totaal }
}

/**
 * De klant tekent via de link: naam, de gekozen workflows, beide vinkjes en een
 * handtekening. Voorwaardelijk: twee keer tekenen = één handtekening.
 */
export async function tekenRapport(admin: Admin, token: string, b: Record<string, unknown>, meta: { ip: string | null; ua: string | null }): Promise<{ op: string; aantal: number; totaal: number }> {
  const r = await rapportVanToken(admin, token)
  if (!r) throw new RapportLinkFout('Deze link werkt niet meer. Vraag een nieuwe aan.', 404)
  if (r.deal.rapport_getekend_op) return alGetekend(r.rapport.getekend!, b.naam)
  const naam = controleerNaam(b.naam)
  if (!naam) throw new RapportLinkFout('Vul je voornaam en naam in.')
  const keuze = controleerKeuze(b.workflows, r.rapport.workflows.map((w) => w.id))
  if (!keuze.ok) throw new RapportLinkFout(keuze.fout)
  const akkoord = controleerAkkoord(b)
  if (!akkoord.ok) throw new RapportLinkFout(akkoord.fout)
  if (!zelfdeVersie(r.rapport.voorwaarden, b.voorwaarden_versie)) throw new RapportLinkFout('De algemene voorwaarden werden net aangepast. Herlaad de pagina en lees ze opnieuw.', 409)
  // De klant tekent voor de workflows en prijzen die hij zag: heropend en opnieuw afgerond = eerst herladen.
  if (!r.deal.rapport_afgerond_op || b.rapport_versie !== r.deal.rapport_afgerond_op) throw new RapportLinkFout(RAPPORT_AANGEPAST, 409)
  const hand = leesHandtekening(b.handtekening)
  if (!hand.ok) throw new RapportLinkFout(hand.fout)
  const png = new Uint8Array(Buffer.from(hand.base64, 'base64'))
  const op = nu()
  const pad = `handtekeningen/${r.deal.id}-${op.replace(/[^0-9]/g, '').slice(0, 14)}.png`
  const { error: upErr } = await admin.storage.from(RAPPORT_BUCKET).upload(pad, png, { contentType: 'image/png', upsert: false })
  if (upErr) throw new RapportLinkFout('De handtekening bewaren lukte niet. Probeer het zo opnieuw.', 500)
  const gekozen = r.rapport.workflows.filter((w) => keuze.workflows.includes(w.id)).map((w) => ({ ...w, gekozen: true }))
  const eigen = r.rapport.voorwaarden
  const details = {
    naam, workflows: gekozen, totaal: gekozenTotaal(gekozen), handtekening_sha256: sha(png), ip: meta.ip, ua: meta.ua?.slice(0, 300) ?? null,
    voorwaarden: eigen
      ? { tekst: akkoordVoorwaardenTekst(eigen), url: '', op, versie: eigen.versie, inhoud: eigen.tekst }
      : { tekst: akkoordVoorwaardenTekst(null), url: VOORWAARDEN_URL, op },
    privacy: { tekst: AKKOORD_PRIVACY_TEKST, url: `${basis()}${PRIVACY_PAD}`, versie: PRIVACY_VERSIE, op },
  }
  let { data: gelukt, error } = await admin.from('ngs_deals').update({
    rapport_getekend_op: op, rapport_getekend_door: naam, rapport_getekend_via: 'app', rapport_akkoord_details: details, rapport_handtekening_pad: pad, updated_at: op,
  }).eq('id', r.deal.id).is('rapport_getekend_op', null).eq('rapport_afgerond_op', r.deal.rapport_afgerond_op).select('id')
  // Viel enkel het antwoord weg, dan gaat het gewoon verder: anders weet Levering niet welke workflows de klant nam.
  if (error) {
    gelukt = await tochBewaard(() => admin.from('ngs_deals').select('id').eq('id', r.deal.id).eq('rapport_handtekening_pad', pad))
    if (!gelukt?.length) throw new RapportLinkFout(error.message, 500)
  }
  if (!(gelukt ?? []).length) {
    await admin.storage.from(RAPPORT_BUCKET).remove([pad]).catch(() => null)
    const nog = await rapportVanToken(admin, token)
    const g = nog?.rapport.getekend
    if (!g) throw new RapportLinkFout(RAPPORT_AANGEPAST, 409)
    return alGetekend(g, b.naam)
  }
  await zetKeuze(admin, r.deal.id, keuze.workflows, r.rapport.workflows.map((w) => w.id))
  await systeem(admin, r.deal.id, `Auditrapport getekend door ${naam} in de app: ${gekozen.length} ${gekozen.length === 1 ? 'workflow' : 'workflows'} (${gekozen.map((w) => w.naam).join(', ')}), samen € ${details.totaal.toLocaleString('nl-BE')}`, naam)
  // Interne melding (geen klantmail).
  try {
    const link = `${basis()}/admin/nextgensolutions?deal=${r.deal.id}`
    const tekst = `${r.deal.bedrijf} tekende het auditrapport.\n\nGetekend door: ${naam}\nOp: ${datumRegel(op)}\nWorkflows: ${gekozen.map((w) => `${w.naam}${w.prijs ? ` (€ ${w.prijs.toLocaleString('nl-BE')})` : ''}`).join(', ')}\nSamen: € ${details.totaal.toLocaleString('nl-BE')} excl. btw\n\nVolgende stap: de deal naar Closed Won en de workflows overnemen in Levering.`
    await sendEmail({ to: INFO_ADRES, subject: `Auditrapport getekend: ${r.deal.bedrijf}`.slice(0, 180), text: buildEmailText({ bodyText: tekst, ctaText: 'Deal openen', ctaLink: link, merk: 'nextgensolutions' }), html: buildEmailHtml({ bodyText: tekst, ctaText: 'Deal openen', ctaLink: link, merk: 'nextgensolutions' }), idempotencyKey: `ngs-rapport-getekend-${r.deal.id}` })
  } catch { /* de handtekening staat vast */ }
  await naGetekend(admin, r.deal.id)
  return { op, aantal: gekozen.length, totaal: details.totaal }
}

/** Welke workflows de klant nam (true) en welke niet (false). */
async function zetKeuze(admin: Admin, dealId: string, gekozen: string[], alle: string[]) {
  const niet = alle.filter((id) => !gekozen.includes(id))
  if (gekozen.length) await admin.from('ngs_workflows').update({ klant_gekozen: true, updated_at: nu() }).in('id', gekozen).eq('deal_id', dealId).then(() => null, () => null)
  if (niet.length) await admin.from('ngs_workflows').update({ klant_gekozen: false, updated_at: nu() }).in('id', niet).eq('deal_id', dealId).then(() => null, () => null)
}

/** Na een handtekening: de cadeautaak voor wie ons aanraadde (doorverwijzing), als die er is. */
async function naGetekend(admin: Admin, dealId: string) {
  try { const { cadeauNaTekenen } = await import('@/lib/sales/doorverwijzing-server'); await cadeauNaTekenen(admin, { ngsDealId: dealId }) } catch { /* een extra */ }
}

/** "Getekend buiten de app": per mail, op papier of via een bestelbon, met de workflows die de klant neemt. */
export async function rapportBuitenApp(admin: Admin, dealId: unknown, b: Record<string, unknown>, door: string | null): Promise<void> {
  const d = await leesDeal(admin, dealId)
  if (d.rapport_getekend_op) throw new RapportLinkFout('Het rapport is al getekend.', 409)
  const workflows = d.rapport_afgerond_op ? await klantversie(admin, d.id) : []
  const c = controleerBuitenApp(b, workflows.map((w) => w.id))
  if (!c.ok) throw new RapportLinkFout(c.fout)
  const gekozen = workflows.filter((w) => c.waarde.workflows.includes(w.id)).map((w) => ({ ...w, gekozen: true }))
  const op = nu()
  let { data, error } = await admin.from('ngs_deals').update({
    rapport_getekend_op: op, rapport_getekend_door: door, rapport_getekend_via: c.waarde.via, rapport_bestelbon: c.waarde.bestelbon, rapport_getekend_notitie: c.waarde.notitie,
    rapport_akkoord_details: { workflows: gekozen, totaal: gekozenTotaal(gekozen), buiten_app: true }, updated_at: op,
  }).eq('id', d.id).is('rapport_getekend_op', null).select('id')
  if (error) {
    data = await tochBewaard(() => admin.from('ngs_deals').select('id').eq('id', d.id).eq('rapport_getekend_op', op))
    if (!data?.length) throw new RapportLinkFout(error.message, 500)
  }
  if (!(data ?? []).length) return
  if (workflows.length) await zetKeuze(admin, d.id, c.waarde.workflows, workflows.map((w) => w.id))
  const via = viaLabel(c.waarde.via)?.toLowerCase() ?? 'buiten de app'
  await systeem(admin, d.id, `Auditrapport getekend ${via}${c.waarde.bestelbon ? ` (bestelbon ${c.waarde.bestelbon})` : ''}${gekozen.length ? `: ${gekozen.map((w) => w.naam).join(', ')}` : ''}${c.waarde.notitie ? ` · ${c.waarde.notitie}` : ''}`, door)
  await naGetekend(admin, d.id)
}

/** Een handtekening "buiten de app" terugzetten (vergissing). Een handtekening in de app blijft altijd staan. */
export async function rapportBuitenAppTerug(admin: Admin, dealId: unknown, door: string | null): Promise<void> {
  const d = await leesDeal(admin, dealId)
  if (!d.rapport_getekend_op) return
  if (d.rapport_getekend_via === 'app') throw new RapportLinkFout('De klant tekende in de app: die handtekening blijft staan.', 409)
  if (d.fase === 'won') throw new RapportLinkFout('De deal staat al in Closed Won. Zet die eerst terug.', 409)
  const { error } = await admin.from('ngs_deals').update({ rapport_getekend_op: null, rapport_getekend_door: null, rapport_getekend_via: null, rapport_bestelbon: null, rapport_getekend_notitie: null, rapport_akkoord_details: null, updated_at: nu() }).eq('id', d.id)
  if (error) throw new Error(error.message)
  await admin.from('ngs_workflows').update({ klant_gekozen: null }).eq('deal_id', d.id).then(() => null, () => null)
  await systeem(admin, d.id, 'Getekend buiten de app: teruggezet', door)
}

// ── Voor het dealvenster ────────────────────────────────────────────────────

export type RapportAkkoord = {
  stand: RapportStand
  afgerond: boolean
  links: { email: string | null; created_at: string; geopend_op: string | null; verloopt_op: string }[]
  getekend: RapportVoorKlant['getekend'] & { bestelbon?: string | null; notitie?: string | null } | null
  workflows: PubliekeWorkflow[]
}

export async function rapportAkkoord(admin: Admin, dealId: unknown): Promise<RapportAkkoord> {
  const d = await leesDeal(admin, dealId)
  const [l, workflows, extraR] = await Promise.all([
    lijstOfFout<RapportAkkoord['links'][number]>(admin.from('ngs_rapport_links').select('email, created_at, geopend_op, verloopt_op').eq('deal_id', d.id).order('created_at', { ascending: false }).limit(20)),
    d.rapport_afgerond_op || d.rapport_getekend_op ? klantversie(admin, d.id) : Promise.resolve([] as PubliekeWorkflow[]),
    admin.from('ngs_deals').select('rapport_bestelbon, rapport_getekend_notitie').eq('id', d.id).maybeSingle(),
  ])
  const extra = rijOfFout(extraR)
  const g = d.rapport_getekend_op ? getekendeWorkflows(d, workflows) : null
  return {
    stand: rapportStand(d, l.length > 0), afgerond: !!d.rapport_afgerond_op, links: l, workflows,
    getekend: d.rapport_getekend_op && g ? {
      op: d.rapport_getekend_op, door: d.rapport_getekend_door, via: d.rapport_getekend_via, workflows: g, totaal: gekozenTotaal(g), handtekening: !!d.rapport_handtekening_pad,
      bestelbon: (extra as { rapport_bestelbon?: string | null } | null)?.rapport_bestelbon ?? null, notitie: (extra as { rapport_getekend_notitie?: string | null } | null)?.rapport_getekend_notitie ?? null,
    } : null,
  }
}

/** De handtekening (png) voor de pdf met het akkoord. Hapert de opslag, dan een fout: geen getekend rapport zonder handtekening. */
export async function handtekeningVan(admin: Admin, pad: string | null): Promise<Uint8Array | null> {
  if (!pad) return null
  const data = await haalBestand(admin.storage.from(RAPPORT_BUCKET).download(pad))
  return data ? new Uint8Array(await data.arrayBuffer()) : null
}

/** Het akkoord voor de pdf (enkel na een handtekening). */
export async function akkoordVoorPdf(admin: Admin, d: Pick<DealRij, 'rapport_getekend_op' | 'rapport_getekend_door' | 'rapport_getekend_via' | 'rapport_handtekening_pad' | 'rapport_akkoord_details'>, nuLijst: PubliekeWorkflow[]) {
  if (!d.rapport_getekend_op) return null
  const ws = getekendeWorkflows(d as DealRij, nuLijst)
  return { naam: d.rapport_getekend_door, op: datumRegel(d.rapport_getekend_op), via: d.rapport_getekend_via, workflows: ws.map((w) => ({ naam: w.naam, prijs: w.prijs })), totaal: gekozenTotaal(ws), handtekening: await handtekeningVan(admin, d.rapport_handtekening_pad) }
}

// ── Mailen ──────────────────────────────────────────────────────────────────

/** Het voorstel voor de mail (enkel een voorstel; aanpassen en versturen in het mailvenster). */
export async function rapportMailVoorstel(admin: Admin, dealId: unknown, afzender: string | null) {
  const d = await leesDeal(admin, dealId)
  if (!d.rapport_afgerond_op) throw new RapportLinkFout('Rond het rapport eerst af.')
  if (d.rapport_getekend_op) throw new RapportLinkFout('Het rapport is al getekend.', 409)
  const [w, { count, error }] = await Promise.all([
    werking(admin),
    admin.from('ngs_workflows').select('id', { count: 'exact', head: true }).eq('deal_id', d.id).is('verwijderd_op', null),
  ])
  stopBijLeesfout({ error })
  const m = rapportMail({ contact: d.contactpersoon, bedrijf: d.bedrijf, workflows: count ?? 0, afzender, dagen: w.klantcontact.rapport_link_dagen })
  return { aan: d.email ?? '', ...m, client_id: d.client_id, dagen: w.klantcontact.rapport_link_dagen }
}

/**
 * De mail aan de klant, vanuit de MailComposer (voorbeeld en knop Versturen;
 * nooit automatisch). De knop opent een nieuwe persoonlijke link. Het E-mail
 * Center bewaart de mail zonder de link.
 */
export async function verstuurRapportMail(admin: Admin, dealId: unknown, b: Record<string, unknown>, door: { userId: string; email: string | null; naam: string | null }): Promise<{ id: string | null; verstuurd_op: string; al_verstuurd?: boolean }> {
  const d = await leesDeal(admin, dealId)
  if (!d.rapport_afgerond_op) throw new RapportLinkFout('Rond het rapport eerst af.')
  if (d.rapport_getekend_op) throw new RapportLinkFout('Het rapport is al getekend.', 409)
  const aan = String(b.to_email ?? '').trim().toLowerCase()
  if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(aan)) throw new RapportLinkFout('Vul één geldig e-mailadres in.')
  const onderwerp = String(b.subject ?? '').trim().slice(0, 200)
  const tekst = String(b.body ?? '')
  if (!onderwerp) throw new RapportLinkFout('Het onderwerp is verplicht.')
  const sleutel = typeof b.verzend_sleutel === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(b.verzend_sleutel) ? b.verzend_sleutel : null
  let mislukt: string | null = null
  if (sleutel) {
    const al = rijOfFout<{ id: string; status: string; created_at: string } | null>(await admin.from('email_messages').select('id, status, created_at').eq('verzend_sleutel', sleutel).maybeSingle())
    if (al?.status === 'sent') return { id: al.id, verstuurd_op: al.created_at, al_verstuurd: true }
    if (al?.status === 'bezig') throw new RapportLinkFout(MAIL_BEZIG, 409)
    if (al?.status === 'error') mislukt = al.id
  }
  const w = await werking(admin)
  const merk = b.merk === 'nextgenmedia' ? 'nextgenmedia' as const : 'nextgensolutions' as const
  const van = merk === 'nextgenmedia' ? EMAIL_FROM : MERK_STIJL[merk].van
  const knop = String(b.cta_text ?? '').trim() || 'Rapport bekijken en tekenen'
  const url = await maakRapportLink(admin, d.id, aan, door.naam ?? door.email, w.klantcontact.rapport_link_dagen)
  await laadMerkGegevens()
  const handtekening = handtekeningVoor(door.email, merk)
  const html = buildEmailHtml({ bodyText: tekst, ctaText: knop, ctaLink: url, merk, handtekening })
  const text = buildEmailText({ bodyText: tekst, ctaText: knop, ctaLink: url, merk, handtekening })
  const htmlLog = buildEmailHtml({ bodyText: tekst, ctaText: knop, ctaLink: `${basis()}/rapport/(persoonlijke link)`, merk, handtekening })
  const t = () => new Date().toISOString()
  const log = await logPoging(admin, mislukt, {
    to_email: aan, to_client_id: d.client_id, subject: onderwerp, body: tekst, html: htmlLog, from_email: van, kind: 'ngs_rapport', audience: 'extern',
    related_id: d.id, verzend_sleutel: sleutel, sent_by: door.userId, sent_by_email: door.email, updated_at: t(),
  })
  if (log.fout) throw new RapportLinkFout(log.fout, log.status)
  const logId = log.id
  // De persoonlijke link is elke keer anders: de sleutel gaat over wat er getypt is, niet over de link.
  const res = await sendEmailMetAfzenderTerugval({
    to: aan, subject: onderwerp, text, html, from: van, apiKey: resendKeyFor(merk),
    idempotencyKey: mailSleutel(sleutel, [aan, onderwerp, tekst, knop, merk]),
  })
  if (logId) await admin.from('email_messages').update({ status: res.ok ? 'sent' : 'error', error: res.ok ? null : res.error ?? 'Onbekende fout', provider_id: res.id ?? null, updated_at: t() }).eq('id', logId)
  if (!res.ok) throw new RapportLinkFout(res.error || 'Verzenden mislukt')
  await systeem(admin, d.id, `Auditrapport gestuurd naar ${aan} (persoonlijke link, ${w.klantcontact.rapport_link_dagen} dagen)`, door.naam ?? door.email)
  return { id: logId, verstuurd_op: t() }
}
