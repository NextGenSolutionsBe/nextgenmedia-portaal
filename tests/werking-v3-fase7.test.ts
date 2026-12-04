// Werking versie 3, fase 7: goedgekeurde posts inplannen in Metricool.
// Uitvoeren: npx tsx --test tests/werking-v3-fase7.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { kiesConcept, doelMoment, netwerkenVan, inplanBody, conceptBody, gelijkenis, alsTijdstip, verdeelNetwerken, type AppPost, type McPost } from '../lib/content/metricool-plannen'
import { leesWerking } from '../lib/werking/instellingen'

const app = (x: Partial<AppPost> = {}): AppPost => ({
  id: 'a1', content_type: 'reel', platform: null, platforms: ['meta', 'linkedin'], planned_date: '2026-12-10', scheduled_date: null, planned_time: null,
  title: 'Nieuwe jas', caption: 'Nieuwe jas, zelfde goesting. Merken, campagnes en content maken we.', body: null, ...x,
})
const mc = (x: Partial<McPost> = {}): McPost => ({
  id: 100, uuid: 'u100', draft: true, autoPublish: false, text: 'Nieuwe jas, zelfde goesting. Merken, campagnes en content: dat is wat we maken.',
  media: ['https://static.metricool.com/x.mp4'], publicationDate: { dateTime: '2026-12-10T10:00:00', timezone: 'Europe/Brussels' },
  providers: [{ network: 'instagram', status: 'PENDING' }, { network: 'facebook' }], instagramData: { type: 'REEL' }, facebookData: { type: 'REEL' },
  creationDate: { dateTime: '2026-11-25T19:02:00' }, notes: [], ...x,
})

test('één concept op dezelfde dag = dat concept', () => {
  const k = kiesConcept(app(), [mc(), mc({ id: 101, uuid: 'u101', publicationDate: { dateTime: '2026-12-20T10:00:00' } })])
  assert.ok(k.ok && k.post.uuid === 'u100' && !k.alIngepland)
})

test('twee concepten op die dag met dezelfde kanalen = een mens kiest', () => {
  const k = kiesConcept(app({ caption: '', title: '', content_type: 'story' }), [mc(), mc({ id: 102, uuid: 'u102', text: 'iets anders' })])
  assert.ok(!k.ok && k.reden === 'twijfel' && k.kandidaten.length === 2)
})

test('één post per kanaal in Metricool (Meta en LinkedIn apart) = samen één post van de app', () => {
  const li = mc({ id: 104, uuid: 'u104', providers: [{ network: 'linkedin' }], instagramData: {}, facebookData: undefined })
  const k = kiesConcept(app(), [mc(), li])
  assert.ok(k.ok && k.posts.length === 2)
  assert.deepEqual(verdeelNetwerken([mc(), li], ['instagram', 'facebook', 'linkedin']), [['instagram', 'facebook'], ['linkedin']])
  // De app vraagt geen LinkedIn: dat concept blijft zoals het is.
  assert.deepEqual(verdeelNetwerken([mc(), li], ['instagram', 'facebook']), [['instagram', 'facebook'], null])
  // Een kanaal van de app dat nergens staat, komt bij het eerste.
  assert.deepEqual(verdeelNetwerken([mc()], ['instagram', 'facebook', 'tiktok']), [['instagram', 'facebook', 'tiktok']])
})

test('de tekst beslist tussen twee concepten', () => {
  const k = kiesConcept(app(), [mc({ id: 103, uuid: 'u103', text: 'Sluitingsdagen kerstperiode toonzaal' }), mc()])
  assert.ok(k.ok && k.post.uuid === 'u100')
})

test('al ingepland in Metricool (geen concept) = gekoppeld, geen fout', () => {
  const k = kiesConcept(app(), [mc({ draft: false })])
  assert.ok(k.ok && k.alIngepland)
  // Twee al ingeplande posts die niet samen horen: niets aanraken, ook geen fout.
  const twee = kiesConcept(app({ caption: '', title: '' }), [mc({ draft: false }), mc({ draft: false, id: 105, uuid: 'u105', text: 'iets anders' })])
  assert.ok(twee.ok && twee.alIngepland)
})

