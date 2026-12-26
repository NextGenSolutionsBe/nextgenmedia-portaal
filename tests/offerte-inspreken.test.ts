// Offerte inspreken: wat de AI teruggeeft nakijken en in het formulier zetten.
// Uitvoeren: npx tsx tests/offerte-inspreken.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  getalUitWoord, getallenInTekst, prijzenUitLijst, leesOfferteVoorstel, offerteInspraakPrompt, jsonUitAntwoord,
  type OfferteInspraakContext, type OfferteVoorstel,
} from '../lib/offerte-inspreken'
import { kopInvullen, metKlantContact, vulOfferteIn } from '../lib/offerte-invullen'
import { berekenPrijs, legeInhoud, type OfferteInhoud } from '../lib/offerte-fiche'
import { leesWerking } from '../lib/werking/instellingen'

const W = leesWerking(null)
const ctx: OfferteInspraakContext = {
  vandaag: '2026-12-02',
  spreker: 'Bram',
  klanten: [{ id: 'b1', naam: 'Bakkerij Peeters BV' }, { id: 'b2', naam: 'Bakkerij Janssens' }, { id: 'e', naam: 'Era Nobis NV' }],
  media: W.media,
  presets: W.presets,
  care: W.care.pakketten.map((p) => ({ naam: p.naam, prijs: p.prijs })),
  migratie_vanaf: W.care.migratie_vanaf,
  audit: { basis: W.verkoop.audit_basis, per_proces: W.verkoop.audit_per_proces, max: W.verkoop.max_processen },
}
const leeg = (): OfferteInhoud => legeInhoud('2026-12-02', '2027-01-01')
const opties = { overschrijven: false, merk: 'nextgenmedia' as const, media: W.media, presets: W.presets, standaardGeldigTot: '2027-01-01' }

const REELS = 'Offerte voor Bakkerij Peeters. Contentshoot op 15 januari voor reels: drie reels voor 700 euro, ondertiteling inbegrepen. Contact is Jan, jan@peeters.be.'
const reelsRuw = {
  klant: 'Bakkerij Peeters',
  merk: null,
  verantwoordelijke: null,
  algemeen: { projectnaam: 'Contentshoot reels', startdatum: 'Shoot op vrijdag 15 januari 2027', contactpersoon: 'Jan', email: 'jan@peeters.be', offertenummer: 'OF-9999' },
  diensten: [{ fiche: 'video_foto', velden: { type: ['reels'], videos: 3, ondertiteling: 'ja', formaten: ['9:16'], inbegrepen: ['Shoot op locatie', 'Montage'] } }],
  extra: [{ omschrijving: 'Contentshoot: 3 reels', bedrag: 700 }],
  prijs: { setup: 650 },
  opmerking: null,
}

test('getallen in woorden en cijfers', () => {
  assert.equal(getalUitWoord('zevenhonderd'), 700)
  assert.equal(getalUitWoord('tweeduizendvijfhonderd'), 2500)
  assert.equal(getalUitWoord('drieëntwintig'), 23)
  assert.equal(getalUitWoord('twaalfhonderd'), 1200)
  assert.equal(getalUitWoord('elfhonderdvijftig'), 1150)
  assert.equal(getalUitWoord('reels'), null)
  const g = getallenInTekst('Drie reels voor € 1.250,50, of zevenhonderd euro, of duizend tweehonderd, vijf duizend, 2,5k en 1250.')
  for (const n of [1250.5, 700, 1200, 5000, 2500, 1250, 3]) assert.ok(g.has(n), `mist ${n}`)
  // Een datum maakt geen duizendtal: "15 2027" is niet 15202.
  assert.ok(!getallenInTekst('op 15 2027').has(15202))
})

test('prijslijst: pakketten, presets, losse items, Care en de audit', () => {
  const p = prijzenUitLijst(ctx)
  for (const n of [595, 1495, 295, 300, 995, 6950, 149, 250, 450, 450 + 295 * 3]) assert.ok(p.has(n), `mist ${n}`)
  assert.ok(!p.has(650))
})

