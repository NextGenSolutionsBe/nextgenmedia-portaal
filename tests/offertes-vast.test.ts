// Offertes, aanvragen en partnerboekingen die niet meer verspringen, verdwijnen of bij het andere bedrijf uitkomen.
//   npx tsx --test tests/offertes-vast.test.ts
import { tabellen, nepDb, dbStoring, resend } from './hulp-meetings-nep'
import Module from 'node:module'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { PDFDocument, PDFRawStream } from 'pdf-lib'
import { NextRequest } from 'next/server'

// React.cache bestaat enkel in een servercomponent; de rol en de medewerkersrij komen uit de nepdatabank.
const M = Module as unknown as { _load: (req: string, ouder: unknown, main: boolean) => unknown }
const laad = M._load
M._load = function (req, ouder, main) {
  if (req === '@/lib/portal-auth') return { resolvePortalSession: async () => null, magOfferteAanvaarden: () => true } // de klant opent de link uit de mail, zonder login
  const m = laad.call(this, req, ouder, main) as Record<string, unknown>
  if (req === '@/lib/supabase/server') return { ...m, getUserRole: async () => 'employee', getStaffRow: async (id: string) => tabellen.staff_members.find((r) => r.auth_user_id === id) ?? null }
  return req === 'react' && !m.cache ? { ...m, cache: (f: unknown) => f } : m
}

Object.getPrototypeOf(nepDb.from('clients')).range = function (this: { limit: (n: number) => unknown }, _van: number, tot: number) { return this.limit(tot + 1) }

const MEDIA = 'nextgenmedia', SOLUTIONS = 'nextgensolutions'
const U = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const K_MEDIA = U(1), K_SOL = U(2), K_NIEUW = U(3), JAN = 'u-solutions', AN = 'u-beide'

// Opslag in het geheugen, met dezelfde beperking als de bucket `offertes`.
const bestanden = new Map<string, Uint8Array>()
let png = true
const opslag = {
  from: () => ({
    list: async (map: string, o: { search: string }) => ({ data: Array.from(bestanden.keys()).filter((p) => p === `${map}/${o.search}`).map((p) => ({ name: p.slice(map.length + 1), metadata: { size: 10 } })), error: null }),
    upload: async (pad: string, b: Uint8Array, o: { contentType: string }) => {
      if (o.contentType === 'image/png' && !png) return { data: null, error: { message: 'mime type image/png is not supported' } }
      bestanden.set(pad, new Uint8Array(b)); return { data: {}, error: null }
    },
    download: async (pad: string) => { const b = bestanden.get(pad); return b ? { data: new Blob([Buffer.from(b)]), error: null } : { data: null, error: { message: 'weg' } } },
    remove: async (paden: string[]) => { for (const p of paden) bestanden.delete(p); return { data: null, error: null } },
  }),
}
const db = { from: nepDb.from, storage: opslag } as never

const { markeerVerstuurd, markeerAanvaard, maakOfferte, verwijderOfferte, accepteer, OfferteFout } = require('../lib/offertes-server') as typeof import('../lib/offertes-server')
const { pakketNaAkkoord } = require('../lib/content/media-pakket-server') as typeof import('../lib/content/media-pakket-server')
const { kopieReden, maakOpgemaakteOfferte } = require('../lib/offertes-opmaak-server') as typeof import('../lib/offertes-opmaak-server')
const { controleerReden } = require('../lib/financieel/fase7') as typeof import('../lib/financieel/fase7')
const { maakOffertePdf, zetAkkoordInBlok } = require('../lib/offerte-pdf') as typeof import('../lib/offerte-pdf')
const { klantBeslistOfferte, teamActie, teamDetail, AanvraagFout } = require('../lib/aanvragen/server') as typeof import('../lib/aanvragen/server')
const { isOpdrachtGeboekt, werkBoekingBij } = require('../lib/partner-boeking') as typeof import('../lib/partner-boeking')
const { controleerInvoer, magOfferte } = require('../app/api/admin/offertes/_toegang') as typeof import('../app/api/admin/offertes/_toegang')
const { magAanvraag } = require('../app/api/admin/aanvragen/_toegang') as typeof import('../app/api/admin/aanvragen/_toegang')

