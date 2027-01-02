/**
 * Vesting: een venster dat al open stond terwijl een collega een kost bij een contract, een inkomst of een algemene kost
 * aanpaste. Het venster stuurt alle velden mee, dus het bewaart enkel als het toonde wat er nu staat.
 * Draaien: npx tsx --test tests/vesting-oud-venster.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { meldingen, nep, open, server } from './hulp-scherm'
import { nepDatabank } from './hulp-nepdatabank'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

let db: ReturnType<typeof nepDatabank>
const h = React.createElement, leeg = () => null, niets = () => {}
Object.assign(nep, {
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db, requireAdmin: async () => ({ id: 'u-marco', email: null }) },
  '@/lib/supabase/client': { createClient: () => ({ storage: { from: () => ({ uploadToSignedUrl: async () => ({ error: null }) }) } }) },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({}) },
  '@/lib/agenda/akkoord-taken-server': { metAkkoordTaken: (_soorten: unknown, f: unknown) => f },
  '@/lib/vesting-bewijs-server': { BewijsFout: class extends Error {}, verwerkBewijs: async (_admin: unknown, b: unknown) => b, bewijsKolommen: (b: any) => ({ bewijs_pad: b.pad, bewijs_naam: b.naam, bewijs_sha256: 'abc' }) },
  '@/components/admin/persoon-foto': { PersoonFoto: leeg }, '@/components/admin/handtekening-vak': { HandtekeningVak: leeg },
})
Object.assign(globalThis, { window: { addEventListener() {}, removeEventListener() {} } })
const kosten = require('../app/api/admin/vesting/kosten/route') as typeof import('../app/api/admin/vesting/kosten/route')
const registraties = require('../app/api/admin/vesting/registraties/route') as typeof import('../app/api/admin/vesting/registraties/route')
const { laadVestingData, naarWeergave } = require('../lib/vesting-data-server') as typeof import('../lib/vesting-data-server')
const { Kosten } = require('../app/admin/vesting/overzicht/contract-venster') as typeof import('../app/admin/vesting/overzicht/contract-venster')
const { RegistratieVenster } = require('../app/admin/vesting/overzicht/registratie-venster') as typeof import('../app/admin/vesting/overzicht/registratie-venster')

const C = '11111111-1111-4111-8111-111111111111', KOST = '22222222-2222-4222-8222-222222222222', INKOMST = '33333333-3333-4333-8333-333333333333'
const TOEN = '2026-12-20T09:00:00.123456+00:00', AANGEPAST = 'Dit werd intussen aangepast. Herlaad de pagina.'
const laad = async () => naarWeergave(await laadVestingData(db as never), 'u-marco')
type Data = Awaited<ReturnType<typeof laad>>
beforeEach(() => {
  meldingen.length = 0
  db = nepDatabank({
    vesting_instellingen: [{ id: 1 }],
    vesting_contracten: [{ id: C, nr: 'C-001', klant: 'Klant A', contract_id: null, ondertekend_op: '2026-12-20', handmatige_totaalwaarde: 5000, facturatiemodel: 'eenmalig', appointment_door_marco: true, closed_door_marco: true, status: 'actief', geschrapt_op: null, uitgesloten_kosten: 100 }],
    // Een kost die nog nooit aangepast werd, heeft geen tijdstip.
    vesting_kosten: [{ id: KOST, vesting_contract_id: C, soort: 'hosting', omschrijving: 'Hosting', bedrag: 100, verantwoording: null, created_at: TOEN, updated_at: null }],
    vesting_registraties: [{ id: INKOMST, soort: 'inkomst', datum: '2026-12-01', omschrijving: 'WAM december', bedrag: 1000, verantwoording: 'Marco factureert via de BV', referentie: null, geschrapt_op: null, created_at: TOEN, updated_at: TOEN }],
  })
})
/** Een vraag aan de echte route. */
const vraag = async (route: { PATCH: any }, body: object): Promise<{ status: number; body: any }> => {
  const r = await route.PATCH(new Request('http://x.test', { method: 'PATCH', body: JSON.stringify(body) }))
  return { status: r.status, body: await r.json() }
}
server.antwoord = async ({ url, body }) => {
  if (url === '/api/admin/vesting/bewijs') return { pad: `bewijs/${C}/factuur.pdf`, token: 't', bucket: 'vesting', contentType: 'application/pdf' }
  if (!body) return {}
  const r = await vraag(url.endsWith('/kosten') ? kosten : registraties, body)
  return r.status === 200 ? r.body : new Error(r.body.error)
}
/** Wat er van de contractwaarde afgaat (de som van de kosten staat ook op het contract). */
const som = () => db.tabellen.vesting_contracten[0].uitgesloten_kosten

