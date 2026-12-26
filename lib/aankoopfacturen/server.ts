import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { ImapFlow } from 'imapflow'
import { simpleParser, type AddressObject, type ParsedMail } from 'mailparser'
import { factuurMailboxen, koppelVariabelen, mailDatum, veiligeFout, type Mailbox } from '@/lib/mail-opvolging/mailboxen'
import { vandaagBrussel } from '@/lib/facturatie/planner-model'
import { AiFout, leesAankoopFactuur } from './ai'
import { maakMailPdf } from './mail-pdf'
import { gmailKop, gmailRuw, gmailToken, gmailZoek, type GmailKop } from './gmail'
import { isKostSoort, leesRegimes, type BtwRegime, type Regimes } from './beroepskosten'
import { sendEmail, type SendResult } from '@/lib/email'
import { leesOmTeWijzigen } from '@/lib/app-instelling'
import { lijstOfFout, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { isWeigering } from '@/lib/rij-per-rij'
import {
  EERSTE_KEER_DAGEN, FACTUUR_MAILBOXEN, MAILTEKST_INDEX, beslisMailtekst, mailtekstNaam, mailtekstVoorPdf, tekstKandidaat, MAX_MAIL_BYTES, MAX_PDF_BYTES, MAX_PDFS_PER_MAIL, bepaalEntiteit, beslisPdf, clearfactsAdres, clearfactsMail, clearfactsStand,
  factuurSleutel, heeftPdf, downloadNaam, isEigenVerkoopfactuur, isFactuurMailbox, isGevoeligeMailbox, isPdfDeel, leesClearfacts, leesMappen, lijktPdf, magGevoeligOpenen, mailTelt, mapNaam, pdfNamen,
  portaalLink, portaalStand, scanSleutel,
  sorteerTeVerwerken, veiligeNaam, viaInvoices, wachtNaWeigering, WEIGERING,
  RONDE_PLANNER_MS, TE_ZWAAR, TijdOp, aiLimiet, beslisTeZwaar, leesHalverwege, mappenVolgorde, naBijlage, pogingModus, pogingTerug, rondeTijden, startPoging, teltAlsPoging,
  type AankoopFactuur, type AankoopStatus, type ClearfactsInstellingen, type Entiteit, type EntiteitFilter, type Halverwege, type Lezing, type Portaal, type PortaalStand, type Ritme, type RondeTijden,
} from './model'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; storage: { from: (b: string) => any } }

export const BUCKET = 'aankoopfacturen'
export const OPGELADEN = 'opgeladen'
const INSTELLINGEN = 'aankoopfacturen'
const KOPPEN = ['delivered-to', 'x-original-to', 'envelope-to', 'x-forwarded-to', 'x-ngm-verkoopfactuur']
const KOLOMMEN = 'id, mailbox, van_email, van_naam, onderwerp, ontvangen_op, bestandsnaam, grootte, leverancier, omschrijving, factuurnummer, factuurdatum, vervaldatum, bedrag_incl, bedrag_excl, munt, creditnota, al_betaald, status, verwerkt_op, verwerkt_door, gedownload_op, lees_fout, entiteit, entiteit_bron, klant_naam, klant_btw, opgeladen_door, kost_soort, kost_soort_bron, kost_uitleg, btw_verlegd, leverancier_btw, map, twijfel, clearfacts_status, clearfacts_op, clearfacts_adres, clearfacts_fout, clearfacts_pogingen'
const ONLEESBAAR = 'De pdf kon niet gelezen worden. Open hem om na te kijken.'

/** Een fout die de gebruiker mag lezen (400). */
export class AankoopFout extends Error {}

export type ScanUitkomst = {
  mailbox: string; gelezen: number; pdfs: number; nieuw: number; fout: string | null; klaar: boolean; overgeslagen?: string
  /** Hoe lang de ronde voor deze mailbox duurde. */
  ms?: number
  /** De ronde was op voor alles gelezen was; de rest volgt de volgende ronde (geen fout). */
  tijdOp?: boolean
  /** Pdf's of mails die zonder AI afgehandeld of overgeslagen werden omdat ze rondes lieten vastlopen. */
  teZwaar?: number
}

/** Waar een pdf vandaan komt: een mail (info@, invoices@, Gmail) of opgeladen. */
type Herkomst = {
  mailbox: string; map?: string | null; message_id: string; van: string | null; vanNaam: string | null; onderwerp: string | null; ontvangen: string; via_invoices: boolean
  opgeladen_door?: string | null
  /** Gevoelige mailbox (legal@): enkel een zekere factuur wordt bewaard, nooit iets bij Overgeslagen. */
  gevoelig?: boolean
}
type Kandidaat = Herkomst & { uid: number; grootte: number }

const normEmail = (v: unknown) => String(v ?? '').trim().toLowerCase()
const nu = () => new Date().toISOString()

/** Wat de lezing invult op de rij. */
function lezingVelden(l: Lezing | null) {
  const e = bepaalEntiteit(l)
  return {
    sleutel: factuurSleutel(l?.leverancier ?? null, l?.factuurnummer ?? null),
    leverancier: l?.leverancier ?? null, omschrijving: l?.omschrijving ?? null, factuurnummer: l?.factuurnummer ?? null, factuurdatum: l?.factuurdatum ?? null,
    vervaldatum: l?.vervaldatum ?? null, bedrag_incl: l?.bedrag_incl ?? null, bedrag_excl: l?.bedrag_excl ?? null, munt: l?.munt ?? 'EUR',
    creditnota: l?.creditnota ?? false, al_betaald: l?.al_betaald ?? false, zekerheid: l?.zekerheid ?? null,
    klant_naam: l?.klant_naam ?? null, klant_btw: l?.klant_btw ?? null, entiteit: e.entiteit, entiteit_bron: e.bron,
    kost_soort: l?.kost_soort ?? null, kost_soort_bron: l?.kost_soort ? 'ai' : null, kost_uitleg: l?.kost_uitleg ?? null, btw_verlegd: l?.btw_verlegd ?? false,
    leverancier_btw: l?.leverancier_btw ?? null,
    gelezen_op: l ? nu() : null, entiteit_gelezen_op: nu(),
  }
}

/** Is er al een factuur met deze pdf, of dezelfde leverancier en hetzelfde nummer? Geeft die factuur terug. */
async function alBekend(admin: Admin, sha: string, l: Lezing | null): Promise<{ id: string; leverancier: string | null; factuurnummer: string | null; status: AankoopStatus } | null> {
  const kol = 'id, leverancier, factuurnummer, status'
  const { data } = await admin.from('aankoop_facturen').select(kol).eq('sha256', sha).limit(1)
  if ((data ?? []).length) return data[0]
  const sleutel = factuurSleutel(l?.leverancier ?? null, l?.factuurnummer ?? null)
  if (!sleutel) return null
  const zelfde = await admin.from('aankoop_facturen').select(kol).eq('sleutel', sleutel).limit(1)
  // Dezelfde pdf houdt de databank zelf tegen, hetzelfde nummer niet: niet te lezen is dus nooit "nieuw".
  stopBijLeesfout(zelfde)
  return (zelfde.data ?? [])[0] ?? null
}

/** De rij erbij (en de pdf in de opslag, tenzij hij er al staat). Twee rondes tegelijk = één rij (unieke index op sha256). */
async function bewaar(admin: Admin, h: Herkomst, index: number, naam: string, pdf: Uint8Array, sha: string, l: Lezing | null, status: AankoopStatus, leesFout: string | null, extra: { bestaandPad?: string; twijfel?: boolean } = {}): Promise<AankoopFactuur | null> {
  const bestaandPad = extra.bestaandPad
  let pad = bestaandPad
  if (!pad) {
    const maand = (l?.factuurdatum ?? h.ontvangen).slice(0, 7)
    pad = `${maand.slice(0, 4)}/${maand}/${randomUUID()}-${veiligeNaam(naam)}`
    const { error: upErr } = await admin.storage.from(BUCKET).upload(pad, Buffer.from(pdf), { contentType: 'application/pdf', upsert: false })
    if (upErr) throw new Error(`Opslag: ${upErr.message}`)
  }
  const rij = {
    mailbox: h.mailbox, message_id: h.message_id, bijlage_index: index, van_email: h.van, van_naam: h.vanNaam, onderwerp: h.onderwerp, ontvangen_op: h.ontvangen,
    pad, bestandsnaam: veiligeNaam(naam), grootte: pdf.byteLength, sha256: sha, via_invoices: h.via_invoices, opgeladen_door: h.opgeladen_door ?? null,
    map: h.map ?? null, ...lezingVelden(l), lees_fout: leesFout, status, twijfel: !!extra.twijfel,
  }
  const { data, error } = await admin.from('aankoop_facturen').insert(rij).select(KOLOMMEN).maybeSingle()
  if (error) {
    // Enkel als de databank zelf nee zei: ging het antwoord verloren, dan kan de rij er al staan en hoort deze pdf erbij.
    if (!bestaandPad && error.code) await admin.storage.from(BUCKET).remove([pad]).then(() => null, () => null)
    if (/duplicate|unique/i.test(error.message)) return null
    // Met de code erbij: een ronde ziet zo of de databank deze rij weigert, of gewoon even weg is.
    throw Object.assign(new Error(error.message), { code: error.code })
  }
  return (data as AankoopFactuur | null) ?? null
}

