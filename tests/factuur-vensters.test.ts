// De vensters van Facturen: een bestaande factuur die niet geladen kan worden toont geen leeg formulier, wat je zelf typte
// blijft staan, een laat antwoord telt enkel voor het adres dat er nog staat, en elk venster zegt welke regels het laadde
// (25 dec 2026). Uitvoeren: npx tsx --test tests/factuur-vensters.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { meldingen, nep, open, server, vragen } from './hulp-scherm'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

Object.assign((nep.sonner as any).toast, { warning: (t: string) => meldingen.push(`let op: ${t}`), info: (t: string) => meldingen.push(`info: ${t}`) })
/** Onderdelen die de test zelf bedient: wat het venster hun de laatste keer meegaf. */
const deel: Record<string, any> = {}
const leeg = () => null, onderdeel = (naam: string) => (p: any) => { deel[naam] = p; return null }
Object.assign(nep, {
  './kilometer-check': { KilometerCheck: onderdeel('km') }, './interne-kost': { InterneKostCheck: onderdeel('kost') }, './factuur-maken': { FactuurMaken: onderdeel('maken') },
  './kosten-en-winst': { KostenEnWinstDialoog: onderdeel('kosten'), KostenSamenvatting: onderdeel('samenvatting') },
  './bundelen': { Bundelen: leeg }, './datum-snel': { DatumVeld: leeg }, './planner/planner-detail': { Lade: (p: any) => p.children, StatusBadge: leeg }, './planner/reeks-bewerken': { ReeksBewerken: leeg },
  '@/components/admin/uren-verslag': { UrenVerslag: leeg },
})
Object.assign(globalThis, { window: { addEventListener() {}, removeEventListener() {} } })
/** Staat het formulier op slot? Een browser laat dan niets typen, het nagebootste scherm wel. */
let opSlot = false
Object.assign(globalThis, { React: { ...React, createElement: (type: any, p: any, ...k: any[]) => { if (type === 'fieldset') opSlot = !!p?.disabled; return (React.createElement as any)(type, p, ...k) } } })

const { FactuurEditor } = require('../app/admin/invoices/factuur-editor') as typeof import('../app/admin/invoices/factuur-editor')
const { FacturatieItemWizard } = require('../app/admin/invoices/item-wizard') as typeof import('../app/admin/invoices/item-wizard')
const { KilometerVenster } = require('../app/admin/invoices/kilometer-venster') as typeof import('../app/admin/invoices/kilometer-venster')
const { ItemDetail } = require('../app/admin/invoices/item-detail') as typeof import('../app/admin/invoices/item-detail')
const { InterneKostCheck } = require('../app/admin/invoices/interne-kost') as typeof import('../app/admin/invoices/interne-kost')
const { Facturatieronde } = require('../app/admin/invoices/facturatieronde') as typeof import('../app/admin/invoices/facturatieronde')

const klant = { id: 'k1', naam: 'Voorbeeld BV', contact: null, email: null, facturatie_email: null, telefoon: null, btw: 'BE0403170701', straat: 'Stationsstraat 1', postcode: '3600', gemeente: 'Genk', land: 'België' }
const regel = { id: 'r1', volgnr: 1, artikel: 'Beheer', omschrijving: 'Beheer januari', aantal: 1, eenheid: 'maand', prijs_excl: 979, btw_pct: 21, korting_pct: 0, korting_eur: 0, is_extra: false, classificatie: 'dienst', opmerking: null }
const factuur = { id: 'i1', verzendstatus: 'te_versturen', invoice_date: '2027-01-31', due_date: '2027-03-02', payment_term_days: 30, periode: '2027-01', client_id: 'k1', contract_id: null, description: 'Beheer januari', reference: 'REF-7', currency: 'EUR', note: 'Eerst bellen', vat_pct: 21, factuur_type: 'eenmalig', sent_at: null }
const item = (id: string) => ({
  id, bron: id.startsWith('inv:') ? 'invoice' : 'recurring', invoice_id: id.startsWith('inv:') ? id.slice(4) : null, recurring_id: id.startsWith('inv:') ? null : 'a', maand: null, status: 'gepland', ontbrekend: [], aandacht: [], bijlagen: [],
  contract_id: null, client_id: 'k1', verzonden_op: null, verzonden_door: null, betaald_op: null, betaald_bedrag: 0, bedrag_incl: 1184.59, km_ritten: null,
  detail: { klant, project: null, titel: 'Beheer', type: null, datum: '2027-01-31', prestatie_van: null, prestatie_tot: null, periode: '2027-01', betaaltermijn: 30, klant_referentie: 'PO-77', bestelbon: null, regels: [regel], mededeling: null, notitie: null, extern_factuurnummer: nummer },
})
const moment = (id: string): any => ({ id, bronId: id.slice(4), bron: id.startsWith('inv:') ? 'invoice' : 'recurring', klant: 'Voorbeeld BV', datum: '2027-01-31', status: 'gepland', type: 'Factuur', acties: { kanVerplaatsen: false }, bedrag_excl: 979 })