const door = { id: AN, email: null, naam: 'An' }
const offerte = (extra: Record<string, unknown> = {}) => ({
  id: U(50), token: 'x'.repeat(32), status: 'concept', titel: 'Reel', merk: MEDIA, bedrijf: MEDIA, bron: 'pdf', klant_naam: 'Bakkerij', client_id: null, opdracht_id: null,
  bedrag_excl: 100, geldig_tot: null, pdf_pad: 'offertes/a/offerte.pdf', pdf_naam: 'offerte.pdf', getekend_pdf_pad: null, handtekening_pad: null, inhoud: null, created_by: AN, ...extra,
})
const rij = (id = U(50)) => tabellen.offertes.find((o) => o.id === id)!

beforeEach(() => {
  for (const t of ['offertes', 'offerte_sjablonen', 'offerte_events', 'opdrachten', 'opdracht_notities', 'clients', 'client_services', 'staff_members', 'user_roles', 'contracts', 'invoices', 'ngs_deals', 'klant_aanvragen', 'app_settings', 'partner_ledger_entries', 'email_messages']) tabellen[t] = []
  dbStoring.tabellen.clear(); bestanden.clear(); png = true
  tabellen.staff_members = [{ id: 's1', auth_user_id: JAN, active: true, bedrijven: [SOLUTIONS], modules: [] }, { id: 's2', auth_user_id: AN, active: true, bedrijven: [], modules: [] }]
  tabellen.clients = [{ id: K_MEDIA, company_name: 'Media nv' }, { id: K_SOL, company_name: 'Software nv' }, { id: K_NIEUW, company_name: 'Nieuw nv' }]
  tabellen.opdrachten = [{ id: U(10), client_id: K_MEDIA, merk: MEDIA, bedrijf: MEDIA, diensten: [] }, { id: U(11), client_id: K_SOL, merk: SOLUTIONS, bedrijf: SOLUTIONS, diensten: [] }]
})

test('versturen zet een intussen aanvaarde offerte niet terug op verstuurd', async () => {
  const gelezen = offerte()
  tabellen.offertes = [offerte({ status: 'geaccepteerd' })]
  await markeerVerstuurd(db, gelezen as never, { aan: 'klant', logId: null, door })
  assert.equal(rij().status, 'geaccepteerd')
})

test('versturen: lukt het bewaren niet, dan zegt de app dat', async () => {
  dbStoring.tabellen.add('offertes')
  await assert.rejects(markeerVerstuurd(db, offerte() as never, { aan: 'klant', logId: null, door }), (e: unknown) => e instanceof OfferteFout && /mail is vertrokken/.test(e.message))
})

test('dezelfde pdf hoort nooit bij twee offertes, en een gedeelde pdf blijft staan bij verwijderen', async () => {
  const pad = `offertes/${U(90)}/offerte.pdf`
  bestanden.set(pad, new Uint8Array([1]))
  tabellen.offertes = [offerte({ pdf_pad: pad }), offerte({ id: U(51), pdf_pad: pad })]
  await assert.rejects(maakOfferte(db, { titel: 'Reel twee', merk: MEDIA, eigen_pad: pad, eigen_naam: 'a.pdf', klant_naam: 'Bakkerij', bedrag_excl: 100, geldig_tot: '2099-01-01' }, { userId: AN, email: null }), /hoort al bij een andere offerte/)
  await verwijderOfferte(db, U(50), null)
  assert.ok(bestanden.has(pad), 'de andere offerte heeft de pdf nog nodig')
  await verwijderOfferte(db, U(51), null)
  assert.ok(!bestanden.has(pad))
})

const tekenPng = `data:image/png;base64,${readFileSync('public/logo-pdf.png').toString('base64')}`
const inhoud = { algemeen: { datum: '2026-11-09', geldig_tot: '2099-12-09', projectnaam: 'Reels 2027' }, diensten: [], fiches: {}, prijs: { setup: '500', btw: '21' }, extra: [] }
const pdfInvoer = async (merk: string) => {
  const { leesInhoud } = await import('../lib/offerte-fiche')
  const { offerteBedrijf, contactUitPersoneel } = await import('../lib/offerte-afzender')
  return { merk, bedrijf: offerteBedrijf({ naam: 'NextGenMedia', website: 'nextgenmedia.be' }), contact: contactUitPersoneel('bram', null), foto: null, betalingstermijn: 14, klant: { naam: 'Bakkerij', contact: null, email: null, telefoon: null, adres: null, btw: null }, nummer: 'OF-2026-014', inhoud: leesInhoud(inhoud) } as never
}
/** De tekenopdrachten van elke pagina, uitgepakt. */
async function inhoudPerPagina(bytes: Uint8Array): Promise<string[]> {
  const pdf = await PDFDocument.load(bytes)
  return pdf.getPages().map((p) => {
    const c = p.node.normalizedEntries().Contents!
    return Array.from({ length: c.size() }, (_, i) => {
      const s = pdf.context.lookup(c.get(i)) as PDFRawStream
      const ruw = Buffer.from(s.getContents())
      try { return inflateSync(ruw).toString('latin1') } catch { return ruw.toString('latin1') }
    }).join('\n')
  })
}

