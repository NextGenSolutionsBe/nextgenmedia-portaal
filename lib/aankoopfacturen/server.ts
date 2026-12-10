import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import { factuurMailboxen, mapPaden, veiligeFout, type Mailbox } from '@/lib/mail-opvolging/mailboxen'
import { vandaagBrussel } from '@/lib/facturatie/planner-model'
import { AiFout, leesAankoopFactuur } from './ai'
import { gmailKop, gmailRuw, gmailToken, gmailZoek, type GmailKop } from './gmail'
import { isKostSoort, leesRegimes, type BtwRegime, type Regimes } from './beroepskosten'
import {
  EERSTE_KEER_DAGEN, FACTUUR_MAILBOXEN, MAX_MAIL_BYTES, MAX_PDF_BYTES, MAX_PDFS_PER_MAIL, bepaalEntiteit, bewarenUitInfo, factuurSleutel, heeftPdf,
  downloadNaam, isFactuurMailbox, isPdfDeel, lijktFactuurNaam, lijktPdf, mailTelt, portaalLink, portaalStand, sorteerTeVerwerken, veiligeNaam, viaInvoices,
  type AankoopFactuur, type AankoopStatus, type Entiteit, type EntiteitFilter, type Lezing, type Portaal, type PortaalStand, type Ritme,
} from './model'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; storage: { from: (b: string) => any } }

export const BUCKET = 'aankoopfacturen'
export const OPGELADEN = 'opgeladen'
const INSTELLINGEN = 'aankoopfacturen'
const KOPPEN = ['delivered-to', 'x-original-to', 'envelope-to', 'x-forwarded-to']
const KOLOMMEN = 'id, mailbox, van_email, van_naam, onderwerp, ontvangen_op, bestandsnaam, grootte, leverancier, omschrijving, factuurnummer, factuurdatum, vervaldatum, bedrag_incl, bedrag_excl, munt, creditnota, al_betaald, status, verwerkt_op, verwerkt_door, gedownload_op, lees_fout, entiteit, entiteit_bron, klant_naam, klant_btw, opgeladen_door, kost_soort, kost_soort_bron, kost_uitleg, btw_verlegd'
const ONLEESBAAR = 'De pdf kon niet gelezen worden. Open hem om na te kijken.'

/** Een fout die de gebruiker mag lezen (400). */
export class AankoopFout extends Error {}

export type ScanUitkomst = { mailbox: string; gelezen: number; pdfs: number; nieuw: number; fout: string | null; klaar: boolean; overgeslagen?: string }

/** Waar een pdf vandaan komt: een mail (info@, invoices@, Gmail) of opgeladen. */
type Herkomst = { mailbox: string; message_id: string; van: string | null; vanNaam: string | null; onderwerp: string | null; ontvangen: string; via_invoices: boolean; opgeladen_door?: string | null }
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
  const { data: zelfde } = await admin.from('aankoop_facturen').select(kol).eq('sleutel', sleutel).limit(1)
  return (zelfde ?? [])[0] ?? null
}

/** De rij erbij (en de pdf in de opslag, tenzij hij er al staat). Twee rondes tegelijk = één rij (unieke index op sha256). */
async function bewaar(admin: Admin, h: Herkomst, index: number, naam: string, pdf: Uint8Array, sha: string, l: Lezing | null, status: AankoopStatus, leesFout: string | null, bestaandPad?: string): Promise<AankoopFactuur | null> {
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
    ...lezingVelden(l), lees_fout: leesFout, status,
  }
  const { data, error } = await admin.from('aankoop_facturen').insert(rij).select(KOLOMMEN).maybeSingle()
  if (error) {
    if (!bestaandPad) await admin.storage.from(BUCKET).remove([pad]).then(() => null, () => null)
    if (/duplicate|unique/i.test(error.message)) return null
    throw new Error(error.message)
  }
  return (data as AankoopFactuur | null) ?? null
}

/**
 * De pdf's uit één mail: lezen en bewaren volgens de regel van de mailbox.
 * Via invoices@ telt elke pdf; anders (info@, Gmail) enkel wat de AI zeker als
 * factuur aan ons herkent. Gooit een fout als de AI of de opslag even weg is,
 * zodat de mail de volgende ronde opnieuw komt.
 */