/** De bewaarde factuur en haar nummer, welke vraag weigert, en wat een bewaring of routeberekening nog laat wachten. */
let bewaard: any, nummer: string | null, stuk: string | null, poort: Promise<unknown> | null, routes: Record<string, (km: number) => void>
beforeEach(() => { bewaard = { factuur, regels: [regel], wijzigingen: [] }; nummer = null; stuk = null; poort = null; routes = {}; meldingen.length = 0; vragen.length = 0; opSlot = false })
server.antwoord = async ({ url, body }) => {
  if (stuk && url.includes(stuk)) return new Error('De databank reageert even niet.')
  if (url.endsWith('/keuzes')) return { klanten: [{ id: 'k1', naam: klant.naam, btw: null }], contracten: [], instellingen: { standaard_btw_pct: 21, betalingstermijn_dagen: 30, km_tarief_excl: 0.43, km_btw_pct: 21 } }
  if (url.endsWith('/artikelen')) return { artikelen: [] }
  if (url.includes('/klant?')) return { klant }
  if (url.includes('/item?')) return item(decodeURIComponent(url.split('id=')[1]))
  if (url.includes('volgend-nummer')) return { nummer: '2027-0021' }
  if (url.includes('/kilometers')) return body ? new Promise((r) => { routes[body.naar.adres] = (km) => r({ km, van: { ...body.van, lat: 1, lon: 1 }, naar: { ...body.naar, kort: 'Genk', lat: 2, lon: 2 } }) }) : { tarief: 0.43, btw: 21, voorstellen: [] }
  if (body && url.endsWith('/i1')) { await poort; bewaard = { ...bewaard, factuur: { ...bewaard.factuur, ...body, regels: undefined }, regels: body.regels }; return { ok: true } }
  return url.endsWith('/i1') ? structuredClone(bewaard) : { ok: true }
}
const niets = () => {}
const patch = () => vragen.filter((v) => v.body && v.url.endsWith('/i1')).at(-1)?.body
const editor = () => open(React.createElement(FactuurEditor, { invoiceId: 'i1', onClose: niets, onSaved: niets }))
const wizard = (o: object = { invoiceId: 'i1' }) => open(React.createElement(FacturatieItemWizard, { ...o, onClose: niets }))
const venster = () => open(React.createElement(KilometerVenster, { momentId: 'inv:i1', onSluit: niets, onKlaar: niets }))

test('een bestaande factuur die niet geladen kan worden: geen leeg formulier om te bewaren, wel Opnieuw proberen', async () => {
  stuk = '/i1'
  const s = await editor()
  assert.match(s.tekst(), /Deze factuur kon niet geladen worden\. De databank reageert even niet\./)
  assert.ok(!s.tekst().includes('Nog in te vullen') && !s.knoppen().includes('Verwijderen'))
  await assert.rejects(() => s.klik('Opslaan'), /staat uit/)
  stuk = null
  await s.klik('Opnieuw proberen')
  assert.deepEqual([s.waarde('Referentie'), s.waarde('Interne notitie')], ['REF-7', 'Eerst bellen'])
  // De wizard: de factuur zelf, haar klant, en een maand van een reeks.
  for (const [wat, props] of [['/i1', { invoiceId: 'i1' }], ['/klant?', { invoiceId: 'i1' }], ['/item?', { recurringMaand: { recurring_id: 'a', maand: '2027-01', momentId: 'rec:a:2027-01' } }]] as const) {
    stuk = wat
    const w = await wizard(props)
    assert.match(w.tekst(), /Dit item kon niet geladen worden\. De databank reageert even niet\./, wat)
    assert.ok(!w.tekst().includes('Totaal'), wat)
    await assert.rejects(() => w.klik('Volgende'), /staat uit/, wat)
    stuk = null
    await w.klik('Opnieuw proberen')
    assert.match(w.tekst(), /Voorbeeld BV.*Totaal €\s979 excl\./, wat)
    await w.klik('Volgende')
  }
})