/** Een pdf die we lazen maar niet bewaren (geen factuur, te groot …): enkel de gegevens van de mail, om na te kijken. */
async function noteerOvergeslagen(admin: Admin, h: Herkomst, naam: string, sha: string | null, reden: string): Promise<void> {
  if (h.gevoelig || isGevoeligeMailbox(h.mailbox)) return
  const r = await admin.from('aankoop_overgeslagen').upsert({
    mailbox: h.mailbox, map: h.map ?? null, message_id: h.message_id, bestandsnaam: naam ? veiligeNaam(naam) : '', van_email: h.van, van_naam: h.vanNaam,
    onderwerp: h.onderwerp, ontvangen_op: h.ontvangen, sha256: sha, reden: reden.slice(0, 200),
  }, { onConflict: 'mailbox,message_id,bestandsnaam', ignoreDuplicates: true })
  // Even geen databank: de mail blijft voor de volgende ronde, anders verdwijnt ze spoorloos. Weigert ze enkel deze regel, dan lezen we verder.
  if (!isWeigering(r.error)) stopBijLeesfout(r)
}

// ── Een ronde: tijd en voortgang (21 dec 2026, zie "Tijd per ronde" in model.ts) ──

/** Een ronde: haar grenzen en het signaal dat op `hardTot` alles afbreekt. */
type Ronde = RondeTijden & { signal: AbortSignal }

/** Wacht op `p`, maar nooit voorbij het einde van de ronde: dan een TijdOp (wat nog loopt, wordt genegeerd). */
function binnenRonde<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    p.catch(() => null)
    return Promise.reject(new TijdOp())
  }
  return new Promise<T>((resolve, reject) => {
    const af = () => reject(new TijdOp())
    signal.addEventListener('abort', af, { once: true })
    p.then(
      (v) => { signal.removeEventListener('abort', af); resolve(v) },
      (e) => { signal.removeEventListener('abort', af); reject(e) },
    )
  })
}

/** Wacht hoogstens `ms` op `p` (dan undefined). Voor opruimwerk dat een ronde nooit mag laten hangen. */
async function hoogstens<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let wekker: ReturnType<typeof setTimeout> | undefined
  const op = new Promise<undefined>((r) => { wekker = setTimeout(() => r(undefined), Math.max(0, ms)) })
  try {
    return await Promise.race([p.catch(() => undefined), op])
  } finally {
    clearTimeout(wekker)
  }
}

/** Hoe een mail in deze poging gelezen wordt. */
type Poging = {
  ronde: Ronde
  /** De pdf's vóór deze index handelde een vorige ronde al af. */
  vanaf: number
  /** De pdf op index `vanaf` zonder AI afhandelen: daarop liepen al drie rondes vast. */
  zonderAi: boolean
  /** Na elke afgehandelde pdf: de voortgang bewaren (een afgebroken ronde begint niet opnieuw bij de eerste). */
  naBijlage: (klaar: number) => Promise<void>
}

/** Een AI-lezing binnen de ronde: begint enkel met genoeg tijd over, en duurt nooit langer dan wat er over is. */
async function leesBinnenRonde(pdf: Uint8Array, o: { onderwerp: string | null; van: string | null; bestandsnaam: string; vandaag: string; uitMail?: boolean }, ronde: Ronde): Promise<Lezing | null> {
  const limiet = aiLimiet(Date.now(), ronde.hardTot)
  if (limiet === null) throw new TijdOp()
  return leesAankoopFactuur(pdf, { ...o, signal: ronde.signal, limietMs: limiet })
}

/**
 * De pdf's uit één mail: lezen en bewaren volgens de regel van de mailbox.
 * Via invoices@ telt elke pdf; anders (info@, Gmail) wat de AI als factuur aan
 * ons herkent, plus de twijfelgevallen (die gaan nooit vanzelf naar Clearfacts).
 * Wat overblijft komt bij Overgeslagen. Gooit een fout als de AI of de opslag
 * even weg is, en een TijdOp als de ronde op is, zodat de mail de volgende
 * ronde verder gaat (vanaf de eerste pdf die nog niet afgehandeld was).
 */
async function verwerkMail(admin: Admin, h: Herkomst, bron: Buffer | Uint8Array, vandaag: string, poging: Poging): Promise<{ pdfs: number; nieuw: number }> {
  const uit = { pdfs: 0, nieuw: 0 }
  const p = await simpleParser(Buffer.from(bron), { skipImageLinks: true, skipTextToHtml: true }).catch(() => null)
  if (!p) {
    // Nog eens proberen geeft nooit iets anders: iemand opent deze mail zelf, wij lezen de volgende.
    await noteerOvergeslagen(admin, h, '', null, 'Mail kon niet gelezen worden. Open ze zelf.')
    console.warn('[aankoopfacturen] mail niet te lezen', { mailbox: h.mailbox, map: h.map ?? 'INBOX' })
    return uit
  }
  const alle = (p.attachments ?? []).filter((a) => isPdfDeel({ type: a.contentType, filename: a.filename }))
  if (poging.vanaf === 0) {
    for (const a of alle) {
      if (a.size > MAX_PDF_BYTES) await noteerOvergeslagen(admin, h, a.filename ?? '', null, 'Pdf te groot om te lezen (meer dan 15 MB)')
      else if (!lijktPdf(a.content)) await noteerOvergeslagen(admin, h, a.filename ?? '', null, 'Geen geldige pdf')
    }
  }
  const pdfs = alle.filter((a) => a.size <= MAX_PDF_BYTES && lijktPdf(a.content)).slice(0, MAX_PDFS_PER_MAIL)
  // Geen pdf in de mail: misschien is de mail zelf de factuur (Apple, App Store …).
  if (!alle.length && tekstKandidaat({ via_invoices: h.via_invoices, onderwerp: h.onderwerp })) return verwerkMailtekst(admin, h, p, vandaag, poging)
  for (let i = poging.vanaf; i < pdfs.length; i++) {
    uit.pdfs++
    if (await verwerkBijlage(admin, h, pdfs[i], i, vandaag, poging.ronde, poging.zonderAi && i === poging.vanaf)) uit.nieuw++
    await poging.naBijlage(i + 1)
  }
  return uit
}

/** Eén pdf uit een mail. Geeft true als hij als nieuwe factuur bewaard werd. */
async function verwerkBijlage(admin: Admin, h: Herkomst, a: { content: Buffer; filename?: string }, i: number, vandaag: string, ronde: Ronde, zonderAi: boolean): Promise<boolean> {
  const pdf = new Uint8Array(a.content)
  const sha = createHash('sha256').update(pdf).digest('hex')
  const { data: zelfde } = await admin.from('aankoop_facturen').select('id').eq('sha256', sha).limit(1)
  if ((zelfde ?? []).length) return false
  const naam = a.filename || `${h.onderwerp ?? 'factuur'}.pdf`
  if (!h.via_invoices) {
    // Al eens gelezen en overgeslagen (bv. dezelfde mail in een andere map): niet opnieuw laten lezen.
    const { data: gezien } = await admin.from('aankoop_overgeslagen').select('id').eq('sha256', sha).limit(1)
    if ((gezien ?? []).length) { await noteerOvergeslagen(admin, h, naam, sha, 'Zelfde pdf al eerder overgeslagen'); return false }
  }
  // Drie rondes liepen op deze pdf vast: zonder AI afhandelen, zoals een pdf die niet te lezen is.
  const lezing = zonderAi ? null : await leesBinnenRonde(pdf, { onderwerp: h.onderwerp, van: h.van, bestandsnaam: naam, vandaag }, ronde)
  if (zonderAi) console.warn('[aankoopfacturen] pdf zonder AI afgehandeld (te zwaar)', { mailbox: h.mailbox, map: h.map ?? 'INBOX', bijlage: i })
  let status: AankoopStatus
  let leesFout: string | null = null
  let twijfel = false
  if (h.via_invoices) {
    status = lezing && !lezing.is_factuur && lezing.zekerheid >= 0.7 ? 'geen_factuur' : 'te_verwerken'
    if (!lezing) leesFout = zonderAi ? TE_ZWAAR : ONLEESBAAR
    twijfel = !lezing || !lezing.is_factuur || lezing.zekerheid < 0.6
  } else {
    const b = zonderAi ? beslisTeZwaar(h.onderwerp, naam) : beslisPdf(lezing, h.onderwerp, naam)
    // Gevoelige mailbox: enkel een zekere factuur, nooit een twijfelgeval in de app.
    if (b.soort === 'twijfel' && h.gevoelig) return false
    if (b.soort === 'overslaan') { await noteerOvergeslagen(admin, h, naam, sha, b.reden); return false }
    status = 'te_verwerken'
    if (b.soort === 'twijfel') { twijfel = true; leesFout = b.reden }
  }
  if (await alBekend(admin, sha, lezing)) return false
  return !!(await bewaar(admin, h, i, naam, pdf, sha, lezing, status, leesFout, { twijfel }))
}

const adressenVan = (a: AddressObject | AddressObject[] | undefined): string[] =>
  (Array.isArray(a) ? a : a ? [a] : []).flatMap((x) => (x.value ?? []).map((v) => normEmail(v.address))).filter(Boolean).slice(0, 10)

/**
 * Een mail zonder pdf waarvan de tekst misschien de factuur is: de tekst wordt een
 * pdf, de AI leest die, en enkel een factuur aan ons (of een twijfelgeval) wordt
 * bewaard, met dezelfde regels als een pdf-bijlage. Elke mail één keer: daarna
 * staat ze bij de facturen of bij Overgeslagen.
 */