async function verwerkMail(admin: Admin, h: Herkomst, bron: Buffer | Uint8Array, vandaag: string): Promise<{ pdfs: number; nieuw: number }> {
  const uit = { pdfs: 0, nieuw: 0 }
  const p = await simpleParser(Buffer.from(bron), { skipImageLinks: true, skipTextToHtml: true })
  const pdfs = (p.attachments ?? [])
    .filter((a) => isPdfDeel({ type: a.contentType, filename: a.filename }) && a.size <= MAX_PDF_BYTES && lijktPdf(a.content))
    .slice(0, MAX_PDFS_PER_MAIL)
  for (let i = 0; i < pdfs.length; i++) {
    const a = pdfs[i]
    uit.pdfs++
    const pdf = new Uint8Array(a.content)
    const sha = createHash('sha256').update(pdf).digest('hex')
    const { data: zelfde } = await admin.from('aankoop_facturen').select('id').eq('sha256', sha).limit(1)
    if ((zelfde ?? []).length) continue
    const naam = a.filename || `${h.onderwerp ?? 'factuur'}.pdf`
    const lezing = await leesAankoopFactuur(pdf, { onderwerp: h.onderwerp, van: h.van, bestandsnaam: naam, vandaag })
    let status: AankoopStatus | null = null
    let leesFout: string | null = null
    if (h.via_invoices) {
      status = lezing && !lezing.is_factuur && lezing.zekerheid >= 0.7 ? 'geen_factuur' : 'te_verwerken'
      if (!lezing) leesFout = ONLEESBAAR
    } else if (bewarenUitInfo(lezing)) {
      status = 'te_verwerken'
    } else if (!lezing && lijktFactuurNaam(h.onderwerp, naam)) {
      status = 'te_verwerken'
      leesFout = ONLEESBAAR
    }
    if (!status) continue
    if (await alBekend(admin, sha, lezing)) continue
    if (await bewaar(admin, h, i, naam, pdf, sha, lezing, status, leesFout)) uit.nieuw++
  }
  return uit
}

