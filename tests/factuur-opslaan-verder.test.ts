// Een facturatie-item opslaan als de verbinding onderweg wegvalt: opnieuw klikken gaat verder waar het stopte, zonder
// tweede reeks, tweede factuur of dubbele interne kost (25 dec 2026).
// Uitvoeren: npx tsx --test tests/factuur-opslaan-verder.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { meldingen, nep, open, server, vragen } from './hulp-scherm'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { deelstappen, metVolgnummer } from '../lib/deelstappen'

Object.assign((nep.sonner as any).toast, { warning: (t: string) => meldingen.push(`let op: ${t}`), info: (t: string) => meldingen.push(`info: ${t}`) })
const opgeladen: { naam: string; velden: any }[] = []
nep['@/lib/opladen-via-link'] = { laadOpViaLink: async (_r: string, f: { name: string }, o: any) => { opgeladen.push({ naam: f.name, velden: o.velden }) } }
const { FacturatieItemWizard } = require('../app/admin/invoices/item-wizard') as typeof import('../app/admin/invoices/item-wizard')

const klant = { id: 'k1', naam: 'Voorbeeld BV', contact: null, email: null, facturatie_email: 'x', telefoon: null, btw: 'BE0403170701', straat: 'Dorpsstraat 1', postcode: '3500', gemeente: 'Hasselt', land: 'België' }
/** Wat de server bewaarde. `val` = bij welke vraag de verbinding wegvalt, vóór of nadat de server ze verwerkte. */
let reeksen: any[], facturen: any[], kosten: any[], val: { bij: (url: string, b: any) => boolean; na: boolean } | null
beforeEach(() => { reeksen = []; facturen = []; kosten = []; val = null; meldingen.length = 0; vragen.length = 0; opgeladen.length = 0 })
server.antwoord = ({ url, body }) => {
  const valt = val?.bij(url, body) ? val : null
  if (valt) val = null
  if (valt && !valt.na) throw new TypeError('Failed to fetch')
  const uit = verwerk(url, body)
  if (valt) throw new TypeError('Failed to fetch')
  return uit
}
function verwerk(url: string, b: any) {
  if (url.endsWith('/keuzes')) return { klanten: [{ id: 'k1', naam: 'Voorbeeld BV', btw: null }], contracten: [], instellingen: { standaard_btw_pct: 21, betalingstermijn_dagen: 30, km_tarief_excl: 0.43, km_btw_pct: 21 } }
  if (url.endsWith('/artikelen')) return { artikelen: [] }
  if (url.includes('/klant?')) return { klant }
  if (url.endsWith('/invoices') && b.action === 'recurring') { const al = reeksen.find((r) => r.sleutel === b.aanmaak_sleutel); if (al) return { id: al.id, al_opgeslagen: true }; reeksen.push({ id: `r${reeksen.length + 1}`, sleutel: b.aanmaak_sleutel, body: b }); return { id: `r${reeksen.length}`, warning: null } }
  if (url.endsWith('/invoices') && b.action === 'aanmaken') { const al = facturen.find((r) => r.sleutel === b.aanmaak_sleutel); if (al) return { id: al.id, al_opgeslagen: true }; facturen.push({ id: `f${facturen.length + 1}`, sleutel: b.aanmaak_sleutel, body: b }); return { id: `f${facturen.length}`, warning: null } }
  if (url.endsWith('/kosten')) { if (b.action === 'kost_toevoegen') kosten.push({ ...b, status: 'actief' }); return { ok: true } }
  if (url.includes('/kosten?')) { const p = new URLSearchParams(url.split('?')[1]); return { kosten: kosten.filter((k) => (p.get('invoice_id') ? k.invoice_id === p.get('invoice_id') : k.recurring_id === p.get('recurring_id') && k.maand === p.get('maand'))) } }
  if (/\/invoices\/f\d$/.test(url)) { Object.assign(facturen.find((f) => url.endsWith(f.id))!, { aangepast: b }); return { ok: true } }
  throw new Error(`onbekende vraag ${url}`)
}

/** De wizard tot net voor opslaan: klant, type, één artikel van 500 en (bij `kost`) een interne kost van 120. */
async function wizard(o: { reeks?: boolean; kost?: boolean; notitie?: string }) {
  let dicht = false
  const s = await open(React.createElement(FacturatieItemWizard, { standaardDatum: '2027-01-31', onClose: () => { dicht = true } } as any))
  await s.klik('Voorbeeld BV'); await s.klik('Volgende')
  await s.klik(o.reeks ? 'Terugkerend' : 'Eenmalig')
  const stap2 = s.tekst()
  await s.klik('Volgende'); await s.klik('Artikel toevoegen')
  await s.typ('Naam van het artikel', 'Beheer'); await s.typ('Prijs per eenheid excl. btw', '500'); await s.klik('Toevoegen')
  if (o.kost) { await s.klik('Interne kost toevoegen'); await s.typ('Waarvoor', 'Videograaf'); await s.typ('Bedrag excl. btw', '120') } else await s.klik('Geen interne kost')
  await s.klik('Volgende')
  if (o.notitie) await s.typ('Interne notitie voor wie factureert', o.notitie)
  return { s, stap2, dicht: () => dicht, opslaan: () => s.klik(o.reeks ? 'Terugkerend opslaan' : 'Opslaan als te factureren') }
}