async function verwerkMailtekst(admin: Admin, h: Herkomst, p: ParsedMail, vandaag: string, poging: Poging): Promise<{ pdfs: number; nieuw: number }> {
  const uit = { pdfs: 0, nieuw: 0 }
  if (poging.vanaf > 0) return uit
  const naam = mailtekstNaam(h.onderwerp)
  const { data: al } = await admin.from('aankoop_facturen').select('id').eq('message_id', h.message_id).eq('bijlage_index', MAILTEKST_INDEX).limit(1)
  if ((al ?? []).length) return uit
  const { data: gezien } = await admin.from('aankoop_overgeslagen').select('id').eq('mailbox', h.mailbox).eq('message_id', h.message_id).eq('bestandsnaam', naam).limit(1)
  if ((gezien ?? []).length) return uit
  const tekst = mailtekstVoorPdf(p.text ?? '')
  if (tekst.replace(/\s/g, '').length < 20) { await noteerOvergeslagen(admin, h, naam, null, 'Mail zonder pdf en zonder leesbare tekst'); return uit }
  uit.pdfs++
  // Vorige rondes liepen vast op deze mail: ook geen pdf meer van maken.
  if (poging.zonderAi) { await noteerOvergeslagen(admin, h, naam, null, 'Mailtekst te zwaar om vanzelf te lezen'); return uit }
  const pdf = await maakMailPdf({
    onderwerp: h.onderwerp, van: h.van, vanNaam: h.vanNaam, aan: [...adressenVan(p.to), ...adressenVan(p.cc)], datum: h.ontvangen, tekst,
  })
  const sha = createHash('sha256').update(pdf).digest('hex')
  const lezing = await leesBinnenRonde(pdf, { onderwerp: h.onderwerp, van: h.van, bestandsnaam: naam, vandaag, uitMail: true }, poging.ronde)
  const b = beslisMailtekst(lezing)
  // Gevoelige mailbox: enkel een zekere factuur, nooit een twijfelgeval in de app.
  if (b.soort === 'twijfel' && h.gevoelig) return uit
  if (b.soort === 'overslaan') { await noteerOvergeslagen(admin, h, naam, null, b.reden); return uit }
  if (await alBekend(admin, sha, lezing)) return uit
  const twijfel = b.soort === 'twijfel'
  if (await bewaar(admin, h, MAILTEKST_INDEX, naam, pdf, sha, lezing, 'te_verwerken', twijfel ? b.reden : null, { twijfel })) uit.nieuw++
  return uit
}

type MapScan = { gelezen: number; pdfs: number; nieuw: number; fout: string | null; klaar: boolean; stop: boolean; tijdOp: boolean; teZwaar: number }

/** De stand van een map zoals bewaard (bladwijzer en voortgang binnen een mail). */
type MapStand = { uidvalidity: number | null; laatste_uid: number | null; laatst_gelezen_op: string | null; halverwege: Halverwege | null }

/** De standen van alle mappen van één mailbox in één keer (sleutel = scanSleutel). Zonder kolom `halverwege` (vóór de migratie) gewoon null. */
async function laadMapStanden(admin: Admin, adres: string): Promise<Map<string, MapStand>> {
  const [inbox, mappen] = await Promise.all([
    admin.from('aankoop_factuur_scan').select('*').eq('mailbox', adres),
    admin.from('aankoop_factuur_scan').select('*').like('mailbox', `${adres}#%`),
  ])
  // Zonder de standen lezen we niets: anders springt elke bladwijzer terug naar het begin.
  stopBijLeesfout(inbox, mappen)
  const uit = new Map<string, MapStand>()
  for (const r of [...(inbox.data ?? []), ...(mappen.data ?? [])] as Record<string, unknown>[]) {
    uit.set(String(r.mailbox), {
      uidvalidity: r.uidvalidity === null || r.uidvalidity === undefined ? null : Number(r.uidvalidity),
      laatste_uid: r.laatste_uid === null || r.laatste_uid === undefined ? null : Number(r.laatste_uid),
      laatst_gelezen_op: (r.laatst_gelezen_op as string | null) ?? null,
      halverwege: leesHalverwege(r.halverwege),
    })
  }
  return uit
}

/**
 * Eén map van een IMAP-mailbox: nieuwe mails sinds de bladwijzer van die map, pdf's eruit, lezen en bewaren
 * zolang de ronde loopt. De bladwijzer staat na elke mail al bewaard, de voortgang binnen een mail na elke pdf.
 */
async function scanMap(admin: Admin, client: ImapFlow, mb: Mailbox, m: { pad: string; inbox: boolean }, st: MapStand | null, ronde: Ronde, vandaag: string): Promise<MapScan> {
  const uit: MapScan = { gelezen: 0, pdfs: 0, nieuw: 0, fout: null, klaar: true, stop: false, tijdOp: false, teZwaar: 0 }
  const sleutel = scanSleutel(mb.gebruiker, m.pad, m.inbox)
  const mapVeld = m.inbox ? null : m.pad
  const gevoelig = isGevoeligeMailbox(mb.gebruiker)
  let lock: Awaited<ReturnType<ImapFlow['getMailboxLock']>>
  try {
    lock = await binnenRonde(client.getMailboxLock(m.pad, { readOnly: true }), ronde.signal)
  } catch (e) {
    if (e instanceof TijdOp) return { ...uit, klaar: false, stop: true, tijdOp: true }
    return { ...uit, fout: `Map ${m.pad}: ${veiligeFout(e, mb)}`, klaar: false }
  }
  let uidValidity = 0
  let laatste: number | null = null
  let half: Halverwege | null = st?.halverwege ?? null
  /** De bladwijzer van de map; op het einde ook wanneer gelezen en de fout (voor de andere mappen dan de Inbox). */
  const bewaarStand = async (einde: boolean) => {
    const rij: Record<string, unknown> = { mailbox: sleutel, uidvalidity: uidValidity || null, laatste_uid: laatste }
    if (einde && !m.inbox) { rij.laatst_gelezen_op = nu(); rij.fout = uit.fout }
    await admin.from('aankoop_factuur_scan').upsert(rij, { onConflict: 'mailbox' }).then(() => null, () => null)
  }
  /** Apart van de bladwijzer: zonder de kolom (vóór de migratie) blijft de bladwijzer gewoon bewaard. */
  const bewaarHalverwege = async (h: Halverwege | null) => {
    half = h
    await admin.from('aankoop_factuur_scan').upsert({ mailbox: sleutel, halverwege: h }, { onConflict: 'mailbox' }).then(() => null, () => null)
  }
  try {
    const box = client.mailbox
    uidValidity = box && typeof box === 'object' ? Number(box.uidValidity ?? 0) : 0
    const vorige = st && Number(st.uidvalidity) === uidValidity && st.laatste_uid ? Number(st.laatste_uid) : null
    laatste = vorige
    const gevonden = await binnenRonde(vorige
      ? client.search({ uid: `${vorige + 1}:*` }, { uid: true })
      : client.search({ since: new Date(Date.now() - EERSTE_KEER_DAGEN * 86_400_000) }, { uid: true }), ronde.signal)
    const uids = (Array.isArray(gevonden) ? gevonden : []).filter((u) => !vorige || u > vorige).sort((a, b) => a - b).slice(0, 600)
    if (uids.length) {
      // Goedkoop: envelop, structuur en een paar koppen. Enkel mails met een pdf blijven over.
      const kandidaten = new Map<number, Kandidaat>()
      await binnenRonde((async () => {
        for await (const msg of client.fetch(uids, { uid: true, envelope: true, bodyStructure: true, size: true, headers: KOPPEN }, { uid: true })) {
          uit.gelezen++
          const env = msg.envelope
          if (!env) continue
          const van = normEmail(env.from?.[0]?.address) || null
          const ontvangers = [...(env.to ?? []), ...(env.cc ?? [])].map((a) => a?.address)
          // In legal@ telt nooit de ruime regel van invoices@ (elke pdf); stond invoices@ mee in de mail, dan leest die mailbox hem zelf.
          const koppenTekst = msg.headers ? msg.headers.toString('utf8') : ''
          // Onze eigen verkoopfactuur (bcc naar invoices@): geen aankoop, niet lezen.
          if (isEigenVerkoopfactuur(van, koppenTekst)) continue
          const via = !gevoelig && viaInvoices(mb.gebruiker, ontvangers, koppenTekst)
          // Een pdf, of een mail die zelf de factuur kan zijn (via invoices@, of een onderwerp dat op een factuur lijkt).
          if (!heeftPdf(msg.bodyStructure) && !tekstKandidaat({ via_invoices: via, onderwerp: env.subject ? String(env.subject) : null })) continue
          if (!mailTelt({ via_invoices: via, van })) continue
          // legal@: een mail die niet op een factuur lijkt, wordt nooit geopend (geen inhoud, geen AI, niets bewaard).
          if (gevoelig && !magGevoeligOpenen(env.subject ? String(env.subject) : null, pdfNamen(msg.bodyStructure))) continue
          kandidaten.set(msg.uid, {
            uid: msg.uid, mailbox: mb.gebruiker, map: mapVeld, message_id: (env.messageId ?? `${mb.gebruiker}:${m.pad}:${uidValidity}:${msg.uid}`).slice(0, 500), van,
            vanNaam: env.from?.[0]?.name ? String(env.from[0].name).slice(0, 120) : null, onderwerp: env.subject ? String(env.subject).slice(0, 300) : null,
            ontvangen: mailDatum(env.date), via_invoices: via, grootte: Number(msg.size ?? 0), gevoelig,
          })
        }
      })(), ronde.signal)

      for (const uid of uids) {
        const c = kandidaten.get(uid)
        if (c && c.grootte > MAX_MAIL_BYTES) {
          await noteerOvergeslagen(admin, c, '', null, 'Mail te groot om te lezen (meer dan 30 MB)')
        } else if (c) {
          // Geen nieuwe mail meer aan het einde van de ronde: de volgende ronde begint hier.
          if (Date.now() > ronde.nieuwTot) { uit.klaar = false; uit.tijdOp = true; uit.stop = true; break }
          const mailSleutel = `${uidValidity}:${uid}`
          const start = startPoging(half, mailSleutel)
          const modus = pogingModus(start)
          if (modus === 'overslaan') {
            // Vijf rondes kwamen er niet door, ook niet zonder AI: nooit eeuwig vast op één mail.
            await noteerOvergeslagen(admin, c, '', null, 'Mail na vijf pogingen niet gelezen (te zwaar of te traag). Open ze zelf.')
            console.warn('[aankoopfacturen] mail overgeslagen na vijf pogingen', { mailbox: mb.gebruiker, map: m.pad, uid })
            uit.teZwaar++
          } else {
            await bewaarHalverwege(start)
            const begonnen = Date.now()
            try {
              const msg = await binnenRonde(client.fetchOne(String(uid), { source: true }, { uid: true }), ronde.signal)
              if (msg && msg.source) {
                const r = await binnenRonde(verwerkMail(admin, c, msg.source, vandaag, {
                  ronde, vanaf: start.klaar, zonderAi: modus === 'zonder_ai',
                  // Na het einde van de ronde niets meer schrijven: wat dan nog afloopt, doet de volgende ronde opnieuw (zelfde pdf = overgeslagen).
                  naBijlage: async (klaar) => { if (!ronde.signal.aborted) await bewaarHalverwege(naBijlage(mailSleutel, klaar)) },
                }), ronde.signal)
                uit.pdfs += r.pdfs
                uit.nieuw += r.nieuw
              }
              if (modus === 'zonder_ai') uit.teZwaar++
            } catch (e) {
              // Niet gelukt: deze mail de volgende ronde opnieuw, vanaf de eerste pdf die nog niet af was.
              // Een poging telt enkel als het aan de mail zelf ligt (te zwaar, of de databank weigert ze), nooit bij een storing of een late start.
              const telt = isWeigering(e) || (e instanceof TijdOp && (e.zwaar || teltAlsPoging(begonnen, ronde.hardTot)))
              if (!telt && half && half.sleutel === start.sleutel && half.klaar === start.klaar && half.pogingen === start.pogingen) await bewaarHalverwege(pogingTerug(half))
              if (e instanceof TijdOp) uit.tijdOp = true
              else uit.fout = e instanceof AiFout ? e.message.slice(0, 200) : veiligeFout(e, mb)
              uit.klaar = false
              uit.stop = true
              break
            }
          }
        }
        laatste = uid
        if (c) {
          // Na elke mail al bewaren: een ronde die toch afgebroken wordt, verliest zo nooit voortgang.
          await bewaarStand(false)
          if (half) await bewaarHalverwege(null)
        }
      }
    }
  } catch (e) {
    if (e instanceof TijdOp) { uit.tijdOp = true; uit.stop = true } else uit.fout = veiligeFout(e, mb)
    uit.klaar = false
  } finally {
    try { lock.release() } catch { /* verbinding al dicht */ }
    await bewaarStand(true)
  }
  return uit
}