const SOORTEN = [
  { naam: 'een kost bij een contract', route: kosten, tabel: 'vesting_kosten', scherm: (d: Data) => h(Kosten, { c: d.contracten[0], onVernieuw: niets }), knop: 'Kost aanpassen',
    veld: 'Waarom gaat dit eraf?', kolom: 'verantwoording', oud: { id: KOST, soort: 'hosting', omschrijving: 'Hosting', bedrag: 100, verantwoording: 'Oud tabblad' } },
  { naam: 'een inkomst', route: registraties, tabel: 'vesting_registraties', scherm: (d: Data) => h(RegistratieVenster, { r: d.registraties[0], vennoten: d.vennoten, ik: 'marco', laatste: null, onLaatste: niets, onClose: niets, onVernieuw: niets }), knop: 'Aanpassen',
    veld: 'Referentie', kolom: 'referentie', oud: { id: INKOMST, omschrijving: 'WAM december', bedrag: 1000, datum: '2026-12-01', verantwoording: 'Marco factureert via de BV', referentie: 'Oud tabblad' } },
]
for (const s of SOORTEN) {
  const rij = () => db.tabellen[s.tabel][0], isKost = s.route === kosten
  /** Het venster met het formulier open. */
  const formulier = async (scherm: React.ReactElement) => { const x = await open(scherm); await x.klik(s.knop); return x }
  /** Een collega verbetert het bedrag, in een venster dat net open ging. */
  const verbeter = async (bedrag: string) => {
    const x = await formulier(s.scherm(await laad()))
    await x.typ('Bedrag (excl. btw)', bedrag); await x.klik('Bewaren')
    assert.deepEqual([rij().bedrag, isKost ? som() : null], [Number(bedrag), isKost ? Number(bedrag) : null])
  }

  test(`${s.naam}: het bedrag van een collega blijft staan, en wat je typte ook`, async () => {
    const oud = await formulier(s.scherm(await laad()))
    await verbeter('2500')
    await oud.typ(s.veld, 'Factuur 12')
    await oud.klik('Bewaren')
    assert.deepEqual([rij().bedrag, rij()[s.kolom], isKost ? som() : null], [2500, null, isKost ? 2500 : null])
    assert.ok(oud.tekst().includes(AANGEPAST)); assert.equal(oud.waarde(s.veld), 'Factuur 12')
    // Een tabblad van voor deze versie zegt niet wat het toonde: zelfde melding.
    assert.deepEqual([await vraag(s.route, s.oud), rij().bedrag], [{ status: 409, body: { error: AANGEPAST } }, 2500])

    // Na herladen gaat het zoals altijd, ook twee keer na elkaar.
    for (const tekst of ['Factuur 12', 'Factuur 13']) {
      const nieuw = await formulier(s.scherm(await laad()))
      await nieuw.typ(s.veld, tekst)
      await nieuw.klik('Bewaren')
      assert.deepEqual([rij().bedrag, rij()[s.kolom], isKost ? som() : null], [2500, tekst, isKost ? 2500 : null])
    }
  })

  test(`${s.naam}: ververst de pagina terwijl het formulier open staat, dan telt nog altijd wat het formulier toont`, async () => {
    let ververs: (d: Data) => void = niets
    const begin = await laad()
    const Pagina = () => { const [d, zet] = React.useState(begin); ververs = zet; return s.scherm(d) }
    const oud = await formulier(h(Pagina))
    await verbeter('2500')
    ververs(await laad()); await oud.rust()
    await oud.klik('Bewaren')
    assert.equal(rij().bedrag, 2500); assert.ok(oud.tekst().includes(AANGEPAST))
  })

  test(`${s.naam}: bewaart een collega op hetzelfde moment, dan wint niemand stil van de ander`, async () => {
    const x = await formulier(s.scherm(await laad()))
    await x.typ(s.veld, 'Factuur 12')
    db.voor = (tabel, soort) => { if (tabel === s.tabel && soort === 'update') { db.voor = null; Object.assign(rij(), { bedrag: 2500, updated_at: db.tijd() }) } }
    await x.klik('Bewaren')
    assert.deepEqual([rij().bedrag, rij()[s.kolom], som()], [2500, null, 100]); assert.ok(x.tekst().includes(AANGEPAST))
  })

  test(`${s.naam}: een factuur toevoegen kan ook vanuit een ouder venster, zolang er nog geen bij staat`, async () => {
    const oud = await open(s.scherm(await laad()))
    const voegToe = async (naam: string) => { await oud.velden().find((v) => v.props.type === 'file')!.props.onChange({ target: { files: [new File(['x'], naam)] } }); return meldingen.at(-1) }
    await verbeter('2500')
    assert.equal(await voegToe('factuur.pdf'), 'Factuur toegevoegd. Iedereen tekent nog even opnieuw.')
    assert.deepEqual([rij().bedrag, rij().bewijs_naam, isKost ? som() : null], [2500, 'factuur.pdf', isKost ? 2500 : null])
    // Dit venster toont ze nog niet: wat er intussen bij staat, wordt niet vervangen.
    assert.equal(await voegToe('andere.pdf'), `fout: ${AANGEPAST}`)
    assert.deepEqual([rij().bedrag, rij().bewijs_naam], [2500, 'factuur.pdf'])
    // Vervangen gaat zoals altijd, met Aanpassen.
    assert.equal((await vraag(s.route, { ...s.oud, bedrag: 2500, bewijs: { pad: `bewijs/${C}/nieuw.pdf`, naam: 'nieuw.pdf' }, updated_at: rij().updated_at })).status, 200)
    assert.deepEqual([rij().bedrag, rij().bewijs_naam], [2500, 'nieuw.pdf'])
  })
}

test('een kost die nog nooit aangepast werd, kan ook vanuit een tabblad van voor deze versie; schrappen en terugzetten altijd', async () => {
  assert.equal((await vraag(kosten, SOORTEN[0].oud)).status, 200)
  assert.equal(db.tabellen.vesting_kosten[0].verantwoording, 'Oud tabblad')
  const r = db.tabellen.vesting_registraties[0]
  for (const [actie, geschrapt] of [['schrappen', true], ['herstellen', false]]) {
    assert.equal((await vraag(registraties, { id: INKOMST, actie })).status, 200)
    assert.deepEqual([!!r.geschrapt_op, r.bedrag], [geschrapt, 1000])
  }
})

test('wanneer iets aangepast werd, hoort niet bij wat jullie tekenen', async () => {
  const teksten = async () => { const d = await laad(); return [d.contracten[0].akkoord.tekst, d.registraties[0].akkoord.tekst] }
  const voor = await teksten()
  for (const tabel of ['vesting_kosten', 'vesting_registraties']) db.tabellen[tabel][0].updated_at = db.tijd()
  assert.deepEqual(await teksten(), voor)
})