test('het voorbeeld: drie reels voor 700 euro', () => {
  const v = leesOfferteVoorstel(reelsRuw, ctx, REELS)!
  assert.ok(v)
  assert.deepEqual(v.klant, { id: 'b1', naam: 'Bakkerij Peeters BV' })
  assert.equal(v.klantGehoord, null)
  assert.equal(v.algemeen.projectnaam, 'Contentshoot reels')
  assert.equal(v.algemeen.email, 'jan@peeters.be')
  assert.equal(v.algemeen.offertenummer, undefined) // offertenummer vult de app zelf
  assert.equal(v.diensten.length, 1)
  assert.deepEqual(v.diensten[0].velden, { type: ['Reels'], videos: '3', formaten: ['9:16'], ondertiteling: 'ja', inbegrepen: 'Shoot op locatie\nMontage' })
  assert.deepEqual(v.extra, [{ omschrijving: 'Contentshoot: 3 reels', bedrag: '700' }])
  // 650 werd niet gezegd en staat niet in de prijslijst.
  assert.equal(v.prijs.setup, undefined)
  assert.deepEqual(v.weggelaten, ['€ 650 bij Prijs: Eenmalige setup of opstart'])
})

test('onbekende diensten en velden vallen weg, getallen en keuzes netjes', () => {
  const v = leesOfferteVoorstel({
    diensten: [
      { fiche: 'drone', velden: { hoogte: 100 } },
      { fiche: 'video_foto', velden: { onbestaand: 'x', videos: -3, revisies: 'veel', fotos: '12', type: ['Reels', 'Drone'], presentator_wie: 'De klant' } },
      { fiche: 'video_foto', velden: { videos: 9 } },
      { fiche: 'branding', velden: { pakketten_overzicht: 'iets' } },
    ],
  }, ctx, 'Twaalf foto en reels met drone')!
  assert.deepEqual(v.diensten.map((d) => d.key), ['video_foto', 'branding'])
  assert.deepEqual(v.diensten[0].velden, { type: ['Reels'], type_andere: 'Drone', fotos: '12', presentator: 'ja', presentator_wie: 'De klant' })
  assert.deepEqual(v.diensten[1].velden, {})
})

test('datums, btw, e-mail en telefoon: enkel wat klopt', () => {
  const v = leesOfferteVoorstel({
    algemeen: { geldig_tot: '2026-11-01', email: 'info@peeters.be', telefoon: '0470 12 34 56', projectnaam: 'Test' },
    prijs: { btw: 7, maanden: 6 },
  }, ctx, 'Bel 0470 12 34 56 voor de offerte.')!
  assert.equal(v.algemeen.geldig_tot, undefined)
  assert.equal(v.algemeen.email, undefined)
  assert.equal(v.algemeen.telefoon, '0470 12 34 56')
  assert.ok(v.weggelaten.includes('E-mailadres info@peeters.be'))
  assert.equal(v.prijs.btw, undefined)
  assert.equal(v.prijs.maanden, '6')
  const w = leesOfferteVoorstel({ algemeen: { geldig_tot: '2027-01-31' }, prijs: { btw: 0 } }, ctx, 'Geldig tot eind januari, klant buiten België.')!
  assert.equal(w.algemeen.geldig_tot, '2027-01-31')
  assert.equal(w.prijs.btw, '0')
})

test('pakket, presets, branding en losse items enkel uit de instellingen', () => {
  const v = leesOfferteVoorstel({
    merk: 'NextGenMedia',
    verantwoordelijke: 'Bram Reinquin',
    pakket: { key: 'groot', community: true },
    presets: [{ key: 'website_5', bedrag: null }, { key: 'bestaatniet' }, { key: 'hosting', bedrag: 1800 }, 'onderhoud_1'],
    branding: 'compleet',
    losse_items: [{ key: 'video_uur', aantal: 3 }, { key: 'drone_uur', aantal: 1 }],
  }, ctx, 'Pakket groot met community, website met vijf paginas, hosting, onderhoud, branding compleet, drie uur video.')!
  assert.equal(v.merk, 'nextgenmedia')
  assert.equal(v.verantwoordelijke, 'bram')
  assert.deepEqual(v.pakket, { key: 'groot', community: true, verlenging: false })
  assert.deepEqual(v.presets, [{ key: 'website_5', bedrag: null }, { key: 'hosting', bedrag: null }, { key: 'onderhoud_1', bedrag: null }])
  assert.ok(v.weggelaten.some((x) => x.includes('1.800') && x.includes('Hosting')), v.weggelaten.join(' | '))
  assert.equal(v.branding, 'compleet')
  assert.deepEqual(v.losse, [{ key: 'video_uur', aantal: 3 }])
  assert.equal(leesOfferteVoorstel({ pakket: { key: 'mega' } }, ctx, 'pakket mega'), null)
})