test('tijdens het opslaan en het opnieuw laden staat het formulier op slot, daarna niet meer', async () => {
  const s = await editor()
  await s.typ('Referentie', 'REF-8')
  assert.equal(opSlot, false)
  let klaar: (v?: unknown) => void = niets
  poort = new Promise((r) => { klaar = r })
  await s.klik('Opslaan')
  assert.equal(opSlot, true)
  klaar(); await s.rust()
  assert.deepEqual([opSlot, s.waarde('Referentie'), meldingen.at(-1)], [false, 'REF-8', 'Factuur opgeslagen.'])
})

test('wie snel van klant wisselt in de wizard, krijgt nooit de vorige klant op de factuur', async () => {
  const gewoon = server.antwoord
  let laatLos: (v?: unknown) => void = niets
  const traag = new Promise((r) => { laatLos = r })
  server.antwoord = async (v) => {
    if (v.url.endsWith('/keuzes')) return { ...(await gewoon(v) as object), klanten: [{ id: 'k1', naam: klant.naam, btw: null }, { id: 'k2', naam: 'Tweede BV', btw: null }] }
    if (v.url.includes('/klant?id=k1')) await traag
    return v.url.includes('/klant?id=k2') ? { klant: { ...klant, id: 'k2', naam: 'Tweede BV' } } : gewoon(v)
  }
  try {
    const w = await wizard({ standaardDatum: '2027-01-31' })
    await w.klik(klant.naam)
    await w.klik('Tweede BV')
    laatLos(); await w.rust()
    assert.deepEqual(meldingen, ['Tweede BV geselecteerd.'])
    assert.match(w.tekst(), /Tweede BVGeen btw-nummer|Tweede BVBtw/)
    assert.ok(!w.tekst().includes(klant.naam))
  } finally { server.antwoord = gewoon }
})

test('een interne kost erbij in Kosten en winst: wat je typte en nog niet bewaarde, blijft staan', async () => {
  const s = await editor()
  await s.typ('Interne notitie', 'Vraag de bestelbon')
  deel.samenvatting.onOpen(); await s.rust()
  deel.kosten.onChanged(false); await s.rust()
  assert.equal(s.waarde('Interne notitie'), 'Vraag de bestelbon')
  // Veranderde daar een factuurregel, dan toont het formulier de nieuwe regels.
  bewaard = { ...bewaard, regels: [regel, { ...regel, id: 'r2', volgnr: 2, artikel: 'Drukwerk', prijs_excl: 100 }] }
  deel.kosten.onChanged(true); await s.rust()
  assert.match(s.tekst(), /Totaal: €\s1\.079 excl\./)
})

test('een interne kost die bewaard is terwijl de winst even niet te lezen was: het scherm haalt ze zelf op en vraagt ze niet nog eens', async () => {
  const gewoon = server.antwoord, kosten: any[] = []
  server.antwoord = ({ url, body }) => {
    if (!body) return url.includes('/kosten?') ? { kosten, berekend: { status: kosten.length ? 'volledig' : 'ongecontroleerd', directeKosten: 40, winst: 939, margePct: 0.96 } } : {}
    kosten.push({ id: 'k1', status: 'actief', omschrijving: body.omschrijving, leverancier: null, kostprijs_excl: body.kostprijs_excl })
    return { ok: true, berekend: null, lijnen: [], kosten: [] }
  }
  try {
    const s = await open(React.createElement(InterneKostCheck, { momentId: 'inv:i1', onStatus: niets }))
    await s.typ('Waarvoor', 'Vormgeving'); await s.typ('Bedrag excl. btw', '40'); await s.klik('Toevoegen')
    assert.deepEqual([meldingen, kosten.length], [['Interne kost toegevoegd.'], 1])
    assert.match(s.tekst(), /Interne kost €\s40.*Vormgeving/)
  } finally { server.antwoord = gewoon }
})