/** Eén IMAP-mailbox: de Inbox en de andere mappen (niet Verzonden, Concepten of Prullenbak), binnen de ronde. */
async function scanMailbox(admin: Admin, mb: Mailbox, ronde: Ronde): Promise<ScanUitkomst> {
  const begin = Date.now()
  const uit: ScanUitkomst = { mailbox: mb.gebruiker, gelezen: 0, pdfs: 0, nieuw: 0, fout: null, klaar: true }
  // Aanmelden werd geweigerd: niet opnieuw tot een nieuwe versie of zes uur later (wachtNaWeigering).
  const versie = appVersie()
  const vorige = await admin.from('aankoop_factuur_scan').select('*').eq('mailbox', mb.gebruiker).maybeSingle()
  // Weten we niet of het geweigerd werd, dan melden we deze ronde niet aan.
  stopBijLeesfout(vorige)
  const vorigeRij = vorige.data as { fout?: string | null; laatst_gelezen_op?: string | null; geweigerd_versie?: string | null } | null
  if (wachtNaWeigering(vorigeRij, versie, Date.now())) {
    return { ...uit, klaar: false, fout: vorigeRij?.fout ?? null, overgeslagen: 'Aanmelden werd geweigerd. Opnieuw na een nieuw wachtwoord in Vercel (nieuwe versie) of over enkele uren.' }
  }
  // Eén ronde per mailbox tegelijk (planner en de knop Nu ophalen). Loopt vanzelf af kort na het einde van de ronde.
  await admin.from('aankoop_factuur_scan').upsert({ mailbox: mb.gebruiker }, { onConflict: 'mailbox', ignoreDuplicates: true }).then(() => null, () => null)
  const { data: claim } = await admin.from('aankoop_factuur_scan').update({ bezig_tot: new Date(ronde.hardTot + 30_000).toISOString() })
    .eq('mailbox', mb.gebruiker).or(`bezig_tot.is.null,bezig_tot.lt."${nu()}"`).select('mailbox')
  if (!claim || !claim.length) return { ...uit, klaar: false, overgeslagen: 'Er loopt al een ronde voor deze mailbox.' }

  const vandaag = vandaagBrussel()
  const client = new ImapFlow({
    host: mb.host, port: mb.poort, secure: mb.poort === 993, auth: { user: mb.gebruiker, pass: mb.wachtwoord }, logger: false,
    socketTimeout: 45_000, connectionTimeout: 20_000, greetingTimeout: 15_000,
  })
  // Fouten van de verbinding komen ook als afgewezen opdracht; zonder luisteraar zou een 'error' de hele functie laten crashen.
  client.on('error', () => null)
  // Einde van de ronde: de verbinding dicht, zodat een opdracht die hangt meteen stopt.
  const sluit = () => { try { client.close() } catch { /* al dicht */ } }
  ronde.signal.addEventListener('abort', sluit, { once: true })
  try {
    await binnenRonde(client.connect(), ronde.signal)
    const [lijst, standen] = await Promise.all([binnenRonde(client.list(), ronde.signal), laadMapStanden(admin, mb.gebruiker)])
    const alle = leesMappen(lijst)
    const gelezenOp = new Map(alle.map((m) => [m.pad, standen.get(scanSleutel(mb.gebruiker, m.pad, m.inbox))?.laatst_gelezen_op ?? null]))
    for (const m of mappenVolgorde(alle, gelezenOp)) {
      if (Date.now() > ronde.nieuwTot) { uit.klaar = false; uit.tijdOp = true; break }
      const r = await scanMap(admin, client, mb, m, standen.get(scanSleutel(mb.gebruiker, m.pad, m.inbox)) ?? null, ronde, vandaag)
      uit.gelezen += r.gelezen
      uit.pdfs += r.pdfs
      uit.nieuw += r.nieuw
      if (r.teZwaar) uit.teZwaar = (uit.teZwaar ?? 0) + r.teZwaar
      if (r.tijdOp) uit.tijdOp = true
      if (!r.klaar) uit.klaar = false
      // Een fout in de Inbox of van de AI telt voor de hele mailbox; een map die niet open wil, staat bij die map.
      if (r.fout && (m.inbox || r.stop)) uit.fout = r.fout
      if (r.stop) break
    }
  } catch (e) {
    if (e instanceof TijdOp) uit.tijdOp = true
    else uit.fout = veiligeFout(e, mb)
    uit.klaar = false
  } finally {
    ronde.signal.removeEventListener('abort', sluit)
    if (client.usable) await hoogstens(client.logout(), 3_000)
    sluit()
    await admin.from('aankoop_factuur_scan').update({ laatst_gelezen_op: nu(), fout: uit.fout, bezig_tot: null })
      .eq('mailbox', mb.gebruiker).then(() => null, () => null)
    // Apart: zonder de kolom (vóór de migratie) blijft de stand hierboven bewaard.
    await admin.from('aankoop_factuur_scan').update({ geweigerd_versie: uit.fout?.startsWith(WEIGERING) ? versie : null })
      .eq('mailbox', mb.gebruiker).then(() => null, () => null)
  }
  uit.ms = Date.now() - begin
  return uit
}

/** Welke versie van de app draait: elke nieuwe versie in Vercel heeft een eigen id. */
function appVersie(): string {
  return (process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_URL || '').trim()
}

type GmailRij = { account_email: string; access_token: string | null; refresh_token: string | null; token_verloopt_op: string | null; laatste_datum: number | null }

