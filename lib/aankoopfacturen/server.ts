import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import { factuurMailboxen, mapPaden, veiligeFout, type Mailbox } from '@/lib/mail-opvolging/mailboxen'
import { vandaagBrussel } from '@/lib/facturatie/planner-model'
import { AiFout, leesAankoopFactuur } from './ai'
import {
  EERSTE_KEER_DAGEN, FACTUUR_MAILBOXEN, MAX_MAIL_BYTES, MAX_PDF_BYTES, MAX_PDFS_PER_MAIL, bewarenUitInfo, factuurSleutel, heeftPdf,
  downloadNaam, isFactuurMailbox, isPdfDeel, lijktFactuurNaam, lijktPdf, mailTelt, sorteerTeVerwerken, veiligeNaam, viaInvoices,
  type AankoopFactuur, type AankoopStatus, type Lezing,
} from './model'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; storage: { from: (b: string) => any } }

export const BUCKET = 'aankoopfacturen'
const KOPPEN = ['delivered-to', 'x-original-to', 'envelope-to', 'x-forwarded-to']
const KOLOMMEN = 'id, mailbox, van_email, van_naam, onderwerp, ontvangen_op, bestandsnaam, grootte, leverancier, omschrijving, factuurnummer, factuurdatum, vervaldatum, bedrag_incl, bedrag_excl, munt, creditnota, al_betaald, status, verwerkt_op, verwerkt_door, gedownload_op, lees_fout'

export type ScanUitkomst = { mailbox: string; gelezen: number; pdfs: number; nieuw: number; fout: string | null; klaar: boolean; overgeslagen?: string }

type Kandidaat = { uid: number; message_id: string; van: string | null; vanNaam: string | null; onderwerp: string | null; ontvangen: string; via_invoices: boolean; grootte: number }

const normEmail = (v: unknown) => String(v ?? '').trim().toLowerCase()

/** Is er al een factuur met deze pdf, of dezelfde leverancier en hetzelfde nummer? */
async function alBekend(admin: Admin, sha: string, l: Lezing | null): Promise<boolean> {
  const { data } = await admin.from('aankoop_facturen').select('id').eq('sha256', sha).limit(1)
  if ((data ?? []).length) return true
  const sleutel = factuurSleutel(l?.leverancier ?? null, l?.factuurnummer ?? null)
  if (!sleutel) return false
  const { data: zelfde } = await admin.from('aankoop_facturen').select('id').eq('sleutel', sleutel).limit(1)
  return (zelfde ?? []).length > 0
}

/** Pdf in de opslag en de rij erbij. Twee rondes tegelijk = één rij (unieke index op sha256). */
async function bewaar(admin: Admin, mb: string, c: Kandidaat, index: number, naam: string, pdf: Uint8Array, sha: string, l: Lezing | null, status: AankoopStatus, leesFout: string | null): Promise<boolean> {
  const maand = (l?.factuurdatum ?? c.ontvangen).slice(0, 7)
  const pad = `${maand.slice(0, 4)}/${maand}/${randomUUID()}-${veiligeNaam(naam)}`
  const { error: upErr } = await admin.storage.from(BUCKET).upload(pad, Buffer.from(pdf), { contentType: 'application/pdf', upsert: false })
  if (upErr) throw new Error(`Opslag: ${upErr.message}`)
  const rij = {
    mailbox: mb, message_id: c.message_id, bijlage_index: index, van_email: c.van, van_naam: c.vanNaam, onderwerp: c.onderwerp, ontvangen_op: c.ontvangen,
    pad, bestandsnaam: veiligeNaam(naam), grootte: pdf.byteLength, sha256: sha, sleutel: factuurSleutel(l?.leverancier ?? null, l?.factuurnummer ?? null),
    leverancier: l?.leverancier ?? null, omschrijving: l?.omschrijving ?? null, factuurnummer: l?.factuurnummer ?? null, factuurdatum: l?.factuurdatum ?? null,
    vervaldatum: l?.vervaldatum ?? null, bedrag_incl: l?.bedrag_incl ?? null, bedrag_excl: l?.bedrag_excl ?? null, munt: l?.munt ?? 'EUR',
    creditnota: l?.creditnota ?? false, al_betaald: l?.al_betaald ?? false, zekerheid: l?.zekerheid ?? null, via_invoices: c.via_invoices,
    gelezen_op: l ? new Date().toISOString() : null, lees_fout: leesFout, status,
  }
  const { error } = await admin.from('aankoop_facturen').insert(rij)
  if (error) {
    await admin.storage.from(BUCKET).remove([pad]).then(() => null, () => null)
    if (/duplicate|unique/i.test(error.message)) return false
    throw new Error(error.message)
  }
  return true
}