/** Eén IMAP-mailbox: nieuwe mails sinds de bladwijzer, pdf's eruit, lezen en bewaren zolang er tijd is. */
async function scanMailbox(admin: Admin, mb: Mailbox, tot: number): Promise<ScanUitkomst> {
  const uit: ScanUitkomst = { mailbox: mb.gebruiker, gelezen: 0, pdfs: 0, nieuw: 0, fout: null, klaar: true }
  // Eén ronde per mailbox tegelijk (planner en de knop Nu ophalen).
  await admin.from('aankoop_factuur_scan').upsert({ mailbox: mb.gebruiker }, { onConflict: 'mailbox', ignoreDuplicates: true }).then(() => null, () => null)
  const { data: claim } = await admin.from('aankoop_factuur_scan').update({ bezig_tot: new Date(Date.now() + 180_000).toISOString() })
    .eq('mailbox', mb.gebruiker).or(`bezig_tot.is.null,bezig_tot.lt."${nu()}"`).select('uidvalidity, laatste_uid')
  if (!claim || !claim.length) return { ...uit, klaar: false, overgeslagen: 'Er loopt al een ronde voor deze mailbox.' }
  const st = claim[0] as { uidvalidity: number | null; laatste_uid: number | null }

  const vandaag = vandaagBrussel()
  const client = new ImapFlow({ host: mb.host, port: mb.poort, secure: mb.poort === 993, auth: { user: mb.gebruiker, pass: mb.wachtwoord }, logger: false, socketTimeout: 90_000 })
  let uidValidity = 0
  let laatste: number | null = null
  try {
    await client.connect()
    const { inbox } = mapPaden(await client.list())
    const lock = await client.getMailboxLock(inbox, { readOnly: true })
    try {
      const box = client.mailbox
      uidValidity = box && typeof box === 'object' ? Number(box.uidValidity ?? 0) : 0
      const vorige = st && Number(st.uidvalidity) === uidValidity && st.laatste_uid ? Number(st.laatste_uid) : null
      laatste = vorige
      const gevonden = vorige
        ? await client.search({ uid: `${vorige + 1}:*` }, { uid: true })
        : await client.search({ since: new Date(Date.now() - EERSTE_KEER_DAGEN * 86_400_000) }, { uid: true })
      const uids = (Array.isArray(gevonden) ? gevonden : []).filter((u) => !vorige || u > vorige).sort((a, b) => a - b).slice(0, 600)
      if (!uids.length) return uit

      // Goedkoop: envelop, structuur en een paar koppen. Enkel mails met een pdf blijven over.
      const kandidaten = new Map<number, Kandidaat>()
      for await (const m of client.fetch(uids, { uid: true, envelope: true, bodyStructure: true, size: true, headers: KOPPEN }, { uid: true })) {
        uit.gelezen++
        const env = m.envelope
        if (!env || !heeftPdf(m.bodyStructure)) continue
        const van = normEmail(env.from?.[0]?.address) || null
        const ontvangers = [...(env.to ?? []), ...(env.cc ?? [])].map((a) => a?.address)
        const via = viaInvoices(mb.gebruiker, ontvangers, m.headers ? m.headers.toString('utf8') : '')
        if (!mailTelt({ via_invoices: via, van })) continue
        const datum = env.date ? new Date(env.date) : new Date()
        kandidaten.set(m.uid, {
          uid: m.uid, mailbox: mb.gebruiker, message_id: (env.messageId ?? `${mb.gebruiker}:${uidValidity}:${m.uid}`).slice(0, 500), van,
          vanNaam: env.from?.[0]?.name ? String(env.from[0].name).slice(0, 120) : null, onderwerp: env.subject ? String(env.subject).slice(0, 300) : null,
          ontvangen: (isNaN(datum.getTime()) ? new Date() : datum).toISOString(), via_invoices: via, grootte: Number(m.size ?? 0),
        })
      }

      for (const uid of uids) {
        const c = kandidaten.get(uid)
        if (c && c.grootte <= MAX_MAIL_BYTES) {
          if (Date.now() > tot) { uit.klaar = false; break }
          try {
            const msg = await client.fetchOne(String(uid), { source: true }, { uid: true })
            if (msg && msg.source) {
              const r = await verwerkMail(admin, c, msg.source, vandaag)
              uit.pdfs += r.pdfs
              uit.nieuw += r.nieuw
            }
          } catch (e) {
            // Lukte het niet (AI of opslag even weg), dan deze mail de volgende ronde opnieuw.
            uit.fout = e instanceof AiFout ? e.message.slice(0, 200) : veiligeFout(e, mb)
            uit.klaar = false
            break
          }
        }
        laatste = uid
      }
    } finally { lock.release() }
  } catch (e) {
    uit.fout = veiligeFout(e, mb)
    uit.klaar = false
  } finally {
    await client.logout().catch(() => client.close())
    await admin.from('aankoop_factuur_scan').update({
      uidvalidity: uidValidity || null, laatste_uid: laatste, laatst_gelezen_op: nu(), fout: uit.fout, bezig_tot: null,
    }).eq('mailbox', mb.gebruiker).then(() => null, () => null)
  }
  return uit
}

type GmailRij = { account_email: string; access_token: string | null; refresh_token: string | null; token_verloopt_op: string | null; laatste_datum: number | null }