/** Eén gekoppelde Gmail: mails met een pdf sinds de bladwijzer, oudste eerst. Zelfde regel als info@, zelfde tijd per ronde. */
async function scanGmail(admin: Admin, account: string, ronde: Ronde): Promise<ScanUitkomst> {
  const begin = Date.now()
  const uit: ScanUitkomst = { mailbox: account, gelezen: 0, pdfs: 0, nieuw: 0, fout: null, klaar: true }
  const { data: claim } = await admin.from('aankoop_gmail').update({ bezig_tot: new Date(ronde.hardTot + 30_000).toISOString() })
    .eq('account_email', account).not('refresh_token', 'is', null).or(`bezig_tot.is.null,bezig_tot.lt."${nu()}"`)
    .select('account_email, access_token, refresh_token, token_verloopt_op, laatste_datum')
  if (!claim || !claim.length) return { ...uit, klaar: false, overgeslagen: 'Er loopt al een ronde voor deze mailbox.' }
  const st = claim[0] as GmailRij
  let laatste: number | null = st.laatste_datum === null ? null : Number(st.laatste_datum)
  // Voortgang binnen een mail; apart gelezen, zodat het zonder de kolom (vóór de migratie) ook werkt.
  const { data: extra } = await admin.from('aankoop_gmail').select('*').eq('account_email', account).maybeSingle()
  let half: Halverwege | null = leesHalverwege((extra as { halverwege?: unknown } | null)?.halverwege)
  const bewaarHalverwege = async (h: Halverwege | null) => {
    half = h
    await admin.from('aankoop_gmail').update({ halverwege: h }).eq('account_email', account).then(() => null, () => null)
  }
  let tokens: { access_token: string; token_verloopt_op: string } | undefined
  const vandaag = vandaagBrussel()
  try {
    const t = await binnenRonde(gmailToken(st), ronde.signal)
    tokens = t.nieuw
    const na = laatste ?? Date.now() - EERSTE_KEER_DAGEN * 86_400_000
    const ids = await binnenRonde(gmailZoek(t.token, na, 500), ronde.signal)
    // Enveloppen in kleine groepjes; pas als ze er allemaal zijn, oudste eerst verwerken
    // (Gmail geeft de nieuwste eerst, en de bladwijzer mag nooit iets overslaan).
    const koppen: GmailKop[] = []
    for (let i = 0; i < ids.length; i += 8) {
      if (Date.now() > ronde.nieuwTot) { uit.klaar = false; uit.tijdOp = true; return uit }
      koppen.push(...await binnenRonde(Promise.all(ids.slice(i, i + 8).map((id) => gmailKop(t.token, id))), ronde.signal))
    }
    const lijst = koppen.filter((k) => laatste === null || k.datum > laatste).sort((a, b) => a.datum - b.datum)
    for (const k of lijst) {
      if (Date.now() > ronde.nieuwTot) { uit.klaar = false; uit.tijdOp = true; break }
      uit.gelezen++
      const via = viaInvoices(account, k.ontvangers, k.koppen)
      if (k.grootte <= MAX_MAIL_BYTES && mailTelt({ via_invoices: via, van: k.van })) {
        const herkomst: Herkomst = {
          mailbox: account, message_id: k.messageId ?? `gmail:${account}:${k.id}`, van: k.van, vanNaam: k.vanNaam, onderwerp: k.onderwerp,
          ontvangen: new Date(k.datum || Date.now()).toISOString(), via_invoices: via,
        }
        const start = startPoging(half, k.id)
        const modus = pogingModus(start)
        if (modus === 'overslaan') {
          await noteerOvergeslagen(admin, herkomst, '', null, 'Mail na vijf pogingen niet gelezen (te zwaar of te traag). Open ze zelf.')
          uit.teZwaar = (uit.teZwaar ?? 0) + 1
        } else {
          await bewaarHalverwege(start)
          const begonnen = Date.now()
          try {
            const ruw = await binnenRonde(gmailRuw(t.token, k.id), ronde.signal)
            const r = await binnenRonde(verwerkMail(admin, herkomst, ruw, vandaag, {
              ronde, vanaf: start.klaar, zonderAi: modus === 'zonder_ai',
              naBijlage: async (klaar) => { if (!ronde.signal.aborted) await bewaarHalverwege(naBijlage(k.id, klaar)) },
            }), ronde.signal)
            uit.pdfs += r.pdfs
            uit.nieuw += r.nieuw
            if (modus === 'zonder_ai') uit.teZwaar = (uit.teZwaar ?? 0) + 1
          } catch (e) {
            // Zoals bij de gewone mailboxen: een storing telt nooit als poging.
            const telt = isWeigering(e) || (e instanceof TijdOp && (e.zwaar || teltAlsPoging(begonnen, ronde.hardTot)))
            if (!telt && half && half.sleutel === start.sleutel && half.klaar === start.klaar && half.pogingen === start.pogingen) await bewaarHalverwege(pogingTerug(half))
            if (e instanceof TijdOp) uit.tijdOp = true
            else uit.fout = e instanceof Error ? e.message.slice(0, 200) : 'Lezen lukte niet.'
            uit.klaar = false
            break
          }
        }
        laatste = k.datum
        // Na elke mail al bewaren: een afgebroken ronde verliest nooit voortgang.
        await admin.from('aankoop_gmail').update({ laatste_datum: laatste }).eq('account_email', account).then(() => null, () => null)
        if (half) await bewaarHalverwege(null)
      } else {
        laatste = k.datum
      }
    }
  } catch (e) {
    if (e instanceof TijdOp) uit.tijdOp = true
    else uit.fout = e instanceof Error ? e.message.slice(0, 200) : 'Gmail lezen lukte niet.'
    uit.klaar = false
  } finally {
    await admin.from('aankoop_gmail').update({
      ...(tokens ?? {}), laatste_datum: laatste, laatst_gelezen_op: nu(), fout: uit.fout, bezig_tot: null, updated_at: nu(),
    }).eq('account_email', account).then(() => null, () => null)
  }
  uit.ms = Date.now() - begin
  return uit
}

/**
 * Facturen van vóór 10 dec 2026 (ronde 2) één keer opnieuw lezen voor het
 * bedrijf, de soort beroepskost en verlegde btw. Raakt enkel die nieuwe velden
 * (en al betaald van nee naar ja); wat met de hand gekozen is blijft.
 * Enkel met tijd over in de ronde; een lezing die niet meer past, volgt later.
 */
async function herleesOud(admin: Admin, ronde: Ronde, max = 6): Promise<number> {
  const { data } = await admin.from('aankoop_facturen').select('id, pad, bestandsnaam, onderwerp, van_email, entiteit, kost_soort, al_betaald')
    .is('entiteit_gelezen_op', null).order('ontvangen_op', { ascending: false }).limit(max)
  let gedaan = 0
  const vandaag = vandaagBrussel()
  for (const r of (data ?? []) as { id: string; pad: string; bestandsnaam: string; onderwerp: string | null; van_email: string | null; entiteit: Entiteit | null; kost_soort: string | null; al_betaald: boolean }[]) {
    if (Date.now() > ronde.nieuwTot) break
    const patch: Record<string, unknown> = { entiteit_gelezen_op: nu() }
    const { data: blob } = await admin.storage.from(BUCKET).download(r.pad)
    if (blob) {
      let l: Lezing | null
      try {
        l = await leesBinnenRonde(new Uint8Array(await blob.arrayBuffer()), { onderwerp: r.onderwerp, van: r.van_email, bestandsnaam: r.bestandsnaam, vandaag }, ronde)
      } catch (e) {
        if (e instanceof AiFout || e instanceof TijdOp) break
        l = null
      }
      if (l) {
        patch.klant_naam = l.klant_naam
        patch.klant_btw = l.klant_btw
        patch.btw_verlegd = l.btw_verlegd
        patch.leverancier_btw = l.leverancier_btw
        if (!r.entiteit) { const e = bepaalEntiteit(l); patch.entiteit = e.entiteit; patch.entiteit_bron = e.bron }
        if (!r.kost_soort && l.kost_soort) { patch.kost_soort = l.kost_soort; patch.kost_soort_bron = 'ai'; patch.kost_uitleg = l.kost_uitleg }
        if (l.al_betaald && !r.al_betaald) patch.al_betaald = true
      }
    }
    await admin.from('aankoop_facturen').update(patch).eq('id', r.id).then(() => null, () => null)
    gedaan++
  }
  return gedaan
}

/** Opgeladen pdf's die na een dag nog bij geen factuur horen (venster gesloten) weghalen. */
async function ruimOpgeladenOp(admin: Admin): Promise<void> {
  const { data: lijst } = await admin.storage.from(BUCKET).list(OPGELADEN, { limit: 100, sortBy: { column: 'created_at', order: 'asc' } })
  const oud = ((lijst ?? []) as { name: string; created_at?: string }[]).filter((f) => f.created_at && Date.now() - Date.parse(f.created_at) > 86_400_000)
  if (!oud.length) return
  const paden = oud.map((f) => `${OPGELADEN}/${f.name}`)
  const { data: rijen, error } = await admin.from('aankoop_facturen').select('pad').in('pad', paden)
  // Weten we niet welke pdf's bij een factuur horen, dan blijft alles staan tot een volgende ronde.
  if (error || !rijen) return
  const inGebruik = new Set((rijen as { pad: string }[]).map((r) => r.pad))
  const weg = paden.filter((p) => !inGebruik.has(p))
  if (weg.length) await admin.storage.from(BUCKET).remove(weg).then(() => null, () => null)
}

/**
 * Alle factuurmailboxen en gekoppelde Gmails, tegelijk, binnen `msBudget`
 * milliseconden (zie "Tijd per ronde" in model.ts). Daarna, kort en begrensd:
 * Clearfacts, oude facturen herlezen (enkel met tijd over) en opruimen.
 * De ronde eindigt altijd ruim voor de limiet van de route (120 s).
 */