/** Eén mailbox: nieuwe mails sinds de bladwijzer, pdf's eruit, lezen en bewaren zolang er tijd is. */
async function scanMailbox(admin: Admin, mb: Mailbox, tot: number): Promise<ScanUitkomst> {
  const uit: ScanUitkomst = { mailbox: mb.gebruiker, gelezen: 0, pdfs: 0, nieuw: 0, fout: null, klaar: true }
  // Eén ronde per mailbox tegelijk (planner en de knop Nu ophalen).
  await admin.from('aankoop_factuur_scan').upsert({ mailbox: mb.gebruiker }, { onConflict: 'mailbox', ignoreDuplicates: true }).then(() => null, () => null)
  const nu = new Date().toISOString()
  const { data: claim } = await admin.from('aankoop_factuur_scan').update({ bezig_tot: new Date(Date.now() + 180_000).toISOString() })
    .eq('mailbox', mb.gebruiker).or(`bezig_tot.is.null,bezig_tot.lt."${nu}"`).select('uidvalidity, laatste_uid')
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
          uid: m.uid, message_id: (env.messageId ?? `${mb.gebruiker}:${uidValidity}:${m.uid}`).slice(0, 500), van,
          vanNaam: env.from?.[0]?.name ? String(env.from[0].name).slice(0, 120) : null, onderwerp: env.subject ? String(env.subject).slice(0, 300) : null,
          ontvangen: (isNaN(datum.getTime()) ? new Date() : datum).toISOString(), via_invoices: via, grootte: Number(m.size ?? 0),
        })
      }

      for (const uid of uids) {
        const c = kandidaten.get(uid)
        if (c && c.grootte <= MAX_MAIL_BYTES) {
          if (Date.now() > tot) { uit.klaar = false; break }
          let ok = true
          try {
            const msg = await client.fetchOne(String(uid), { source: true }, { uid: true })
            const p = msg && msg.source ? await simpleParser(msg.source, { skipImageLinks: true, skipTextToHtml: true }) : null
            const pdfs = (p?.attachments ?? [])
              .filter((a) => isPdfDeel({ type: a.contentType, filename: a.filename }) && a.size <= MAX_PDF_BYTES && lijktPdf(a.content))
              .slice(0, MAX_PDFS_PER_MAIL)
            for (let i = 0; i < pdfs.length; i++) {
              const a = pdfs[i]
              uit.pdfs++
              const pdf = new Uint8Array(a.content)
              const sha = createHash('sha256').update(pdf).digest('hex')
              const { data: zelfde } = await admin.from('aankoop_facturen').select('id').eq('sha256', sha).limit(1)
              if ((zelfde ?? []).length) continue
              const naam = a.filename || `${c.onderwerp ?? 'factuur'}.pdf`
              const lezing = await leesAankoopFactuur(pdf, { onderwerp: c.onderwerp, van: c.van, bestandsnaam: naam, vandaag })
              let status: AankoopStatus | null = null
              let leesFout: string | null = null
              if (c.via_invoices) {
                status = lezing && !lezing.is_factuur && lezing.zekerheid >= 0.7 ? 'geen_factuur' : 'te_verwerken'
                if (!lezing) leesFout = 'De pdf kon niet gelezen worden. Open hem om na te kijken.'
              } else if (bewarenUitInfo(lezing)) {
                status = 'te_verwerken'
              } else if (!lezing && lijktFactuurNaam(c.onderwerp, naam)) {
                status = 'te_verwerken'
                leesFout = 'De pdf kon niet gelezen worden. Open hem om na te kijken.'
              }
              if (!status) continue
              if (await alBekend(admin, sha, lezing)) continue
              if (await bewaar(admin, mb.gebruiker, c, i, naam, pdf, sha, lezing, status, leesFout)) uit.nieuw++
            }
          } catch (e) {
            ok = false
            uit.fout = e instanceof AiFout ? e.message.slice(0, 200) : veiligeFout(e, mb)
          }
          // Lukte het niet (AI of opslag even weg), dan deze mail de volgende ronde opnieuw.
          if (!ok) { uit.klaar = false; break }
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
      uidvalidity: uidValidity || null, laatste_uid: laatste, laatst_gelezen_op: new Date().toISOString(), fout: uit.fout, bezig_tot: null,
    }).eq('mailbox', mb.gebruiker).then(() => null, () => null)
  }
  return uit
}