test('audit van NextGenSolutions: de prijs uit de instellingen mag', () => {
  const v = leesOfferteVoorstel({ merk: 'nextgensolutions', extra: [{ omschrijving: 'Audit (3 processen)', bedrag: 1335 }, { omschrijving: 'Workflow factuurverwerking', bedrag: 3900 }] }, ctx, 'Audit met drie processen en een workflow, prijs volgt.')!
  assert.equal(v.merk, 'nextgensolutions')
  assert.deepEqual(v.extra, [{ omschrijving: 'Audit (3 processen)', bedrag: '1335' }, { omschrijving: 'Workflow factuurverwerking', bedrag: '' }])
  assert.ok(v.weggelaten.some((x) => x.includes('Workflow factuurverwerking')))
})

test('klant: enkel bij een zekere match, anders de gehoorde naam', () => {
  const v = leesOfferteVoorstel({ klant: 'Bakkerij', algemeen: { projectnaam: 'Brood' } }, ctx, 'Voor de bakkerij, brood')!
  assert.equal(v.klant, null)
  assert.equal(v.klantGehoord, 'Bakkerij')
  assert.equal(leesOfferteVoorstel({}, ctx, 'niets'), null)
  assert.equal(leesOfferteVoorstel(null, ctx, 'niets'), null)
  assert.equal(leesOfferteVoorstel([1, 2], ctx, 'niets'), null)
})

test('antwoord van de AI en de opdracht', () => {
  assert.deepEqual(jsonUitAntwoord('Hier: {"a": 1} klaar'), { a: 1 })
  assert.equal(jsonUitAntwoord('geen json'), null)
  const p = offerteInspraakPrompt('drie reels voor 700 euro', ctx)
  assert.ok(p.includes('woensdag 2026-12-02'))
  assert.ok(p.includes('Bakkerij Peeters BV'))
  assert.ok(p.includes('"video_foto"'))
  assert.ok(p.includes('pakket "groot"'))
  assert.ok(!p.includes('pakketten_overzicht'))
  assert.ok(p.includes('drie reels voor 700 euro'))
})

const voorstel = (x: Partial<OfferteVoorstel>): OfferteVoorstel => ({
  klant: null, klantGehoord: null, merk: null, verantwoordelijke: null, algemeen: {}, diensten: [], pakket: null, presets: [], branding: null,
  losse: [], prijs: {}, extra: [], weggelaten: [], opmerking: null, ...x,
})

test('invullen: het voorbeeld in een lege offerte', () => {
  const v = leesOfferteVoorstel(reelsRuw, ctx, REELS)!
  const oud = leeg()
  const kopie = JSON.parse(JSON.stringify(oud))
  const r = vulOfferteIn(oud, v, opties)
  assert.deepEqual(oud, kopie) // de oude stand blijft voor Ongedaan maken
  assert.deepEqual(r.inhoud.diensten, ['video_foto'])
  assert.equal(r.inhoud.fiches.video_foto?.videos, '3')
  assert.equal(r.inhoud.algemeen.projectnaam, 'Contentshoot reels')
  assert.equal(r.inhoud.algemeen.geldig_tot, '2027-01-01')
  assert.deepEqual(r.inhoud.extra, [{ omschrijving: 'Contentshoot: 3 reels', bedrag: '700' }])
  assert.equal(berekenPrijs(r.inhoud.prijs, r.inhoud.extra).excl, 700)
  assert.ok(r.gevuld.includes('Video en fotografie'))
  assert.ok(r.gevuld.includes("Video en fotografie: Aantal video's"))
  assert.ok(r.gevuld.includes('Projectnaam'))
  assert.deepEqual(r.behouden, [])
})