test('het akkoord komt op de pdf die de klant kreeg: al de rest blijft exact', async () => {
  for (const merk of [MEDIA, SOLUTIONS]) {
    const verstuurd = await maakOffertePdf(await pdfInvoer(merk))
    const na = await zetAkkoordInBlok(verstuurd, { merk: merk as never, naam: 'Jan Peeters', op: '2026-11-10T09:15:00Z', handtekening: null })
    assert.ok(na)
    const [voor, erna] = [await inhoudPerPagina(verstuurd), await inhoudPerPagina(na)]
    assert.equal(erna.length, voor.length, 'geen extra pagina')
    let gewijzigd = 0
    voor.forEach((v, i) => { assert.ok(erna[i].includes(v.trim()), `pagina ${i + 1} houdt wat er stond`); if (erna[i].trim() !== v.trim()) gewijzigd++ })
    assert.equal(gewijzigd, 1, 'enkel de pagina met het akkoordblok krijgt er iets bij')
  }
  const los = await PDFDocument.create(); los.addPage()
  assert.equal(await zetAkkoordInBlok(await los.save(), { merk: MEDIA, naam: 'Jan', op: '2026-11-10T09:15:00Z' }), null, 'een pdf zonder ons blok')
})

const akkoord = { naam: 'Jan Peeters', akkoord_voorwaarden: true, akkoord_privacy: true, handtekening: tekenPng, ip: null, ua: null }
test('aanvaarden bouwt de offerte niet opnieuw op uit de instellingen van nu', async () => {
  const pad = `offertes/${U(91)}/offerte.pdf`
  const verstuurd = await maakOffertePdf(await pdfInvoer(MEDIA))
  bestanden.set(pad, verstuurd)
  tabellen.offertes = [offerte({ status: 'verstuurd', bron: 'opgemaakt', inhoud, pdf_pad: pad })]
  tabellen.app_settings = [{ key: 'offerte_instellingen', value: { betalingstermijn: 60 } }]
  await accepteer(db, 'x'.repeat(32), akkoord)
  const getekend = bestanden.get(rij().getekend_pdf_pad)
  assert.ok(getekend)
  const [voor, na] = [await inhoudPerPagina(verstuurd), await inhoudPerPagina(getekend)]
  voor.forEach((v, i) => assert.ok(na[i].includes(v.trim()), `pagina ${i + 1} is die van de klant`))
})

test('de handtekening blijft bewaard, ook als de pdf met het akkoord mislukt', async () => {
  tabellen.offertes = [offerte({ status: 'verstuurd' })] // de pdf zelf is niet te lezen
  await accepteer(db, 'x'.repeat(32), akkoord)
  assert.equal(rij().status, 'geaccepteerd')
  assert.ok(bestanden.has(rij().handtekening_pad), 'de handtekening staat op de offerte en in de opslag')
  assert.ok(rij().getekend_op)
})

test('een oude offerte nog eens aanvaarden zet het pakket van de klant niet terug', async () => {
  tabellen.offertes = [offerte({ status: 'geaccepteerd', bron: 'opgemaakt', client_id: K_MEDIA, inhoud: { ...inhoud, diensten: ['social_media'], fiches: { social_media: { pakket: 'Klein' } } } })]
  assert.equal((await pakketNaAkkoord(db, U(50))).pakket, 'klein')
  tabellen.clients[0].media_pakket = 'groot'
  tabellen.client_services[0].config.posts = 99
  assert.equal((await pakketNaAkkoord(db, U(50))).pakket, null)
  assert.equal(tabellen.clients[0].media_pakket, 'groot')
  assert.equal(tabellen.client_services[0].config.posts, 99)
})