export async function haalFacturenOp(admin: Admin, msBudget = RONDE_PLANNER_MS): Promise<ScanUitkomst[]> {
  const t = rondeTijden(Date.now(), msBudget)
  const stop = new AbortController()
  const wekker = setTimeout(() => stop.abort(), Math.max(0, t.hardTot - Date.now()))
  const ronde: Ronde = { ...t, signal: stop.signal }
  try {
    const lijst = factuurMailboxen(isFactuurMailbox)
    const gmails = await lijstOfFout<{ account_email: string }>(admin.from('aankoop_gmail').select('account_email').not('refresh_token', 'is', null)).catch(() => null)
    const taken: { naam: string; werk: () => Promise<ScanUitkomst> }[] = [
      ...lijst.map((mb) => ({ naam: mb.gebruiker, werk: () => scanMailbox(admin, mb, ronde) })),
      ...(gmails ?? []).map((g) => ({ naam: g.account_email, werk: () => scanGmail(admin, g.account_email, ronde) })),
      // Weten we niet welke Gmails gekoppeld zijn, dan zegt de uitkomst dat, en niet "geen nieuwe facturen".
      ...(gmails ? [] : [{ naam: 'Gmail', werk: async () => { throw new Error('Kon nu niet gelezen worden.') } }]),
    ]
    // Elke mailbox ruimt na het einde van de ronde zelf op (bladwijzer, bezig_tot); wie daar te lang over doet, wachten we niet af.
    const uit = await Promise.all(taken.map(async (tk): Promise<ScanUitkomst> => {
      const leeg = { mailbox: tk.naam, gelezen: 0, pdfs: 0, nieuw: 0, klaar: false }
      // De fout hier al vangen: `hoogstens` maakt er anders "tijd op" van, en dan staat er "geen nieuwe facturen".
      const werk = tk.werk().catch((e): ScanUitkomst => ({ ...leeg, fout: e instanceof Error ? e.message.slice(0, 200) : 'Lezen lukte niet.' }))
      return await hoogstens(werk, t.hardTot + 8_000 - Date.now()) ?? { ...leeg, fout: null, tijdOp: true }
    }))
    // Nieuwe facturen van een bedrijf met een Clearfacts-adres meteen doormailen (enkel als vanzelf doormailen aan staat).
    await hoogstens(clearfactsRonde(admin, t.hardTot + 4_000), t.hardTot + 12_000 - Date.now())
    if (Date.now() < t.nieuwTot - 10_000) await herleesOud(admin, ronde).catch(() => 0)
    await hoogstens(Promise.all([
      ruimOpgeladenOp(admin),
      // Overgeslagen pdf's: enkel de laatste vier maanden bijhouden.
      admin.from('aankoop_overgeslagen').delete().lt('created_at', new Date(Date.now() - 120 * 86_400_000).toISOString()).then(() => null, () => null),
    ]), 4_000)
    // Eén regel per ronde in de logboeken van Vercel: hoe lang, en per mailbox wat er gebeurde (geen inhoud van mails).
    console.log('[aankoopfacturen] ronde', JSON.stringify({
      ms: Date.now() - t.start,
      rondes: uit.map((r) => ({ mailbox: r.mailbox, ms: r.ms ?? null, gelezen: r.gelezen, pdfs: r.pdfs, nieuw: r.nieuw, klaar: r.klaar, tijdOp: !!r.tijdOp, teZwaar: r.teZwaar ?? 0, fout: !!r.fout, reden: r.fout?.slice(0, 120), overgeslagen: !!r.overgeslagen })),
    }))
    return uit
  } finally {
    clearTimeout(wekker)
  }
}

// ── Opladen ─────────────────────────────────────────────────────────────────

/** Ondertekende link om één pdf rechtstreeks in de opslag te zetten. */
export async function uploadLink(admin: Admin, naam: string, grootte: number): Promise<{ bucket: string; pad: string; token: string }> {
  if (!/\.pdf$/i.test(naam.trim())) throw new AankoopFout('Enkel pdf-bestanden. Sla een foto of Word-bestand eerst op als pdf.')
  if (!(grootte > 0)) throw new AankoopFout('Dit bestand is leeg.')
  if (grootte > MAX_PDF_BYTES) throw new AankoopFout('De pdf mag hoogstens 15 MB zijn.')
  const pad = `${OPGELADEN}/${randomUUID()}-${veiligeNaam(naam)}`
  const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(pad)
  if (error || !data?.token) throw new Error(error?.message ?? 'Uploadlink maken lukte niet.')
  return { bucket: BUCKET, pad, token: data.token }
}

const OPGELADEN_PAD = /^opgeladen\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-[A-Za-z0-9._ -]{1,90}\.pdf$/

/** Een opgeladen pdf lezen en als factuur bewaren (Te verwerken). Al bekend = die factuur terug, het bestand gaat weg. */
export async function verwerkOpgeladen(admin: Admin, pad: string, naam: string, door: string | null): Promise<{ factuur?: AankoopFactuur; dubbel?: { leverancier: string | null; factuurnummer: string | null; status: AankoopStatus } }> {
  const m = pad.match(OPGELADEN_PAD)
  if (!m) throw new AankoopFout('Onbekend bestand.')
  const weg = () => admin.storage.from(BUCKET).remove([pad]).then(() => null, () => null)
  const { data: blob, error } = await admin.storage.from(BUCKET).download(pad)
  if (error || !blob) throw new AankoopFout('Het bestand staat niet in de opslag. Laad het opnieuw op.')
  const pdf = new Uint8Array(await blob.arrayBuffer())
  if (pdf.byteLength > MAX_PDF_BYTES) { await weg(); throw new AankoopFout('De pdf mag hoogstens 15 MB zijn.') }
  if (!lijktPdf(pdf)) { await weg(); throw new AankoopFout('Dit is geen pdf.') }
  const sha = createHash('sha256').update(pdf).digest('hex')
  const eerst = await alBekend(admin, sha, null)
  if (eerst) { await weg(); return { dubbel: eerst } }
  let lezing: Lezing | null = null
  let leesFout: string | null = null
  try {
    lezing = await leesAankoopFactuur(pdf, { onderwerp: null, van: null, bestandsnaam: naam, vandaag: vandaagBrussel(), opgeladen: true })
    if (!lezing) leesFout = ONLEESBAAR
    else if (!lezing.is_factuur && lezing.zekerheid >= 0.7) leesFout = 'De AI denkt dat dit geen factuur aan ons is. Kijk het even na.'
  } catch {
    leesFout = 'De AI kon de pdf nu niet lezen. Kijk hem zelf na.'
  }
  const zelfde = await alBekend(admin, sha, lezing)
  if (zelfde) { await weg(); return { dubbel: zelfde } }
  const factuur = await bewaar(admin, {
    mailbox: OPGELADEN, message_id: `opgeladen:${m[1]}`, van: null, vanNaam: null, onderwerp: null, ontvangen: nu(), via_invoices: false, opgeladen_door: door,
  }, 0, naam, pdf, sha, lezing, 'te_verwerken', leesFout, { bestaandPad: pad, twijfel: !lezing || !lezing.is_factuur || lezing.zekerheid < 0.6 })
  if (!factuur) { await weg(); throw new AankoopFout('Deze factuur staat er al.') }
  return { factuur }
}

// ── Instellingen: btw-regime per bedrijf ────────────────────────────────────

export async function laadRegimes(admin: Admin): Promise<Regimes> {
  const rij = rijOfFout<{ value: { regimes?: unknown } | null } | null>(await admin.from('app_settings').select('value').eq('key', INSTELLINGEN).maybeSingle())
  return leesRegimes(rij?.value?.regimes)
}