/** Eén gekoppelde Gmail: mails met een pdf sinds de bladwijzer, oudste eerst. Zelfde regel als info@. */
async function scanGmail(admin: Admin, account: string, tot: number): Promise<ScanUitkomst> {
  const uit: ScanUitkomst = { mailbox: account, gelezen: 0, pdfs: 0, nieuw: 0, fout: null, klaar: true }
  const { data: claim } = await admin.from('aankoop_gmail').update({ bezig_tot: new Date(Date.now() + 180_000).toISOString() })
    .eq('account_email', account).not('refresh_token', 'is', null).or(`bezig_tot.is.null,bezig_tot.lt."${nu()}"`)
    .select('account_email, access_token, refresh_token, token_verloopt_op, laatste_datum')
  if (!claim || !claim.length) return { ...uit, klaar: false, overgeslagen: 'Er loopt al een ronde voor deze mailbox.' }
  const st = claim[0] as GmailRij
  let laatste: number | null = st.laatste_datum === null ? null : Number(st.laatste_datum)
  let tokens: { access_token: string; token_verloopt_op: string } | undefined
  const vandaag = vandaagBrussel()
  try {
    const t = await gmailToken(st)
    tokens = t.nieuw
    const na = laatste ?? Date.now() - EERSTE_KEER_DAGEN * 86_400_000
    const ids = await gmailZoek(t.token, na, 500)
    // Enveloppen in kleine groepjes; pas als ze er allemaal zijn, oudste eerst verwerken
    // (Gmail geeft de nieuwste eerst, en de bladwijzer mag nooit iets overslaan).
    const koppen: GmailKop[] = []
    for (let i = 0; i < ids.length; i += 8) {
      if (Date.now() > tot) { uit.klaar = false; return uit }
      koppen.push(...await Promise.all(ids.slice(i, i + 8).map((id) => gmailKop(t.token, id))))
    }
    const lijst = koppen.filter((k) => laatste === null || k.datum > laatste).sort((a, b) => a.datum - b.datum)
    for (const k of lijst) {
      uit.gelezen++
      if (Date.now() > tot) { uit.klaar = false; break }
      const via = viaInvoices(account, k.ontvangers, k.koppen)
      if (k.grootte <= MAX_MAIL_BYTES && mailTelt({ via_invoices: via, van: k.van })) {
        try {
          const ruw = await gmailRuw(t.token, k.id)
          const r = await verwerkMail(admin, {
            mailbox: account, message_id: k.messageId ?? `gmail:${account}:${k.id}`, van: k.van, vanNaam: k.vanNaam, onderwerp: k.onderwerp,
            ontvangen: new Date(k.datum || Date.now()).toISOString(), via_invoices: via,
          }, ruw, vandaag)
          uit.pdfs += r.pdfs
          uit.nieuw += r.nieuw
        } catch (e) {
          uit.fout = e instanceof Error ? e.message.slice(0, 200) : 'Lezen lukte niet.'
          uit.klaar = false
          break
        }
      }
      laatste = k.datum
    }
  } catch (e) {
    uit.fout = e instanceof Error ? e.message.slice(0, 200) : 'Gmail lezen lukte niet.'
    uit.klaar = false
  } finally {
    await admin.from('aankoop_gmail').update({
      ...(tokens ?? {}), laatste_datum: laatste, laatst_gelezen_op: nu(), fout: uit.fout, bezig_tot: null, updated_at: nu(),
    }).eq('account_email', account).then(() => null, () => null)
  }
  return uit
}

/**
 * Facturen van vóór 10 dec 2026 (ronde 2) één keer opnieuw lezen voor het
 * bedrijf, de soort beroepskost en verlegde btw. Raakt enkel die nieuwe velden
 * (en al betaald van nee naar ja); wat met de hand gekozen is blijft.
 */