test('is de verstuurde pdf beschadigd, dan komt er toch een document met het akkoord', async () => {
  const pad = `offertes/${U(92)}/offerte.pdf`
  bestanden.set(pad, (await maakOffertePdf(await pdfInvoer(MEDIA))).slice(0, 400))
  tabellen.offertes = [offerte({ status: 'verstuurd', bron: 'opgemaakt', inhoud, pdf_pad: pad })]
  await accepteer(db, 'x'.repeat(32), akkoord)
  assert.ok((await PDFDocument.load(bestanden.get(rij().getekend_pdf_pad)!)).getPageCount() > 0)
})

test('mislukt het onthouden van het pakket één keer, dan probeert de app het opnieuw', async () => {
  tabellen.offertes = [offerte({ status: 'geaccepteerd', bron: 'opgemaakt', client_id: K_MEDIA, inhoud: { ...inhoud, diensten: ['social_media'], fiches: { social_media: { pakket: 'Klein' } } } })]
  let keer = 0
  const haperend = { from: (t: string) => {
    const v = nepDb.from(t)
    if (t !== 'offerte_events') return v
    return new Proxy(v, { get: (o, k) => k === 'insert' && ++keer === 1 ? async () => ({ data: null, error: { message: 'even weg' } }) : typeof o[k as never] === 'function' ? (o[k as never] as () => unknown).bind(o) : o[k as never] })
  } }
  await pakketNaAkkoord(haperend as never, U(50))
  assert.equal(tabellen.offerte_events.filter((e) => e.soort === 'pakket_toegepast').length, 1)
})

test('een kopie onder het minimum krijgt altijd een reden die de server aanvaardt', () => {
  assert.equal(kopieReden('Vaste klant sinds 2020', 'OF-1'), 'Kopie: Vaste klant sinds 2020')
  assert.equal(kopieReden('Kopie: Vaste klant sinds 2020', 'OF-1'), 'Kopie: Vaste klant sinds 2020')
  for (const r of [undefined, null, '', 'Kopie: ']) assert.ok(controleerReden(kopieReden(r, 'OF-1')))
})

test('wie aan één bedrijf vastzit, ziet en maakt enkel offertes van dat bedrijf', async () => {
  tabellen.offertes = [offerte(), offerte({ id: U(51), merk: SOLUTIONS, bedrijf: null, created_by: null })]
  tabellen.offerte_sjablonen = [{ id: U(60), merk: MEDIA }, { id: U(61), merk: SOLUTIONS }]
  assert.equal(await magOfferte(JAN, U(50)), false)
  assert.equal(await magOfferte(JAN, U(51)), true)
  assert.equal(await magOfferte(AN, U(50)), true)

  const status = async (b: Record<string, unknown>) => (await controleerInvoer(JAN, b))?.status ?? 200
  assert.equal(await status({ client_id: K_MEDIA }), 403)
  assert.equal(await status({ client_id: K_MEDIA.toUpperCase() }), 403, 'hoofdletters in het id helpen niet')
  assert.equal(await status({ client_id: K_SOL, opdracht_id: U(10) }), 403)
  assert.equal(await status({ client_id: K_SOL, sjabloon_id: U(60) }), 403)
  assert.equal(await status({ client_id: K_NIEUW }), 200, 'een nieuwe klant hoort nog bij niemand')
  const b: Record<string, unknown> = { client_id: K_SOL, opdracht_id: U(11), sjabloon_id: U(61), merk: MEDIA }
  assert.equal(await status(b), 200)
  assert.equal(b.merk, SOLUTIONS)

  const vrij: Record<string, unknown> = { client_id: K_MEDIA.toUpperCase(), merk: MEDIA }
  assert.equal(await controleerInvoer(AN, vrij), null)
  assert.deepEqual(vrij, { client_id: K_MEDIA.toUpperCase(), merk: MEDIA }, 'zonder vast bedrijf verandert er niets')
})

const aanvraag = (extra: Record<string, unknown> = {}) => ({ id: U(70), client_id: K_MEDIA, bedrijf: MEDIA, status: 'aanvaard', type_label: 'Shoot', offerte_status: null, offerte_verstuurd_op: null, planning_datum: null, ...extra })

test('aanvragen: enkel die van het eigen bedrijf', async () => {
  tabellen.klant_aanvragen = [aanvraag(), aanvraag({ id: U(71), bedrijf: SOLUTIONS })]
  assert.deepEqual(await Promise.all([magAanvraag(JAN, U(70)), magAanvraag(JAN, U(71)), magAanvraag(AN, U(70))]), [false, true, true])
})