test('een nieuwe reeks: elk artikelveld, de notitie en de sleutel gaan mee; geen velden die nergens bewaard worden', async () => {
  const w = await wizard({ reeks: true, kost: true, notitie: 'Eerst bellen' })
  assert.ok(!w.stap2.includes('Prestatieperiode'))
  assert.ok(!w.s.tekst().includes('Bestand kiezen') && w.s.tekst().includes('staat bij de eerste maand'))
  await w.opslaan()
  const b = reeksen[0].body
  assert.equal(reeksen.length, 1); assert.ok(b.aanmaak_sleutel); assert.equal(b.note, 'Eerst bellen')
  assert.deepEqual([b.amount_excl, b.vat_pct, b.lines[0].btw_pct, b.lines[0].korting_pct, b.lines[0].eenheid], [500, 21, 21, 0, b.lines[0].eenheid])
  assert.deepEqual([kosten.length, new Set(kosten.map((k) => k.maand)).size], [12, 12])
  assert.ok(w.dicht() && meldingen.at(-1)!.startsWith('Terugkerende facturatie opgeslagen'))
})

test('een reeks: valt de verbinding weg bij een interne kost, dan gaat een tweede klik verder', async () => {
  for (const na of [false, true]) {
    reeksen = []; kosten = []; meldingen.length = 0
    const w = await wizard({ reeks: true, kost: true })
    let n = 0
    val = { na, bij: (url, b) => url.endsWith('/kosten') && b?.action === 'kost_toevoegen' && ++n === 5 }
    await w.opslaan()
    assert.ok(!w.dicht()); assert.match(meldingen.at(-1)!, /verbinding viel weg/); assert.equal(kosten.length, na ? 5 : 4)
    await w.opslaan()
    assert.ok(w.dicht()); assert.equal(reeksen.length, 1)
    assert.deepEqual([kosten.length, new Set(kosten.map((k) => k.maand)).size], [12, 12], `kosten, antwoord ${na ? 'na' : 'voor'} het bewaren weg`)
  }
})

test('een reeks: valt het antwoord op het aanmaken weg, dan komt er geen tweede reeks', async () => {
  const w = await wizard({ reeks: true })
  val = { na: true, bij: (url, b) => url.endsWith('/invoices') && b?.action === 'recurring' }
  await w.opslaan(); assert.ok(!w.dicht())
  await w.opslaan(); assert.ok(w.dicht()); assert.equal(reeksen.length, 1)
})

test('een reeks die er van de vorige poging al staat: het venster vraagt om na te kijken wat er toen op kwam', async () => {
  const gelukt = 'Terugkerende facturatie opgeslagen — elke maand verschijnt apart in “Te factureren”.'
  // Of het antwoord op de reeks zelf wegviel, of de verbinding pas bij een interne kost.
  for (const o of [{ reeks: true }, { reeks: true, kost: true }]) {
    reeksen = []; kosten = []
    const w = await wizard(o)
    val = { na: true, bij: (url, b) => (o.kost ? url.endsWith('/kosten') : b?.action === 'recurring') }
    await w.opslaan(); assert.ok(!w.dicht())
    meldingen.length = 0
    await w.opslaan(); assert.ok(w.dicht()); assert.equal(reeksen.length, 1)
    assert.deepEqual(meldingen, ['info: De vorige poging was toch gelukt. Kijk even na of alles erop staat.', gelukt])
  }
  // Lukt het meteen, dan valt er niets na te kijken.
  const w = await wizard({ reeks: true })
  meldingen.length = 0
  await w.opslaan()
  assert.deepEqual(meldingen, [gelukt])
})

test('een gewone factuur: kosten en bijlagen één keer, en wat je na een weggevallen antwoord aanpaste gaat mee', async () => {
  const w = await wizard({ kost: true })
  val = { na: true, bij: (url, b) => url.endsWith('/kosten') && b?.action === 'kost_toevoegen' }
  await w.opslaan(); assert.ok(!w.dicht()); assert.deepEqual([facturen.length, kosten.length], [1, 1])
  await w.s.typ('Interne notitie voor wie factureert', 'Nieuw')
  await w.opslaan(); assert.ok(w.dicht()); assert.deepEqual([facturen.length, kosten.length], [1, 1])
  assert.equal(facturen[0].aangepast.note, 'Nieuw')
})

test('deelstappen: wat lukte slaan we over, wat geweigerd werd mag opnieuw, wat onzeker is kijken we na', async () => {
  const d = deelstappen(), gestuurd: string[] = []
  const stuur = (s: string, r: boolean | Error) => async () => { gestuurd.push(s); if (r instanceof Error) throw r; return r }
  assert.equal(await d.doe('a', stuur('a', true), async () => false), true)
  assert.equal(await d.doe('a', stuur('a', true), async () => false), true)
  assert.equal(await d.doe('b', stuur('b', false), async () => true), false)
  assert.equal(await d.doe('b', stuur('b', true), async () => { throw new Error('niet nodig') }), true)
  await assert.rejects(d.doe('c', stuur('c', new TypeError('weg')), async () => false))
  assert.equal(await d.doe('c', stuur('c', true), async () => true), true)
  await assert.rejects(d.doe('d', stuur('d', new TypeError('weg')), async () => false))
  assert.equal(await d.doe('d', stuur('d', true), async () => false), true)
  assert.deepEqual(gestuurd, ['a', 'b', 'b', 'c', 'd', 'd'])
  // Twee precies gelijke kosten zijn twee kosten, ook als er intussen een andere weg is.
  assert.deepEqual(metVolgnummer(['x', 'y', 'x'], (x) => x).map((r) => r.sleutel), ['x#1', 'y#1', 'x#2'])
})