test('per mail gestuurd, maar de kopie naar Clearfacts niet: het venster zegt wat er wel en niet vertrok', async () => {
  nep['@/lib/supabase/client'] = { createClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }) }
  Object.assign((globalThis as any).window, { location: { origin: 'https://app.test' } })
  const { FactuurMaken } = require('../app/admin/invoices/factuur-maken') as typeof import('../app/admin/invoices/factuur-maken')
  const gewoon = server.antwoord
  try {
    for (const mislukt of [true, false]) {
      server.antwoord = ({ url, body }) => {
        if (url.includes('/pdf?')) return { fouten: [], waarschuwingen: [], merk: 'nextgenmedia', nummer: '2027-0021', datum: '2026-12-25', gefactureerd: false }
        if (url.includes('/peppol?')) return { gekoppeld: false, verzending: null, clearfacts: { adres: true, kopie: null }, mails: [] }
        if (url.includes('/mail?')) return { aan: ['jan', 'voorbeeld.test'].join('@'), onderwerp: 'Factuur', tekst: 'Beste', knop: 'Bekijk factuur' }
        return body ? { ok: true, id: 'm1', clearfacts_mislukt: mislukt } : {}
      }
      const gemaild: string[] = []
      meldingen.length = 0
      const s = await open(React.createElement(FactuurMaken, { itemId: 'inv:i1', nummer: '2027-0021', onGemaild: (nr: string) => { gemaild.push(nr) } }))
      await s.klik('Factuur maken')
      await new Promise((r) => { setTimeout(r, 400) }); await s.rust()
      await s.klik('Per mail sturen'); await s.klik('Mail versturen')
      assert.deepEqual(gemaild, ['2027-0021'])
      assert.deepEqual(meldingen, mislukt ? ['fout: De mail is verstuurd, maar de kopie naar Clearfacts niet. Gebruik Naar Clearfacts sturen zodra de factuur gefactureerd is.'] : [])
    }
  } finally { server.antwoord = gewoon }
})

test('elk venster zegt welke regels het laadde en al verstuurde, ook bij een tweede poging', async () => {
  const s = await editor()
  await s.typ('Referentie', 'REF-8'); await s.klik('Opslaan')
  assert.deepEqual(patch().geladen_regels.map((r: any) => r.id), ['r1', 'r1'])
  const w = await wizard()
  for (let i = 0; i < 3; i++) await w.klik('Volgende')
  poort = Promise.reject(new TypeError('Failed to fetch')); poort.catch(niets)
  await w.klik('Opslaan')
  assert.equal(patch().geladen_regels.length, 2)
  poort = null
  await w.klik('Opslaan')
  assert.equal(patch().geladen_regels.length, 3)
  const k = await venster()
  await k.typ('Afstand in km, één richting', '25'); await k.klik('Op de factuur zetten')
  assert.deepEqual([patch().geladen_regels.map((r: any) => r.artikel), patch().regels.length], [['Beheer', 'Beheer', 'Kilometervergoeding'], 2])
})

test('kilometers: een antwoord voor het vorige adres telt niet, en een afstand die je zelf typte blijft staan', async () => {
  const a = await venster()
  await a.typ('Naar: adres', 'Meir 1, 2000 Antwerpen')
  const knoppen = a.knoppen()
  routes['Stationsstraat 1, 3600 Genk'](18); await a.rust()
  assert.equal(a.waarde('Afstand in km, één richting'), '')
  assert.ok(knoppen.includes('Afstand berekenen'), 'het nieuwe adres kan meteen berekend worden')
  await a.klik('Afstand berekenen')
  routes['Meir 1, 2000 Antwerpen'](80); await a.rust()
  assert.equal(a.waarde('Afstand in km, één richting'), '80')
  const b = await venster()
  await b.typ('Afstand in km, één richting', '25')
  routes['Stationsstraat 1, 3600 Genk'](18); await b.rust()
  assert.equal(b.waarde('Afstand in km, één richting'), '25')
  assert.match(b.tekst(), /aangepast \(route: 18 km\)/)
  await b.klik('Opnieuw berekenen')
  routes['Stationsstraat 1, 3600 Genk'](18); await b.rust()
  assert.equal(b.waarde('Afstand in km, één richting'), '18')
})