async function herleesOud(admin: Admin, tot: number, max = 6): Promise<number> {
  const { data } = await admin.from('aankoop_facturen').select('id, pad, bestandsnaam, onderwerp, van_email, entiteit, kost_soort, al_betaald')
    .is('entiteit_gelezen_op', null).order('ontvangen_op', { ascending: false }).limit(max)
  let gedaan = 0
  const vandaag = vandaagBrussel()
  for (const r of (data ?? []) as { id: string; pad: string; bestandsnaam: string; onderwerp: string | null; van_email: string | null; entiteit: Entiteit | null; kost_soort: string | null; al_betaald: boolean }[]) {
    if (Date.now() > tot) break
    const patch: Record<string, unknown> = { entiteit_gelezen_op: nu() }
    const { data: blob } = await admin.storage.from(BUCKET).download(r.pad)
    if (blob) {
      let l: Lezing | null
      try {
        l = await leesAankoopFactuur(new Uint8Array(await blob.arrayBuffer()), { onderwerp: r.onderwerp, van: r.van_email, bestandsnaam: r.bestandsnaam, vandaag })
      } catch (e) {
        if (e instanceof AiFout) break
        l = null
      }
      if (l) {
        patch.klant_naam = l.klant_naam
        patch.klant_btw = l.klant_btw
        patch.btw_verlegd = l.btw_verlegd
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
  const { data: rijen } = await admin.from('aankoop_facturen').select('pad').in('pad', paden)
  const inGebruik = new Set(((rijen ?? []) as { pad: string }[]).map((r) => r.pad))
  const weg = paden.filter((p) => !inGebruik.has(p))
  if (weg.length) await admin.storage.from(BUCKET).remove(weg).then(() => null, () => null)
}

/** Alle factuurmailboxen en gekoppelde Gmails, tegelijk, tot `msBudget` milliseconden. Daarna oude facturen herlezen. */
export async function haalFacturenOp(admin: Admin, msBudget = 90_000): Promise<ScanUitkomst[]> {
  const tot = Date.now() + msBudget
  const lijst = factuurMailboxen(isFactuurMailbox)
  const { data: gmails } = await admin.from('aankoop_gmail').select('account_email').not('refresh_token', 'is', null)
  const accounts = ((gmails ?? []) as { account_email: string }[]).map((g) => g.account_email)
  const taken: { naam: string; werk: () => Promise<ScanUitkomst> }[] = [
    ...lijst.map((mb) => ({ naam: mb.gebruiker, werk: () => scanMailbox(admin, mb, tot) })),
    ...accounts.map((a) => ({ naam: a, werk: () => scanGmail(admin, a, tot) })),
  ]
  const uit = await Promise.allSettled(taken.map((t) => t.werk()))
  const rondes = uit.map((r, i) => (r.status === 'fulfilled' ? r.value : { mailbox: taken[i].naam, gelezen: 0, pdfs: 0, nieuw: 0, fout: r.reason instanceof Error ? r.reason.message.slice(0, 200) : 'Lezen lukte niet.', klaar: false }))
  if (Date.now() < tot - 15_000) await herleesOud(admin, tot - 5_000).catch(() => 0)
  await ruimOpgeladenOp(admin).catch(() => null)
  return rondes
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
  }, 0, naam, pdf, sha, lezing, 'te_verwerken', leesFout, pad)
  if (!factuur) { await weg(); throw new AankoopFout('Deze factuur staat er al.') }
  return { factuur }
}

// ── Instellingen: btw-regime per bedrijf ────────────────────────────────────

export async function laadRegimes(admin: Admin): Promise<Regimes> {
  const { data } = await admin.from('app_settings').select('value').eq('key', INSTELLINGEN).maybeSingle()
  return leesRegimes((data?.value as { regimes?: unknown } | null)?.regimes)
}

export async function zetRegime(admin: Admin, entiteit: Entiteit, regime: BtwRegime, door: string | null): Promise<Regimes> {
  const { data } = await admin.from('app_settings').select('value').eq('key', INSTELLINGEN).maybeSingle()
  const waarde = (data?.value && typeof data.value === 'object' ? data.value : {}) as Record<string, unknown>
  const regimes = { ...leesRegimes(waarde.regimes), [entiteit]: regime }
  const { error } = await admin.from('app_settings').upsert({ key: INSTELLINGEN, value: { ...waarde, regimes }, updated_at: nu(), updated_by_email: door }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
  return regimes
}

// ── Leveranciers met een facturenpagina ─────────────────────────────────────

export type PortaalMetStand = Portaal & { stand: PortaalStand }

export async function laadPortalen(admin: Admin): Promise<PortaalMetStand[]> {
  const sinds = new Date(Date.now() - 450 * 86_400_000).toISOString()
  const [{ data: portalen }, { data: facturen }] = await Promise.all([
    admin.from('aankoop_portalen').select('id, naam, link, ritme, entiteit, actief').eq('actief', true).order('naam'),
    admin.from('aankoop_facturen').select('leverancier, factuurdatum, ontvangen_op').neq('status', 'geen_factuur').not('leverancier', 'is', null).gte('ontvangen_op', sinds).limit(3000),
  ])
  const vandaag = vandaagBrussel()
  const lijst = (facturen ?? []) as { leverancier: string | null; factuurdatum: string | null; ontvangen_op: string }[]
  return ((portalen ?? []) as Portaal[]).map((p) => ({ ...p, stand: portaalStand(p, lijst, vandaag) }))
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
  const { data } = await admin.from('aankoop_gmail').select('account_email, laatst_gelezen_op, fout, gekoppeld_op').not('refresh_token', 'is', null).order('account_email')
  return ((data ?? []) as { account_email: string; laatst_gelezen_op: string | null; fout: string | null; gekoppeld_op: string | null }[])
    .map((g) => ({ adres: g.account_email, laatst_gelezen_op: g.laatst_gelezen_op, fout: g.fout, gekoppeld_op: g.gekoppeld_op }))
}

/** Koppeling bewaren na de terugkeer van Google. Een nieuwe koppeling start 31 dagen terug. */
export async function bewaarGmail(admin: Admin, t: { account_email: string; access_token: string; refresh_token: string | null; token_verloopt_op: string }, door: string | null): Promise<void> {
  const { data: oud } = await admin.from('aankoop_gmail').select('refresh_token').eq('account_email', t.account_email).maybeSingle()
  const { error } = await admin.from('aankoop_gmail').upsert({
    account_email: t.account_email, access_token: t.access_token, refresh_token: t.refresh_token ?? oud?.refresh_token ?? null,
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

export type MailboxStand = { adres: string; gekoppeld: boolean; laatst_gelezen_op: string | null; fout: string | null }
export type Overzicht = {
  facturen: AankoopFactuur[]
  tellers: Record<AankoopStatus, number>
  perEntiteit: Record<EntiteitFilter, number>
  mailboxen: MailboxStand[]
  gmails: GmailStand[]
  portalen: PortaalMetStand[]
  regimes: Regimes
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
  const [{ data, error }, t1, t2, t3, e1, e2, e3, { data: scans }, gmails, portalen, regimes] = await Promise.all([
    q, telling('te_verwerken'), telling('verwerkt'), telling('geen_factuur'), perEnt('bv'), perEnt('eenmanszaak'), perEnt(null),
    admin.from('aankoop_factuur_scan').select('mailbox, laatst_gelezen_op, fout'),
    laadGmails(admin).catch(() => []), laadPortalen(admin).catch(() => []), laadRegimes(admin).catch(() => leesRegimes(null)),
  ])
  if (error) throw new Error(error.message)
  const rijen = ((data ?? []) as AankoopFactuur[]).map((r) => ({ ...r, bedrag_incl: r.bedrag_incl === null ? null : Number(r.bedrag_incl), bedrag_excl: r.bedrag_excl === null ? null : Number(r.bedrag_excl) }))
  const gekoppeld = new Set(factuurMailboxen(isFactuurMailbox).map((m) => m.gebruiker))
  const perScan = new Map(((scans ?? []) as { mailbox: string; laatst_gelezen_op: string | null; fout: string | null }[]).map((s) => [s.mailbox, s]))
  const bv = e1.count ?? 0, ez = e2.count ?? 0, geen = e3.count ?? 0
  return {
    facturen: o.status === 'te_verwerken' ? sorteerTeVerwerken(rijen) : rijen,
    tellers: { te_verwerken: t1.count ?? 0, verwerkt: t2.count ?? 0, geen_factuur: t3.count ?? 0 },
    perEntiteit: { alle: bv + ez + geen, bv, eenmanszaak: ez, geen },
    mailboxen: (FACTUUR_MAILBOXEN as readonly string[]).map((adres) => ({
      adres, gekoppeld: gekoppeld.has(adres), laatst_gelezen_op: perScan.get(adres)?.laatst_gelezen_op ?? null, fout: perScan.get(adres)?.fout ?? null,
    })),
    gmails, portalen, regimes,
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
  const { data } = await admin.from('aankoop_facturen').select('pad, bestandsnaam, leverancier, factuurnummer').eq('id', id).maybeSingle()
  if (!data?.pad) return null
  const naam = download ? downloadNaam(data as { bestandsnaam: string; leverancier: string | null; factuurnummer: string | null }) : undefined
  const { data: link } = await admin.storage.from(BUCKET).createSignedUrl(data.pad, 120, naam ? { download: naam } : undefined)
  if (download) await admin.from('aankoop_facturen').update({ gedownload_op: nu() }).eq('id', id).then(() => null, () => null)
  return link?.signedUrl ?? null
}