export async function zetRegime(admin: Admin, entiteit: Entiteit, regime: BtwRegime, door: string | null): Promise<Regimes> {
  const ruw = await leesOmTeWijzigen(admin, INSTELLINGEN)
  const waarde = (ruw && typeof ruw === 'object' ? ruw : {}) as Record<string, unknown>
  const regimes = { ...leesRegimes(waarde.regimes), [entiteit]: regime }
  const { error } = await admin.from('app_settings').upsert({ key: INSTELLINGEN, value: { ...waarde, regimes }, updated_at: nu(), updated_by_email: door }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
  return regimes
}

// ── Leveranciers met een facturenpagina ─────────────────────────────────────

export type PortaalMetStand = Portaal & { stand: PortaalStand }

export async function laadPortalen(admin: Admin): Promise<PortaalMetStand[]> {
  const sinds = new Date(Date.now() - 450 * 86_400_000).toISOString()
  const [portalen, facturen] = await Promise.all([
    lijstOfFout<Portaal>(admin.from('aankoop_portalen').select('id, naam, link, ritme, entiteit, actief').eq('actief', true).order('naam')),
    lijstOfFout<{ leverancier: string | null; factuurdatum: string | null; ontvangen_op: string }>(admin.from('aankoop_facturen').select('leverancier, factuurdatum, ontvangen_op').neq('status', 'geen_factuur').not('leverancier', 'is', null).gte('ontvangen_op', sinds).limit(3000)),
  ])
  const vandaag = vandaagBrussel()
  return portalen.map((p) => ({ ...p, stand: portaalStand(p, facturen, vandaag) }))
}

export async function bewaarPortaal(admin: Admin, p: { id?: string | null; naam: string; link: string | null; ritme: Ritme; entiteit: Entiteit | null }): Promise<void> {
  const naam = p.naam.replace(/\s+/g, ' ').trim().slice(0, 80)
  if (naam.length < 2) throw new AankoopFout('Geef de naam van de leverancier.')
  const ruw = (p.link ?? '').trim()
  const link = ruw ? portaalLink(ruw) : null
  if (ruw && !link) throw new AankoopFout('De link moet een https-adres zijn, bv. https://artlist.io')
  const rij = { naam, link, ritme: p.ritme, entiteit: p.entiteit, updated_at: nu() }
  const { error } = p.id
    ? await admin.from('aankoop_portalen').update(rij).eq('id', p.id)
    : await admin.from('aankoop_portalen').insert({ ...rij, actief: true })
  if (error) throw new Error(error.message)
}

/** Niet meer opvolgen. Er wordt niets verwijderd. */
export async function verbergPortaal(admin: Admin, id: string): Promise<void> {
  const { error } = await admin.from('aankoop_portalen').update({ actief: false, updated_at: nu() }).eq('id', id)
  if (error) throw new Error(error.message)
}

// ── Gmail-koppelingen ───────────────────────────────────────────────────────

export type GmailStand = { adres: string; laatst_gelezen_op: string | null; fout: string | null; gekoppeld_op: string | null }

export async function laadGmails(admin: Admin): Promise<GmailStand[]> {
  const rijen = await lijstOfFout<{ account_email: string; laatst_gelezen_op: string | null; fout: string | null; gekoppeld_op: string | null }>(
    admin.from('aankoop_gmail').select('account_email, laatst_gelezen_op, fout, gekoppeld_op').not('refresh_token', 'is', null).order('account_email'))
  return rijen.map((g) => ({ adres: g.account_email, laatst_gelezen_op: g.laatst_gelezen_op, fout: g.fout, gekoppeld_op: g.gekoppeld_op }))
}

/** Koppeling bewaren na de terugkeer van Google. Een nieuwe koppeling start 31 dagen terug. */
export async function bewaarGmail(admin: Admin, t: { account_email: string; access_token: string; refresh_token: string | null; token_verloopt_op: string }, door: string | null): Promise<void> {
  const oud = await admin.from('aankoop_gmail').select('refresh_token').eq('account_email', t.account_email).maybeSingle()
  // Gaf Google geen nieuwe sleutel, dan blijft de bewaarde gelden: die moeten we dus kunnen lezen.
  if (!t.refresh_token) stopBijLeesfout(oud)
  const { error } = await admin.from('aankoop_gmail').upsert({
    account_email: t.account_email, access_token: t.access_token, refresh_token: t.refresh_token ?? oud.data?.refresh_token ?? null,
    token_verloopt_op: t.token_verloopt_op, gekoppeld_op: nu(), gekoppeld_door: door, fout: null, updated_at: nu(),
  }, { onConflict: 'account_email' })
  if (error) throw new Error(error.message)
}

/** Ontkoppelen: de tokens weg. De facturen die er al uit kwamen blijven. */
export async function ontkoppelGmail(admin: Admin, account: string): Promise<void> {
  const { error } = await admin.from('aankoop_gmail').update({ access_token: null, refresh_token: null, token_verloopt_op: null, updated_at: nu() }).eq('account_email', account)
  if (error) throw new Error(error.message)
}

// ── Lijst ───────────────────────────────────────────────────────────────────

export type MailboxStand = {
  adres: string; gekoppeld: boolean; laatst_gelezen_op: string | null; fout: string | null; mappen: { naam: string; fout: string | null }[]
  gevoelig: boolean
  /** Welke variabelen in Vercel deze mailbox koppelen (namen, nooit waarden). */
  koppelen: string | null
}
export type Overzicht = {
  facturen: AankoopFactuur[]
  tellers: Record<AankoopStatus, number>
  perEntiteit: Record<EntiteitFilter, number>
  mailboxen: MailboxStand[]
  gmails: GmailStand[]
  portalen: PortaalMetStand[]
  regimes: Regimes
  clearfacts: ClearfactsInstellingen
  /** Pdf's die de voorbije 30 dagen gelezen en overgeslagen werden. */
  overgeslagen: number
}

/** De lijst en alles eromheen (mailboxen, Gmail, portalen, btw-regime). */
export async function laadAankoopFacturen(admin: Admin, o: { status: AankoopStatus; entiteit?: EntiteitFilter; zoek?: string | null }): Promise<Overzicht> {
  const filter = o.entiteit ?? 'alle'
  let q = admin.from('aankoop_facturen').select(KOLOMMEN).eq('status', o.status)
  if (filter === 'geen') q = q.is('entiteit', null)
  else if (filter !== 'alle') q = q.eq('entiteit', filter)
  const zoek = (o.zoek ?? '').trim().replace(/[%,()]/g, ' ').slice(0, 60)
  if (zoek) q = q.or(`leverancier.ilike.%${zoek}%,factuurnummer.ilike.%${zoek}%,omschrijving.ilike.%${zoek}%,onderwerp.ilike.%${zoek}%,van_email.ilike.%${zoek}%`)
  q = o.status === 'verwerkt' ? q.order('verwerkt_op', { ascending: false, nullsFirst: false }).limit(300) : q.order('ontvangen_op', { ascending: false }).limit(500)
  const telling = (s: AankoopStatus) => admin.from('aankoop_facturen').select('id', { count: 'exact', head: true }).eq('status', s)
  const perEnt = (e: Entiteit | null) => {
    const t = admin.from('aankoop_facturen').select('id', { count: 'exact', head: true }).eq('status', o.status)
    return e ? t.eq('entiteit', e) : t.is('entiteit', null)
  }
  const sinds30 = new Date(Date.now() - 30 * 86_400_000).toISOString()
  const [{ data, error }, t1, t2, t3, e1, e2, e3, scans, gmails, portalen, regimes, clearfacts, og] = await Promise.all([
    q, telling('te_verwerken'), telling('verwerkt'), telling('geen_factuur'), perEnt('bv'), perEnt('eenmanszaak'), perEnt(null),
    admin.from('aankoop_factuur_scan').select('mailbox, laatst_gelezen_op, fout'),
    laadGmails(admin), laadPortalen(admin), laadRegimes(admin), laadClearfacts(admin),
    admin.from('aankoop_overgeslagen').select('id', { count: 'exact', head: true }).gte('ontvangen_op', sinds30),
  ])
  if (error) throw new Error(error.message)
  stopBijLeesfout(t1, t2, t3, e1, e2, e3, scans, og)
  const rijen = ((data ?? []) as AankoopFactuur[]).map((r) => ({ ...r, bedrag_incl: r.bedrag_incl === null ? null : Number(r.bedrag_incl), bedrag_excl: r.bedrag_excl === null ? null : Number(r.bedrag_excl) }))
  const gekoppeld = new Set(factuurMailboxen(isFactuurMailbox).map((m) => m.gebruiker))
  const scanRijen = (scans.data ?? []) as { mailbox: string; laatst_gelezen_op: string | null; fout: string | null }[]
  const perScan = new Map(scanRijen.map((s) => [s.mailbox, s]))
  const mappenVan = (adres: string) => scanRijen.filter((r) => r.mailbox.startsWith(`${adres}#`))
    .map((r) => ({ naam: mapNaam(r.mailbox.slice(adres.length + 1)) ?? r.mailbox, fout: r.fout })).sort((a, b) => a.naam.localeCompare(b.naam))
  const bv = e1.count ?? 0, ez = e2.count ?? 0, geen = e3.count ?? 0
  return {
    facturen: o.status === 'te_verwerken' ? sorteerTeVerwerken(rijen) : rijen,
    tellers: { te_verwerken: t1.count ?? 0, verwerkt: t2.count ?? 0, geen_factuur: t3.count ?? 0 },
    perEntiteit: { alle: bv + ez + geen, bv, eenmanszaak: ez, geen },
    mailboxen: (FACTUUR_MAILBOXEN as readonly string[]).map((adres) => ({
      adres, gekoppeld: gekoppeld.has(adres), laatst_gelezen_op: perScan.get(adres)?.laatst_gelezen_op ?? null, fout: perScan.get(adres)?.fout ?? null, mappen: mappenVan(adres),
      gevoelig: isGevoeligeMailbox(adres), koppelen: koppelVariabelen(adres),
    })),
    gmails, portalen, regimes, clearfacts, overgeslagen: og.count ?? 0,
  }
}

/** Afvinken (in Clearfacts = verwerkt), terugzetten, of geen factuur. Enkel de status, nooit iets weg. */
export async function zetStatus(admin: Admin, id: string, status: AankoopStatus, door: string | null): Promise<AankoopFactuur | null> {
  const patch: Record<string, unknown> = { status, updated_at: nu() }
  if (status === 'verwerkt') { patch.verwerkt_op = nu(); patch.verwerkt_door = door }
  else { patch.verwerkt_op = null; patch.verwerkt_door = null }
  const { data, error } = await admin.from('aankoop_facturen').update(patch).eq('id', id).select(KOLOMMEN).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as AankoopFactuur | null) ?? null
}

/** Voor welk bedrijf, met de hand gekozen (of leeg = nog te kiezen). */
export async function zetEntiteit(admin: Admin, id: string, entiteit: Entiteit | null): Promise<AankoopFactuur | null> {
  const { data, error } = await admin.from('aankoop_facturen').update({ entiteit, entiteit_bron: entiteit ? 'hand' : null, updated_at: nu() })
    .eq('id', id).select(KOLOMMEN).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as AankoopFactuur | null) ?? null
}

/** Nagekeken: het is wel degelijk een factuur. Enkel de twijfel gaat weg; de reden blijft bewaard. */
export async function zetNagekeken(admin: Admin, id: string): Promise<AankoopFactuur | null> {
  const { data, error } = await admin.from('aankoop_facturen').update({ twijfel: false, updated_at: nu() })
    .eq('id', id).eq('status', 'te_verwerken').select(KOLOMMEN).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as AankoopFactuur | null) ?? null
}

/** Soort beroepskost, met de hand gekozen. */
export async function zetKostSoort(admin: Admin, id: string, soort: string): Promise<AankoopFactuur | null> {
  if (!isKostSoort(soort)) throw new AankoopFout('Onbekende soort.')
  const { data, error } = await admin.from('aankoop_facturen').update({ kost_soort: soort, kost_soort_bron: 'hand', updated_at: nu() })
    .eq('id', id).select(KOLOMMEN).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as AankoopFactuur | null) ?? null
}

/** Een korte link naar de pdf (bekijken of downloaden); downloaden zet "gedownload". */
export async function pdfLink(admin: Admin, id: string, download: boolean): Promise<string | null> {
  const data = rijOfFout<{ pad: string; bestandsnaam: string; leverancier: string | null; factuurnummer: string | null } | null>(
    await admin.from('aankoop_facturen').select('pad, bestandsnaam, leverancier, factuurnummer').eq('id', id).maybeSingle())
  if (!data?.pad) return null
  const naam = download ? downloadNaam(data) : undefined
  const { data: link } = await admin.storage.from(BUCKET).createSignedUrl(data.pad, 120, naam ? { download: naam } : undefined)
  if (download) await admin.from('aankoop_facturen').update({ gedownload_op: nu() }).eq('id', id).then(() => null, () => null)
  return link?.signedUrl ?? null
}