/** Alle factuurmailboxen, tegelijk, tot `msBudget` milliseconden. */
export async function haalFacturenOp(admin: Admin, msBudget = 90_000): Promise<ScanUitkomst[]> {
  const tot = Date.now() + msBudget
  const lijst = factuurMailboxen(isFactuurMailbox)
  const uit = await Promise.allSettled(lijst.map((mb) => scanMailbox(admin, mb, tot)))
  return uit.map((r, i) => (r.status === 'fulfilled' ? r.value : { mailbox: lijst[i].gebruiker, gelezen: 0, pdfs: 0, nieuw: 0, fout: veiligeFout(r.reason, lijst[i]), klaar: false }))
}

export type MailboxStand = { adres: string; gekoppeld: boolean; laatst_gelezen_op: string | null; fout: string | null }

/** De lijst en de stand van de mailboxen. */
export async function laadAankoopFacturen(admin: Admin, o: { status: AankoopStatus; zoek?: string | null }): Promise<{ facturen: AankoopFactuur[]; tellers: Record<AankoopStatus, number>; mailboxen: MailboxStand[] }> {
  let q = admin.from('aankoop_facturen').select(KOLOMMEN).eq('status', o.status)
  const zoek = (o.zoek ?? '').trim().replace(/[%,()]/g, ' ').slice(0, 60)
  if (zoek) q = q.or(`leverancier.ilike.%${zoek}%,factuurnummer.ilike.%${zoek}%,omschrijving.ilike.%${zoek}%,onderwerp.ilike.%${zoek}%,van_email.ilike.%${zoek}%`)
  q = o.status === 'verwerkt' ? q.order('verwerkt_op', { ascending: false, nullsFirst: false }).limit(300) : q.order('ontvangen_op', { ascending: false }).limit(500)
  const telling = (s: AankoopStatus) => admin.from('aankoop_facturen').select('id', { count: 'exact', head: true }).eq('status', s)
  const [{ data, error }, t1, t2, t3, { data: scans }] = await Promise.all([
    q, telling('te_verwerken'), telling('verwerkt'), telling('geen_factuur'),
    admin.from('aankoop_factuur_scan').select('mailbox, laatst_gelezen_op, fout'),
  ])
  if (error) throw new Error(error.message)
  const rijen = ((data ?? []) as AankoopFactuur[]).map((r) => ({ ...r, bedrag_incl: r.bedrag_incl === null ? null : Number(r.bedrag_incl), bedrag_excl: r.bedrag_excl === null ? null : Number(r.bedrag_excl) }))
  const gekoppeld = new Set(factuurMailboxen(isFactuurMailbox).map((m) => m.gebruiker))
  const perScan = new Map(((scans ?? []) as { mailbox: string; laatst_gelezen_op: string | null; fout: string | null }[]).map((s) => [s.mailbox, s]))
  return {
    facturen: o.status === 'te_verwerken' ? sorteerTeVerwerken(rijen) : rijen,
    tellers: { te_verwerken: t1.count ?? 0, verwerkt: t2.count ?? 0, geen_factuur: t3.count ?? 0 },
    mailboxen: (FACTUUR_MAILBOXEN as readonly string[]).map((adres) => ({
      adres, gekoppeld: gekoppeld.has(adres), laatst_gelezen_op: perScan.get(adres)?.laatst_gelezen_op ?? null, fout: perScan.get(adres)?.fout ?? null,
    })),
  }
}

/** Afvinken (in Clearfacts = verwerkt), terugzetten, of geen factuur. Enkel de status, nooit iets weg. */
export async function zetStatus(admin: Admin, id: string, status: AankoopStatus, door: string | null): Promise<AankoopFactuur | null> {
  const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() }
  if (status === 'verwerkt') { patch.verwerkt_op = new Date().toISOString(); patch.verwerkt_door = door }
  else { patch.verwerkt_op = null; patch.verwerkt_door = null }
  const { data, error } = await admin.from('aankoop_facturen').update(patch).eq('id', id).select(KOLOMMEN).maybeSingle()
  if (error) throw new Error(error.message)
  return (data as AankoopFactuur | null) ?? null
}

/** Een korte link naar de pdf (bekijken of downloaden); downloaden zet "gedownload". */
export async function pdfLink(admin: Admin, id: string, download: boolean): Promise<string | null> {
  const { data } = await admin.from('aankoop_facturen').select('pad, bestandsnaam, leverancier, factuurnummer').eq('id', id).maybeSingle()
  if (!data?.pad) return null
  const naam = download ? downloadNaam(data as { bestandsnaam: string; leverancier: string | null; factuurnummer: string | null }) : undefined
  const { data: link } = await admin.storage.from(BUCKET).createSignedUrl(data.pad, 120, naam ? { download: naam } : undefined)
  if (download) await admin.from('aankoop_facturen').update({ gedownload_op: new Date().toISOString() }).eq('id', id).then(() => null, () => null)
  return link?.signedUrl ?? null
}