test('niets binnen drie dagen = geen concept', () => {
  const k = kiesConcept(app(), [mc({ publicationDate: { dateTime: '2026-12-20T10:00:00' } })])
  assert.ok(!k.ok && k.reden === 'geen_concept')
  assert.equal(kiesConcept(app({ planned_date: null }), [mc()]).ok, false)
})

test('uur: dat van de app, anders van het concept op die dag, anders het standaarduur', () => {
  assert.equal(doelMoment(app({ planned_time: '17:30:00' }), mc(), '09:00'), '2026-12-10T17:30:00')
  assert.equal(doelMoment(app(), mc(), '09:00'), '2026-12-10T10:00:00')
  assert.equal(doelMoment(app(), mc({ publicationDate: { dateTime: '2026-12-09T14:00:00' } }), '09:00'), '2026-12-10T09:00:00')
})

test('kanalen: Meta = Instagram en Facebook', () => {
  assert.deepEqual(netwerkenVan(app()), ['instagram', 'facebook', 'linkedin'])
  assert.deepEqual(netwerkenVan(app({ platforms: null, platform: 'instagram' })), ['instagram', 'facebook'])
})

test('inplannen: geen concept meer, automatisch publiceren, moment en kanalen van de app', () => {
  const p = inplanBody(mc(), '2026-12-10T17:30:00', ['instagram', 'facebook', 'linkedin'])
  assert.ok(p.ok)
  if (!p.ok) return
  assert.equal(p.body.draft, false)
  assert.equal(p.body.autoPublish, true)
  assert.deepEqual(p.body.publicationDate, { dateTime: '2026-12-10T17:30:00', timezone: 'Europe/Brussels' })
  assert.deepEqual(p.body.providers, [{ network: 'instagram' }, { network: 'facebook' }, { network: 'linkedin' }])
  assert.equal((p.body.instagramData as { type?: string }).type, 'REEL')
  assert.ok(p.body.linkedinData)
  assert.equal('creationDate' in p.body, false, 'wat Metricool zelf bijhoudt gaat niet terug')
  assert.deepEqual(p.body.media, mc().media, 'de media blijven die van het concept')
})

test('inplannen weigert wat het concept niet kan', () => {
  const zonderBeeld = inplanBody(mc({ media: [] }), '2026-12-10T10:00:00', ['instagram'])
  assert.ok(!zonderBeeld.ok && /beeld/.test(zonderBeeld.uitleg))
  const youtube = inplanBody(mc(), '2026-12-10T10:00:00', ['youtube'])
  assert.ok(!youtube.ok && /youtube/.test(youtube.uitleg))
  const zonderKanaal = inplanBody(mc({ providers: [] }), '2026-12-10T10:00:00', [])
  assert.equal(zonderKanaal.ok, false)
})

test('terug naar concept: zelfde moment, draft aan', () => {
  const b = conceptBody(mc({ draft: false }))
  assert.equal(b.draft, true)
  assert.deepEqual(b.publicationDate, mc().publicationDate)
})

test('tekst vergelijken negeert hoofdletters, opmaak en hashtags', () => {
  assert.ok(gelijkenis('Nieuwe JAS, zelfde goesting', '𝘕𝘪𝘦𝘶𝘸𝘦 jas zelfde goesting #nextgenmedia') > 0.3)
  assert.equal(gelijkenis('', 'iets'), 0)
})

test('Brusselse tijd naar tijdstip (winter +1, zomer +2)', () => {
  assert.equal(new Date(alsTijdstip('2026-12-10T10:00:00')).toISOString(), '2026-12-10T09:00:00.000Z')
  assert.equal(new Date(alsTijdstip('2027-06-30T10:00:00')).toISOString(), '2027-06-30T08:00:00.000Z')
})

test('instellingen: beginwaarden en grenzen', () => {
  const w = leesWerking({})
  assert.deepEqual(w.metricool, { inplannen: true, standaard_uur: '10:00', min_minuten_vooraf: 15 })
  assert.equal(leesWerking({ metricool: { standaard_uur: '25:00', inplannen: false } }).metricool.standaard_uur, '10:00')
  assert.equal(leesWerking({ metricool: { inplannen: false } }).metricool.inplannen, false)
  assert.equal(w.klanten.eerste_antwoord_werkdagen, 1)
  assert.equal(w.aanwerven.rode_weken, 4)
})