test('invullen: enkel lege velden, tenzij overschrijven', () => {
  const oud = leeg()
  oud.algemeen.projectnaam = 'Bestaand'
  oud.diensten = ['video_foto']
  oud.fiches.video_foto = { videos: '2', inbegrepen: 'Montage' }
  oud.extra = [{ omschrijving: '', bedrag: '' }]
  const v = voorstel({ algemeen: { projectnaam: 'Nieuw', geldig_tot: '2027-01-31' }, diensten: [{ key: 'video_foto', velden: { videos: '3', inbegrepen: 'montage\nOndertiteling' } }], prijs: { btw: '0' }, extra: [{ omschrijving: 'Reels', bedrag: '700' }] })
  const r = vulOfferteIn(oud, v, opties)
  assert.equal(r.inhoud.algemeen.projectnaam, 'Bestaand')
  assert.equal(r.inhoud.algemeen.geldig_tot, '2027-01-31') // de standaard telt als leeg
  assert.equal(r.inhoud.fiches.video_foto?.videos, '2')
  assert.equal(r.inhoud.fiches.video_foto?.inbegrepen, 'Montage\nOndertiteling')
  assert.equal(r.inhoud.prijs.btw, '0') // 21% is de standaard
  assert.deepEqual(r.inhoud.extra, [{ omschrijving: 'Reels', bedrag: '700' }]) // de lege post werd gebruikt
  assert.deepEqual(r.behouden, ['Video en fotografie: Aantal video\'s', 'Projectnaam'])
  const o = vulOfferteIn(oud, v, { ...opties, overschrijven: true })
  assert.equal(o.inhoud.algemeen.projectnaam, 'Nieuw')
  assert.equal(o.inhoud.fiches.video_foto?.videos, '3')
  assert.deepEqual(o.behouden, [])
  // Nog eens invullen: geen dubbele post.
  const nog = vulOfferteIn(r.inhoud, v, opties)
  assert.equal(nog.inhoud.extra.length, 1)
  assert.ok(nog.behouden.includes('Post: Reels'))
})

test('invullen: pakket met de prijzen uit de instellingen, wat gezegd is gaat voor', () => {
  const groot = W.media.pakketten.find((p) => p.key === 'groot')!
  const v = voorstel({ pakket: { key: 'groot', community: true, verlenging: false }, diensten: [{ key: 'social_media', velden: { reels: '6', pakket: 'Iets anders' } }] })
  const r = vulOfferteIn(leeg(), v, opties)
  assert.equal(r.inhoud.prijs.maandelijks, String(groot.prijs))
  assert.equal(r.inhoud.prijs.maanden, String(W.media.looptijd_eerste_maanden))
  assert.equal(r.inhoud.fiches.social_media?.pakket, groot.naam)
  assert.equal(r.inhoud.fiches.social_media?.reels, '6')
  assert.equal(r.inhoud.fiches.social_media?.community, 'ja')
  assert.deepEqual(r.inhoud.extra.map((e) => [e.preset, e.bedrag]), [['community_management', String(groot.community)]])
  assert.ok(r.gevuld[0].startsWith(`Pakket ${groot.naam} met`))
  // Bij NextGenSolutions geen pakket van Media.
  const s = vulOfferteIn(leeg(), v, { ...opties, merk: 'nextgensolutions' })
  assert.equal(s.inhoud.prijs.maandelijks, undefined)
  assert.equal(s.notities.length, 1)
})

