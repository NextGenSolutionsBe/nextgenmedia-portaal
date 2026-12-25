/**
 * Een scherm met een lijst waarvan de vraag verandert (een andere klant, het archief, een zoekwoord): lukt het laden
 * niet, dan blijft de vorige lijst niet staan alsof ze erbij hoort, en een trager antwoord van daarvoor telt niet meer.
 * Draaien: npx tsx --test tests/lijst-van-iets-anders.test.ts
 */
import './hulp-nepdatabank'
import { meldingen, nep, open, server } from './hulp-scherm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
nep['@/components/admin/persoon-foto'] = { PersoonFoto: () => null, PersoonKnop: () => null }
nep['@/components/admin/mail-composer'] = { MailComposer: () => null, MailDialog: () => null }
const h = React.createElement
const STUK = () => new Error('De databank reageert even niet.'), T = '2026-12-20T10:00:00Z'
const vink = (s: Awaited<ReturnType<typeof open>>, tekst: string) => { const l = s.velden(), i = l.findIndex((v) => v.type === 'label' && v.tekst.includes(tekst)); return l.slice(i).find((v) => v.props.type === 'checkbox')! }

test('goedkeuringsdeadlines: van klant A naar klant B', async () => {
  const { GoedkeuringDeadlines } = require('../components/admin/goedkeuring-deadlines')
  const rij = (k: string) => ({ id: `d-${k}`, client_id: k, klant: `Klant ${k}`, maanden: ['2027-01'], deadline: '2027-01-20', status: 'open', notitie: `feedback van ${k}`, auto_goedgekeurd: 0, tellingen: { bij_klant: 7, feedback: 0, goedgekeurd: 0, concept: 0 }, laatsteMail: null })
  let zet: (id: string) => void = () => {}
  const Ouder = () => { const [k, s] = React.useState('A'); zet = s; return h(GoedkeuringDeadlines, { clientId: k }) }
  const van = (url: string) => new URL(url, 'https://x.test').searchParams.get('client_id')
  const start = async () => { server.antwoord = ({ url }) => ({ deadlines: [rij(van(url) ?? 'A')] }); const s = await open(h(Ouder)); await s.klik('Deze klant'); assert.match(s.tekst(), /feedback van A/); return s }

  const s = await start()
  server.antwoord = () => STUK()
  zet('B'); await s.rust()
  assert.doesNotMatch(s.tekst(), /feedback van A/, 'de deadlines van klant A staan er nog')
  assert.match(s.tekst(), /Opnieuw proberen/)

  // Het antwoord voor A komt pas binnen als klant B er al staat.
  const t = await start()
  let laat: (x: unknown) => void = () => {}
  server.antwoord = ({ url }) => (van(url) === 'C' ? new Promise((r) => { laat = r }) : { deadlines: [rij(van(url)!)] })
  zet('C'); await t.rust(); zet('B'); await t.rust()
  assert.match(t.tekst(), /feedback van B/)
  laat({ deadlines: [rij('C')] }); await t.rust()
  assert.match(t.tekst(), /feedback van B/); assert.doesNotMatch(t.tekst(), /feedback van C/)
})

test('werkinstructies: het archief tonen', async () => {
  const { WerkinstructiesClient } = require('../app/admin/informatief/werkinstructies-client')
  const i = { id: 'w1', titel: 'Instructie die loopt', inhoud: 'x', versie: 1, bedrijf: null, dienst_slug: null, rol_sjabloon: null, soort: 'instructie', gearchiveerd_op: null, updated_at: T }
  const goed = { instructies: [i], gelezen: {}, lezers: {}, magBeheren: true, diensten: [], sjablonen: [] }
  let stuk = true
  server.antwoord = ({ url }) => (url.includes('archief=1') ? (stuk ? STUK() : { ...goed, instructies: [{ ...i, id: 'w2', titel: 'Oude instructie' }] }) : goed)
  const s = await open(h(WerkinstructiesClient))
  assert.match(s.tekst(), /Instructie die loopt/)
  vink(s, 'Gearchiveerde').props.onChange({ target: { checked: true } }); await s.rust()
  assert.doesNotMatch(s.tekst(), /Instructie die loopt|Nog geen werkinstructies/); assert.match(s.tekst(), /Opnieuw proberen/)
  stuk = false; await s.klik('Opnieuw proberen')
  assert.match(s.tekst(), /Oude instructie/); assert.doesNotMatch(s.tekst(), /Opnieuw proberen/)
  // Terug: de gewone lijst staat er weer.
  vink(s, 'Gearchiveerde').props.onChange({ target: { checked: false } }); await s.rust()
  assert.match(s.tekst(), /Instructie die loopt/)
})

test('verzonden mails: een ander zoekwoord', async () => {
  const { VerzondenMails } = require('../components/contracten/verzonden-mails')
  const mail = { id: 'm1', subject: 'Contract voor de bakkerij', to_email: 'x', cc: null, status: 'sent', created_at: T, sent_by_email: null, klant: null, contract_titel: null, error: null, provider_status: null }
  server.antwoord = () => ({ mails: [mail] })
  const s = await open(h(VerzondenMails, {}))
  assert.match(s.tekst(), /Contract voor de bakkerij/)
  server.antwoord = ({ url }) => (url.includes('q=garage') ? STUK() : { mails: [mail] })
  const zoek = s.velden().find((v) => v.type === 'input')!
  zoek.props.onChange({ target: { value: 'garage' } }); await s.rust()
  await new Promise((r) => setTimeout(r, 350)); await s.rust()
  assert.doesNotMatch(s.tekst(), /Contract voor de bakkerij/); assert.match(s.tekst(), /Opnieuw proberen/)
})

test('offertes bij een klant: verwijderd, maar het vernieuwen lukt niet', async () => {
  const { OffertesBij } = require('../components/admin/offertes-bij')
  const rij = { id: 'o1', titel: 'Website voorbeeld', status: 'concept', bedrag_excl: 1000, merk: 'nextgenmedia', created_at: T }
  let weg = false
  ;(globalThis as any).confirm = () => true
  server.antwoord = ({ url }) => (url.endsWith('/o1') ? ((weg = true), { ok: true }) : weg ? STUK() : { offertes: [rij] })
  const s = await open(h(OffertesBij, { clientId: 'k' }))
  meldingen.length = 0
  await s.velden().find((v) => v.props.title === 'Volledig verwijderen')!.props.onClick({ preventDefault() {} }); await s.rust()
  assert.deepEqual(meldingen, ['Offerte verwijderd.', 'fout: De lijst kon niet vernieuwd worden. Herlaad de pagina.'])
})

test('taken op het Command Center: niet alles gelezen is niet "niets te tekenen"', async () => {
  const { TakenBlok } = require('../components/admin/taken-blok')
  const antwoord = (extra: object) => ({ url }: { url: string }) => (url.includes('opties=1') ? { leden: [], ik: null, lijsten: [] } : { taken: [], teTekenen: [], statusFout: null, teVerversen: 0, ...extra })
  server.antwoord = antwoord({ teTekenenFout: false })
  assert.match((await open(h(TakenBlok))).tekst(), /Niets te tekenen/)
  server.antwoord = antwoord({ teTekenenFout: true })
  const s = await open(h(TakenBlok))
  assert.doesNotMatch(s.tekst(), /Niets te tekenen/); assert.match(s.tekst(), /Nog niet alles wat er te tekenen is/)
})