test('een factuurnummer dat je zelf typte, blijft staan als het item opnieuw geladen wordt', async () => {
  const detail = () => open(React.createElement(ItemDetail, { moment: moment('inv:i1'), onSluit: niets, onGewijzigd: niets, onBewerk: niets, onEigenArtikelen: niets, onGeavanceerd: niets, onVerwijder: niets }))
  const s = await detail()
  await s.typ('bv. 2026-124', '2027-0035')
  deel.km.onKm(); await s.rust()
  assert.deepEqual([s.waarde('bv. 2026-124'), deel.maken.nummer], ['2027-0035', '2027-0035'])
  // Na het bewaren telt wat er echt op staat (hier zette een collega er net een ander nummer op).
  deel.km.onChange(true); deel.kost.onStatus(true); await s.rust()
  nummer = '2027-0040'
  await s.klik('Markeren als gefactureerd')
  assert.equal(vragen.filter((v) => v.body?.actie === 'verstuurd').at(-1)?.body.extern_nummer, '2027-0035')
  assert.equal(s.waarde('bv. 2026-124'), '2027-0040')
  // Het voorgestelde nummer blijft er ook staan.
  nummer = null
  const v = await detail()
  assert.equal(v.waarde('bv. 2026-124'), '2027-0021')
  deel.km.onKm(); await v.rust()
  assert.equal(v.waarde('bv. 2026-124'), '2027-0021')
  // In de facturatieronde wordt een maand van een reeks met kilometers een eigen item: het nummer gaat mee.
  const r = await open(React.createElement(Facturatieronde, { items: [moment('rec:a:2027-01')], onSluit: niets, onGewijzigd: niets }))
  await r.typ('bv. 2026-124', '2027-0035')
  deel.km.onKm('inv:i2'); await r.rust()
  assert.deepEqual([r.waarde('bv. 2026-124'), deel.maken.nummer], ['2027-0035', '2027-0035'])
})

test('een factuur van 31 december over januari blijft over januari gaan, wat je er ook aan verandert', async () => {
  const bewaarde = async (props: object, datum?: string) => {
    vragen.length = 0
    const s = await wizard(props)
    await s.klik('Volgende')
    if (datum) { s.velden().find((v) => v.type === 'input' && v.props.type === 'date')!.props.onChange({ target: { value: datum } }); await s.rust() }
    await s.klik('Volgende')
    if (!('invoiceId' in props)) await s.klik('Geen interne kost')
    await s.klik('Volgende')
    await s.klik('Opslaan')
    // Van een bestaande factuur gaat enkel mee wat veranderde: hier telt wat er daarna bewaard staat.
    return 'invoiceId' in props ? bewaard.factuur : vragen.filter((v) => v.body && !v.url.endsWith('/kosten')).at(-1)!.body
  }
  bewaard = { ...bewaard, factuur: { ...factuur, invoice_date: '2026-12-31', periode: '2027-01' } }
  assert.deepEqual([(await bewaarde({ invoiceId: 'i1' })).periode, bewaard.factuur.invoice_date], ['2027-01', '2026-12-31'])
  // Gaat ze over de maand waarin ze staat, dan volgt ze haar datum zoals altijd.
  bewaard = { ...bewaard, factuur: { ...factuur, invoice_date: '2026-12-31', periode: '2026-12' } }
  assert.equal((await bewaarde({ invoiceId: 'i1' })).periode, '2026-12')
  assert.equal((await bewaarde({ invoiceId: 'i1' }, '2027-02-05')).periode, '2027-02')
  // De factuur van een maand van een reeks blijft over die maand gaan, ook als ze naar een andere maand verschuift: anders
  // stond februari twee keer op de facturen van de klant en januari nooit.
  for (const [van, naar] of [['2027-01-31', '2027-02-05'], ['2027-01-05', '2026-12-31']]) {
    bewaard = { ...bewaard, factuur: { ...factuur, invoice_date: van, periode: '2027-01', source: 'recurring' } }
    const b = await bewaarde({ invoiceId: 'i1' }, naar)
    assert.deepEqual([b.invoice_date, b.periode], [naar, '2027-01'])
  }
  // Een maand van een reeks die een eigen factuur wordt: de maand van de reeks, met de referentie van de klant.
  const maand = await bewaarde({ recurringMaand: { recurring_id: 'a', maand: '2027-02', momentId: 'rec:a:2027-02' } })
  assert.deepEqual([maand.action, maand.invoice_date, maand.periode, maand.klant_referentie], ['aanmaken', '2027-01-31', '2027-02', 'PO-77'])
})