// ── Overgeslagen pdf's (om na te kijken dat er niets tussen de mazen viel) ──

export type Overgeslagen = { id: string; mailbox: string; map: string | null; van_email: string | null; van_naam: string | null; onderwerp: string | null; bestandsnaam: string; ontvangen_op: string | null; reden: string }

export async function laadOvergeslagen(admin: Admin, dagen = 30): Promise<Overgeslagen[]> {
  const sinds = new Date(Date.now() - dagen * 86_400_000).toISOString()
  const rijen = await lijstOfFout<Overgeslagen>(admin.from('aankoop_overgeslagen').select('id, mailbox, map, van_email, van_naam, onderwerp, bestandsnaam, ontvangen_op, reden')
    .gte('ontvangen_op', sinds).order('ontvangen_op', { ascending: false }).limit(300))
  return rijen.map((r) => ({ ...r, map: mapNaam(r.map) }))
}

// ── Clearfacts: doormailen naar het aankoopadres ────────────────────────────

export async function laadClearfacts(admin: Admin): Promise<ClearfactsInstellingen> {
  const rij = rijOfFout<{ value: { clearfacts?: unknown } | null } | null>(await admin.from('app_settings').select('value').eq('key', INSTELLINGEN).maybeSingle())
  return leesClearfacts(rij?.value?.clearfacts)
}

/** Adres, aan/uit en "Belgische leveranciers ook" per bedrijf. Aanzetten = vanaf nu (oudere facturen niet). */
export async function zetClearfacts(admin: Admin, entiteit: Entiteit, p: { adres?: string | null; aan?: boolean; belgisch?: boolean }, door: string | null): Promise<ClearfactsInstellingen> {
  const ruw = await leesOmTeWijzigen(admin, INSTELLINGEN)
  const waarde = (ruw && typeof ruw === 'object' ? ruw : {}) as Record<string, unknown>
  const huidig = leesClearfacts(waarde.clearfacts)
  const oud = huidig[entiteit]
  let adres = oud.adres
  if (p.adres !== undefined) {
    const tekst = String(p.adres ?? '').trim()
    adres = tekst ? clearfactsAdres(tekst) : null
    if (tekst && !adres) throw new AankoopFout('Dat is geen adres van Clearfacts. Het eindigt op clearfacts.be, bv. aankoop-1044961303@kantoor.clearfacts.be.')
  }
  const aan = !!adres && (p.aan ?? oud.aan)
  const vanaf = aan ? (oud.aan && oud.vanaf ? oud.vanaf : nu()) : null
  const nieuw = { ...huidig, [entiteit]: { adres, aan, vanaf, belgisch: p.belgisch ?? oud.belgisch } }
  const { error } = await admin.from('app_settings').upsert({ key: INSTELLINGEN, value: { ...waarde, clearfacts: nieuw }, updated_at: nu(), updated_by_email: door }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
  return leesClearfacts(nieuw)
}

type ClearfactsKandidaat = AankoopFactuur & { pad: string; clearfacts_bezig_tot: string | null }

/**
 * Eén factuur doormailen naar het Clearfacts-adres van haar bedrijf, met de pdf
 * als bijlage. Nooit twee keer: eerst claimen (twee rondes tegelijk = één mail),
 * en Resend ontdubbelt op de sleutel. Gelukt = Verwerkt. Mislukt = opnieuw in de
 * volgende ronde, hoogstens 5 keer.
 */
export async function stuurNaarClearfacts(admin: Admin, id: string, o: { door: string; auto: boolean; inst?: ClearfactsInstellingen }): Promise<{ ok: boolean; factuur?: AankoopFactuur | null; fout?: string }> {
  const inst = o.inst ?? await laadClearfacts(admin)
  const { data: rij, error: rijFout } = await admin.from('aankoop_facturen').select(`${KOLOMMEN}, pad, clearfacts_bezig_tot`).eq('id', id).maybeSingle()
  if (rijFout) return { ok: false, fout: 'Doorsturen lukte niet. Probeer het opnieuw.' }
  const f = rij as ClearfactsKandidaat | null
  if (!f) return { ok: false, fout: 'Factuur niet gevonden.' }
  const stand = clearfactsStand(f, inst)
  if (!stand.kan) return { ok: false, fout: stand.reden ?? 'Deze factuur kan niet naar Clearfacts.' }
  if (o.auto && !stand.auto) return { ok: false, fout: stand.reden ?? 'Niet vanzelf.' }
  const adres = inst[f.entiteit as Entiteit].adres as string
  const nuIso = nu()
  const { data: claim, error: claimFout } = await admin.from('aankoop_facturen')
    .update({ clearfacts_status: 'bezig', clearfacts_bezig_tot: new Date(Date.now() + 180_000).toISOString() })
    .eq('id', id).eq('status', 'te_verwerken')
    .or(`clearfacts_status.is.null,clearfacts_status.eq.fout,and(clearfacts_status.eq.bezig,clearfacts_bezig_tot.lt."${nuIso}")`)
    .select('id')
  if (claimFout) return { ok: false, fout: 'Doorsturen lukte niet. Probeer het opnieuw.' }
  if (!claim || !claim.length) return { ok: false, fout: 'Deze factuur wordt al doorgestuurd.' }

  // De pdf zelf meesturen, geen tijdelijke link: die is elke keer anders, en dan herkent Resend een tweede poging niet als dezelfde mail.
  const { data: pdf } = await admin.storage.from(BUCKET).download(f.pad)
  let res: SendResult
  const { onderwerp, tekst } = clearfactsMail(f)
  if (!pdf) res = { ok: false, error: 'De pdf staat niet in de opslag.' }
  else {
    res = await sendEmail({
      to: adres, subject: onderwerp, text: tekst,
      attachments: [{ filename: downloadNaam(f), content: Buffer.from(await pdf.arrayBuffer()).toString('base64'), contentType: 'application/pdf' }],
      idempotencyKey: `aankoopfactuur-clearfacts-${id}`,
    })
  }
  if (res.onzeker) res = { ...res, error: 'Niet zeker of de mail vertrok. Kijk eerst in Clearfacts of de factuur er al staat.' }
  const klaar = nu()
  const patch: Record<string, unknown> = res.ok
    ? {
      clearfacts_status: 'verstuurd', clearfacts_op: klaar, clearfacts_adres: adres, clearfacts_fout: null, clearfacts_bezig_tot: null, clearfacts_door: o.door,
      status: 'verwerkt', verwerkt_op: klaar, verwerkt_door: o.auto ? 'de app (doorgemaild naar Clearfacts)' : `${o.door} (doorgemaild naar Clearfacts)`, updated_at: klaar,
    }
    : { clearfacts_status: 'fout', clearfacts_fout: (res.error ?? 'Versturen mislukt').slice(0, 300), clearfacts_pogingen: (f.clearfacts_pogingen ?? 0) + 1, clearfacts_bezig_tot: null, updated_at: klaar }
  const { data: na, error: naFout } = await admin.from('aankoop_facturen').update(patch).eq('id', id).select(KOLOMMEN).maybeSingle()
  try {
    await admin.from('email_messages').insert({
      to_email: adres, subject: onderwerp, body: tekst, kind: 'aankoopfactuur_clearfacts', audience: 'admin', trigger_type: o.auto ? 'event' : 'manual',
      item_count: 1, related_id: id, status: res.ok ? 'sent' : 'error', error: res.ok ? null : (res.error ?? null), provider_id: res.ok ? res.id ?? null : null,
    })
  } catch { /* logboek is een extra */ }
  // De mail is weg, maar de factuur staat nog bij Te verwerken: dat zeggen we, zodat niemand ze een tweede keer stuurt.
  if (res.ok && naFout) return { ok: false, fout: 'De factuur is naar Clearfacts gemaild, maar dat kon niet bewaard worden. Stuur ze niet opnieuw: open ze en klik op "Staat al in Clearfacts".' }
  return res.ok ? { ok: true, factuur: (na as AankoopFactuur | null) ?? null } : { ok: false, fout: res.error ?? 'Versturen mislukt', factuur: (na as AankoopFactuur | null) ?? null }
}

/** Alle facturen die vanzelf naar Clearfacts mogen, na elkaar (hoogstens 15 per ronde). */
export async function clearfactsRonde(admin: Admin, tot: number): Promise<number> {
  const inst = await laadClearfacts(admin)
  const aan = (['bv', 'eenmanszaak'] as Entiteit[]).filter((e) => inst[e].aan && inst[e].vanaf)
  if (!aan.length) return 0
  const vroegst = aan.map((e) => inst[e].vanaf as string).sort()[0]
  const nuIso = nu()
  const { data } = await admin.from('aankoop_facturen').select(`${KOLOMMEN}, pad, clearfacts_bezig_tot`)
    .eq('status', 'te_verwerken').in('entiteit', aan).gte('ontvangen_op', vroegst)
    .or(`clearfacts_status.is.null,clearfacts_status.eq.fout,and(clearfacts_status.eq.bezig,clearfacts_bezig_tot.lt."${nuIso}")`)
    .order('ontvangen_op', { ascending: true }).limit(40)
  let gestuurd = 0
  for (const f of (data ?? []) as ClearfactsKandidaat[]) {
    if (gestuurd >= 15 || Date.now() > tot) break
    if (!clearfactsStand(f, inst).auto) continue
    const r = await stuurNaarClearfacts(admin, f.id, { door: 'de app', auto: true, inst })
    if (r.ok) gestuurd++
  }
  return gestuurd
}