test('aanvraag: contracten en diensten van het andere bedrijf blijven weg', async () => {
  tabellen.klant_aanvragen = [aanvraag({ bedrijf: SOLUTIONS, type: 'ai', created_at: '2026-12-01T10:00:00Z' })]
  tabellen.contracts = [{ id: 'c1', title: 'Social', bedrijf: MEDIA, client_id: K_MEDIA, created_at: '1' }, { id: 'c2', title: 'Workflow', bedrijf: SOLUTIONS, client_id: K_MEDIA, created_at: '2' }]
  tabellen.client_services = [{ client_id: K_MEDIA, service_slug: 'social-media', active: true }]
  const context = async (vast: string | null) => { const c = (await teamDetail(db, U(70), vast))!.context; return [c.contracten.map((x) => x.id), c.diensten] }
  assert.deepEqual(await context(null), [['c2', 'c1'], ['social-media']])
  assert.deepEqual(await context(MEDIA), [['c1'], ['social-media']])
  assert.deepEqual(await context(SOLUTIONS), [['c2'], []])
})

const geenNawerk = { achtergrond: (p: Promise<unknown>) => { void p.catch(() => null) } } as never
test('inplannen haalt een net ingetrokken aanvraag niet terug', async () => {
  tabellen.klant_aanvragen = [aanvraag({ status: 'ingetrokken' })]
  await assert.rejects(teamActie(db, aanvraag() as never, { actie: 'planning', datum: '2099-01-05' } as never, 'An', geenNawerk), (e: unknown) => e instanceof AanvraagFout && e.status === 409)
  assert.equal(tabellen.klant_aanvragen[0].status, 'ingetrokken')
})

test('de klant aanvaardt nooit een offerte die intussen vervangen werd', async () => {
  const a = aanvraag({ status: 'offerte', offerte_status: 'open', offerte_verstuurd_op: '2026-12-24T10:00:00.123+00:00' })
  tabellen.klant_aanvragen = [{ ...a }]
  await assert.rejects(klantBeslistOfferte(db, a as never, 'aanvaard', null, 'Jan', geenNawerk, '2026-12-23T10:00:00Z'), (e: unknown) => e instanceof AanvraagFout && /vervangen/.test(e.publiek))
  assert.equal(tabellen.klant_aanvragen[0].offerte_status, 'open')
  // Dezelfde offerte, anders geschreven tijdstip; en een open scherm van vóór deze versie stuurt niets mee.
  assert.equal((await klantBeslistOfferte(db, a as never, 'aanvaard', null, 'Jan', geenNawerk, '2026-12-24T10:00:00.123Z')).offerte_status, 'aanvaard')
  tabellen.klant_aanvragen = [{ ...a }]
  assert.equal((await klantBeslistOfferte(db, a as never, 'aanvaard', null, 'Jan', geenNawerk)).offerte_status, 'aanvaard')
})

test('partneropdracht: één keer in de boekhouding, en niet boeken als we het niet weten', async () => {
  assert.equal(await isOpdrachtGeboekt(db, U(80)), false)
  tabellen.partner_ledger_entries = [{ id: 'l1', assignment_id: U(80) }]
  assert.equal(await isOpdrachtGeboekt(db, U(80)), true)
  dbStoring.tabellen.add('partner_ledger_entries')
  assert.equal(await isOpdrachtGeboekt(db, U(81)), true)
})

test('partneropdracht opnieuw afgerond: een open post volgt, een afgerekende blijft en geeft een melding', async () => {
  const b = { freelancer_id: 'p2', kind: 'payout_owed', direction: 'we_pay_partner', amount: 800, client_id: null, description: 'Opdracht' }
  tabellen.partner_ledger_entries = [{ id: 'l1', assignment_id: U(80), status: 'pending', amount: 500, freelancer_id: 'p1' }]
  assert.equal(await werkBoekingBij(db, U(80), b), null)
  assert.deepEqual([tabellen.partner_ledger_entries.length, tabellen.partner_ledger_entries[0].amount, tabellen.partner_ledger_entries[0].freelancer_id], [1, 800, 'p2'])
  tabellen.partner_ledger_entries[0].status = 'settled'
  assert.equal(await werkBoekingBij(db, U(80), b), null, 'zelfde bedrag en partner: niets te melden')
  assert.match((await werkBoekingBij(db, U(80), { ...b, amount: 900 }))!, /al afgerekend aan/)
  assert.equal(tabellen.partner_ledger_entries[0].amount, 800)
})