test('een factuur die de klant al kreeg: beide vensters zeggen het, en enkel dan mag de inhoud nog veranderen', async () => {
  for (const [vertrokken, status, tekst] of [['2027-0020', 'te_versturen', /al verstuurd als 2027-0020/], [null, 'verstuurd', /al verstuurd/], [null, 'te_versturen', null]] as const) {
    bewaard = { factuur: { ...factuur, verzendstatus: status }, regels: [regel], wijzigingen: [], vertrokken }
    for (const doe of ['editor', 'wizard'] as const) {
      const s = doe === 'editor' ? await editor() : await wizard()
      if (tekst) assert.match(s.tekst(), tekst, `${doe} ${status}`); else assert.doesNotMatch(s.tekst(), /al verstuurd/, doe)
      if (doe === 'editor') { await s.typ('bv. 2026-09 of Q4 2026', '2027-02'); await s.klik('Opslaan') }
      else { for (let i = 0; i < 3; i++) await s.klik('Volgende'); await s.klik('Opslaan') }
      assert.equal(patch().al_vertrokken, !!tekst, `${doe} ${status}`)
      vragen.length = 0
    }
  }
})

test('verstuurd vlak na middernacht: het venster toont en bewaart de Belgische dag', async () => {
  bewaard = { factuur: { ...factuur, verzendstatus: 'verstuurd', sent_at: '2026-12-31T23:30:00+00:00' }, regels: [regel], wijzigingen: [], vertrokken: null }
  const s = await editor()
  assert.match(s.tekst(), /verstuurd op 01\/01\/2027/)
  await s.typ('bv. 2026-09 of Q4 2026', '2027-02'); await s.klik('Opslaan')
  // De verzenddatum veranderde niet: ze gaat niet mee en blijft dus staan.
  assert.deepEqual([patch().periode, 'sent_at' in patch()], ['2027-02', false])
})

test('Nederlands bedrijf: 0% in de editor en de wizard, en markeren als verstuurd zet de btw nooit terug', async () => {
  const gewoon = server.antwoord, nl = { ...klant, btw: 'NL857398957B01', land: 'Nederland' }
  server.antwoord = async (v) => {
    if (v.url.endsWith('/keuzes')) return { ...(await gewoon(v) as object), klanten: [nl, { ...klant, id: 'k2', naam: 'Tweede BV' }] }
    return v.url.includes('/klant?') ? { klant: nl } : gewoon(v)
  }
  const totaal = (s: { tekst: () => string }) => /Totaal: €\s([\d.,]+) excl\. · €\s([\d.,]+) incl/.exec(s.tekst())?.slice(1)
  try {
    const s = await editor()
    assert.deepEqual(totaal(s), ['979', '979'])
    await s.klik('Opslaan')
    assert.deepEqual([patch().vat_pct, patch().regels.map((r: any) => r.btw_pct)], ['0', [0]])
    // De factuur wordt verstuurd terwijl het venster openstaat: ze blijft op 0%, en er valt niets op te slaan.
    for (const status of ['verstuurd', 'gecrediteerd', 'geannuleerd']) {
      bewaard = { ...bewaard, factuur: { ...factuur, vat_pct: 0, status: 'te_versturen' }, regels: [{ ...regel, btw_pct: 0 }] }
      const e = await editor()
      await e.typ('Referentie', 'REF-9')
      bewaard.factuur = { ...bewaard.factuur, status, verzendstatus: status }
      await e.klik('Opslaan')
      assert.deepEqual(totaal(e), ['979', '979'], status)
      await assert.rejects(() => e.klik('Opslaan'), /staat uit/, status)
    }
    // Wat de klant met btw kreeg, blijft met btw, ook na openen.
    for (const status of ['verstuurd', 'gecrediteerd', 'geannuleerd']) {
      bewaard = { factuur: { ...factuur, status, verzendstatus: status }, regels: [regel], wijzigingen: [] }
      assert.deepEqual(totaal(await editor()), ['979', '1.184,59'], status)
      assert.match((await wizard()).tekst(), /1\.184,59/, status)
    }
    // Kies je een andere klant, dan komt het gewone tarief terug.
    bewaard = { factuur: { ...factuur, vat_pct: 0, status: 'te_versturen' }, regels: [{ ...regel, btw_pct: 0 }], wijzigingen: [] }
    const w = await editor()
    w.velden().find((v) => v.type === 'select' && v.props.value === 'k1')!.props.onChange({ target: { value: 'k2' } }); await w.rust()
    assert.deepEqual(totaal(w), ['979', '1.184,59'])
  } finally { server.antwoord = gewoon }
})