test('invullen: presets, ads zonder opstart, branding en losse items', () => {
  const v = voorstel({
    presets: [{ key: 'website_5', bedrag: '1800' }, { key: 'ads_een', bedrag: null }],
    branding: 'basis',
    losse: [{ key: 'video_uur', aantal: 3 }, { key: 'foto_uur', aantal: 1 }],
    prijs: { setup: '250' },
  })
  const r = vulOfferteIn(leeg(), v, opties)
  const lijn = (k: string) => r.inhoud.extra.find((e) => e.preset === k)
  assert.equal(lijn('website_5')?.bedrag, '1800')
  assert.ok(lijn('ads_een'))
  assert.equal(r.inhoud.prijs.setup, undefined)
  assert.ok(r.notities.some((n) => n.includes('opstartkost')))
  assert.equal(lijn('branding_basis')?.bedrag, String(W.presets.branding.pakketten.find((p) => p.key === 'basis')!.prijs))
  assert.equal(lijn('los_video_uur')?.bedrag, '900')
  assert.ok(lijn('los_video_uur')?.omschrijving.includes('3 × € 300 per uur'))
  assert.equal(lijn('los_foto_uur')?.bedrag, '195')
  assert.ok(r.inhoud.diensten.includes('website') && r.inhoud.diensten.includes('ads') && r.inhoud.diensten.includes('branding') && r.inhoud.diensten.includes('video_foto'))
  // Twee keer = geen dubbele lijnen.
  const nog = vulOfferteIn(r.inhoud, v, opties)
  assert.equal(nog.inhoud.extra.length, r.inhoud.extra.length)
})

test('klant, merk en verantwoordelijke bovenaan', () => {
  const v = { klant: { id: 'b1', naam: 'Bakkerij Peeters BV' }, merk: 'nextgensolutions' as const, verantwoordelijke: 'marco' as const }
  const a = kopInvullen({ klantId: null, merk: 'nextgenmedia', wie: null }, v, false)
  assert.deepEqual([a.klantId, a.merk, a.wie], ['b1', 'nextgensolutions', 'marco'])
  const b = kopInvullen({ klantId: 'e', merk: 'nextgensolutions', wie: 'bram' }, { ...v, merk: 'nextgenmedia' }, false)
  assert.deepEqual([b.klantId, b.merk, b.wie], ['e', 'nextgensolutions', 'bram'])
  assert.deepEqual(b.behouden, ['Klant', 'Van', 'Verantwoordelijke'])
  const c = kopInvullen({ klantId: 'e', merk: 'nextgensolutions', wie: 'bram' }, { ...v, merk: 'nextgenmedia' }, true)
  assert.deepEqual([c.klantId, c.merk, c.wie], ['b1', 'nextgenmedia', 'marco'])
  // Het gezegde contact blijft; de klant vult enkel aan wat leeg is.
  const i = metKlantContact({ ...leeg(), algemeen: { contactpersoon: 'Jan' } }, { contact_name: 'Piet', email: 'piet@x.be' })
  assert.deepEqual([i.algemeen.contactpersoon, i.algemeen.email, i.algemeen.feedback_contact], ['Jan', 'piet@x.be', 'Piet'])
})

test('een andere klant kiezen: het contact van de vorige klant gaat niet mee in de offerte', () => {
  const contact = (i: OfferteInhoud) => [i.algemeen.contactpersoon, i.algemeen.email, i.algemeen.feedback_contact]
  const piet = { contact_name: 'Piet', email: 'piet@x.test' }, els = { contact_name: 'Els', email: 'els@y.test' }
  const bijPiet = metKlantContact(leeg(), piet)
  assert.deepEqual(contact(bijPiet), ['Piet', 'piet@x.test', 'Piet'])
  assert.deepEqual(contact(metKlantContact(bijPiet, els, piet)), ['Els', 'els@y.test', 'Els'], 'de verkeerde klant verbeterd')
  assert.deepEqual(contact(metKlantContact(bijPiet, { contact_name: null, email: null }, piet)), ['', '', ''], 'een klant zonder contact krijgt niet dat van een ander')
  const eigen = { ...bijPiet, algemeen: { ...bijPiet.algemeen, contactpersoon: 'Nele', email: 'nele@x.test' } }
  assert.deepEqual(contact(metKlantContact(eigen, els, piet)), ['Nele', 'nele@x.test', 'Els'], 'zelf getypt blijft')
  assert.deepEqual(contact(metKlantContact(metKlantContact(bijPiet, null, piet), els, null)), ['Els', 'els@y.test', 'Els'], 'eerst losgekoppeld')
})