// ── De databank werkt even niet mee, of iemand anders was net voor ──

/** Net voor de offerte bewaard wordt gebeurt er iets; geeft het een tekst, dan weigert de databank met die fout. */
const tussendoor = (doe: () => string | void) => ({ storage: opslag, from: (t: string) => {
  const v = nepDb.from(t)
  if (t !== 'offertes') return v
  const update = v.update.bind(v)
  v.update = (w: unknown) => { const fout = doe(); return fout ? { eq: () => ({ select: () => ({ single: async () => ({ data: null, error: { message: fout } }) }) }) } as never : update(w) }
  return v
} }) as never
const verstuurd = () => { tabellen.offertes = [offerte({ status: 'verstuurd' })] }
const is409 = (e: unknown) => e instanceof OfferteFout && e.status === 409

test('trok iemand de offerte net in, dan zegt de app niet dat ze aanvaard is', async () => {
  for (const doe of [(d: never) => accepteer(d, 'x'.repeat(32), akkoord), (d: never) => markeerAanvaard(d, U(50), { via: 'mail' }, door)]) {
    verstuurd()
    await assert.rejects(doe(tussendoor(() => { rij().status = 'ingetrokken' })), is409)
    assert.equal(rij().status, 'ingetrokken')
    // Aanvaardde ze net iemand anders (twee keer klikken), dan is dat gewoon goed.
    verstuurd()
    assert.equal((await doe(tussendoor(() => { rij().status = 'geaccepteerd' }))).status, 'geaccepteerd')
  }
})

test('zijn de eigen voorwaarden niet na te kijken, dan is er nog niets aanvaard', async () => {
  verstuurd()
  dbStoring.tabellen.add('app_settings')
  await assert.rejects(accepteer(db, 'x'.repeat(32), akkoord))
  assert.equal(rij().status, 'verstuurd')
})

test('lukt de pdf met het akkoord niet, dan weten het team en de klant dat', async () => {
  verstuurd() // de pdf zelf is niet te lezen
  resend.verstuurd.length = 0; resend.sleutels.clear()
  await accepteer(db, 'x'.repeat(32), akkoord)
  assert.match(resend.verstuurd[0].text, /pdf met het akkoord kon niet bewaard worden/)
  verstuurd()
  const { POST } = require('../app/api/offerte/[token]/accepteer/route') as typeof import('../app/api/offerte/[token]/accepteer/route')
  const r = await POST(new NextRequest('https://app.test/x', { method: 'POST', body: JSON.stringify(akkoord) }), { params: { token: 'x'.repeat(32) } })
  assert.deepEqual([r.status, (await r.json()).handtekening_op_pdf], [200, false])
})

const opmaak = () => ({ merk: MEDIA, verantwoordelijke: 'bram', client_id: K_MEDIA, inhoud: { ...inhoud, diensten: ['consultancy'], fiches: { consultancy: { onderwerp: 'Strategie' } } } })
test('een offerte opmaken: zonder de instellingen, het bedrijf of de contactpersoon komt er geen offerte', async () => {
  for (const tabel of ['app_settings', 'personeel', 'bedrijven']) {
    dbStoring.tabellen.add(tabel)
    await assert.rejects(maakOpgemaakteOfferte(db, opmaak(), { userId: AN, email: null }), tabel)
    dbStoring.tabellen.delete(tabel)
    assert.equal(tabellen.offertes.length, 0, tabel)
  }
  await maakOpgemaakteOfferte(db, opmaak(), { userId: AN, email: null })
  assert.equal(tabellen.offertes.length, 1)
})

test('een offerte opmaken: lukt het bewaren van de inhoud niet, dan blijft er geen lege offerte achter', async () => {
  let keer = 0
  // De eerste keer bewaren (de fiches) weigert; koppelen aan de kaart en opruimen lukken.
  const haperend = tussendoor(() => { const fiches = ++keer === 2; return fiches ? 'even weg' : undefined })
  await assert.rejects(maakOpgemaakteOfferte(haperend, opmaak(), { userId: AN, email: null }), /even weg/)
  assert.equal(tabellen.offertes.length, 0)
})
