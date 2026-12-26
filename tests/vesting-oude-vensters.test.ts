// Vesting: een venster dat al even openstaat, bewaart enkel wat je er zelf in veranderde. Stuurde het alle velden mee, dan
// zette Bewaren terug wat een collega intussen aanpaste, en moest iedereen opnieuw tekenen voor de oude cijfers.
// Uitvoeren: npx tsx --test tests/vesting-oude-vensters.test.ts
import { nep, open, vragen } from './hulp-scherm'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h, useState } from 'react'
import { nepDatabank } from './hulp-databank'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const rijen = (k: any): any[] => [k?.props?.children].flat(9).flatMap((x: any) => (x?.type === 'tr' && x.props.onClick ? [x] : x?.props ? rijen(x) : []))
Object.assign(nep, {
  'lucide-react': new Proxy({}, { get: (_t, icoon) => () => (icoon === 'Pencil' ? 'Potlood' : null) }),
  '@/components/ui/kaart-tabel': { KaartTabel: (p: any) => [p.children, ...rijen({ props: p }).map((x) => h('button', { key: x.key, onClick: x.props.onClick }, `Rij ${x.key}`))] },
  '@/components/admin/export-knop': { ExportKnop: () => null }, '@/components/admin/persoon-foto': { PersoonFoto: () => null }, '@/components/admin/handtekening-vak': { HandtekeningVak: () => null },
  'server-only': {}, '@/lib/supabase/server': { createAdminSupabaseClient: () => null },
})
Object.assign(globalThis, { window: { addEventListener() {}, removeEventListener() {} } })
const { laadVestingData, naarWeergave } = require('../lib/vesting-data-server') as typeof import('../lib/vesting-data-server')
const { VestingClient } = require('../app/admin/vesting/vesting-client') as typeof import('../app/admin/vesting/vesting-client')
const { WamKlanten } = require('../app/admin/vesting/overzicht/wam-klanten') as typeof import('../app/admin/vesting/overzicht/wam-klanten')

let t: Record<string, any[]> = {}
const laad = () => laadVestingData(nepDatabank(t) as any)
beforeEach(() => {
  vragen.length = 0
  t = {
    vesting_instellingen: [{ id: 1, regulier_tarief: 5000 }],
    vesting_contracten: [{ id: 'c1', nr: 'C-001', klant: 'Klant A', dienst: 'Social media', ondertekend_op: '2026-11-10', handmatige_totaalwaarde: 5000, facturatiemodel: 'eenmalig', status: 'actief', uitgesloten_kosten: 0, betalingen_op_schema: true, appointment_door_marco: true, closed_door_marco: true, toerekening_pct: null, betaald_bij_stop: null, geschrapt_op: null, contract_id: null, client_id: null }],
    vesting_contract_termijnen: [{ id: 'ct', contract_id: 'c1', volgnr: 1, periode: '2026-12', factuurdatum: '2026-12-31', bedrag_excl: 2500, btw_pct: 21, status: 'gefactureerd', betaald_op: null, invoice_id: null, in_contract: true, notitie: null }],
    vesting_wam: [{ id: 'w1', nr: 'CW-1', klant: 'Bakkerij', omschrijving: 'Website', contractwaarde: 900, netto_ontvangen: 0, status: 'actief', betalingen_op_schema: true, notitie: null, client_id: null, contract_id: null, start_datum: null, contract_maanden: null, bedrag_per_factuur: null, frequentie: null, btw_pct: 21, geschrapt_op: null }],
    vesting_wam_termijnen: [{ id: 'wt', wam_id: 'w1', volgnr: 1, periode: '2026-12', factuurdatum: '2026-12-15', bedrag_excl: 300, btw_pct: 21, status: 'betaald', betaald_op: '2026-12-16', invoice_id: null, notitie: null }],
    vesting_wam_kosten: [{ id: 'k1', datum: '2026-12-01', omschrijving: 'Afsluitkosten', bedrag: 100 }],
  }
})
const uitgebreid = async () => {
  const { ruw: r } = await laad()
  return open(h(VestingClient, {
    instellingenRij: r.instellingen, contractRijen: r.contracten, wamRijen: r.wam, kostRijen: r.kosten, oudeRegistraties: r.oud, termijnRijen: r.wamTermijnen,
    contractTermijnRijen: r.contractTermijnen, facturen: r.facturen, nietMeetellen: r.nietMeetellen, wamGekoppeld: r.wamGekoppeld, moduleContracten: r.moduleContracten, klanten: r.klanten,
  }))
}
/** Wat er na Bewaren naar de server ging. */
const gestuurd = () => vragen.filter((v) => v.url === '/api/admin/vesting').at(-1)?.body

test('de uitgebreide weergave: elk venster stuurt enkel wat je aanpaste', async () => {
  const s = await uitgebreid()
  await s.klik('Contracten (1)'); await s.klik('Rij c1')
  await s.klik('PotloodAlle gegevens wijzigen')
  await s.typ('Eigen percentage (%)', '75'); await s.klik('Opslaan')
  assert.deepEqual(gestuurd(), { resource: 'contract', id: 'c1', toerekening_pct: '75' })

  const f = await uitgebreid()
  await f.klik('Contracten (1)'); await f.klik('Rij c1')
  // Het tweede potloodje is dat van de factuur in het opengeklapte contract.
  await f.velden().filter((x) => x.type === 'button' && x.tekst === 'Potlood')[1].props.onClick({ stopPropagation() {} }); await f.rust()
  await f.typ('Factuurdatum *', '2026-12-30'); await f.klik('Opslaan')
  assert.deepEqual(gestuurd(), { resource: 'contracttermijn', id: 'ct', factuurdatum: '2026-12-30' })
})

test('de instellingen: enkel wat je aanpaste, en terugzetten gaat daarna gewoon mee', async () => {
  const s = await uitgebreid()
  await s.klik('Instellingen')
  const veld = 'WAM: € netto per 1%', oud = s.waarde(veld)
  await s.typ(veld, '6000'); await s.klik('Instellingen opslaan')
  assert.deepEqual(gestuurd(), { resource: 'instellingen', wam_bedrag_per_pct: '6000' })
  await s.typ(veld, oud); await s.klik('Instellingen opslaan')
  assert.deepEqual(gestuurd(), { resource: 'instellingen', wam_bedrag_per_pct: oud })
})

test('de WAM-klanten: het venster toont wat er nu staat en bewaart enkel jouw wijziging', async () => {
  const wam = async () => naarWeergave(await laad(), 'u').wam
  let ververs: (w: any) => void = () => {}
  const eerst = await wam()
  const Pagina = () => { const [w, zet] = useState(eerst); ververs = zet; return h(WamKlanten, { wam: w, vennoten: { bram: 'Bram', marco: 'Marco', chiara: 'Chiara' } as any, onTekenen: () => {}, onVernieuw: () => {} }) }
  const s = await open(h(Pagina))
  await s.klik('Alles openklappen')
  await s.klik('PotloodGegevens aanpassen')
  // Een collega verbetert intussen de contractwaarde.
  Object.assign(t.vesting_wam[0], { contractwaarde: 1200 }); ververs(await wam()); await s.rust()
  await s.typ('Notitie (optioneel)', 'Afgesproken'); await s.klik('Bewaren')
  assert.deepEqual(gestuurd(), { resource: 'wam', id: 'w1', notitie: 'Afgesproken' })

  // Een termijn die een collega intussen aanpaste, staat met haar nieuwe bedrag klaar.
  Object.assign(t.vesting_wam_termijnen[0], { bedrag_excl: 450 }); ververs(await wam()); await s.rust()
  await s.klik('Termijn aanpassen')
  assert.equal(s.waarde('Bedrag (excl. btw)'), '450')
  await s.typ('Factuurdatum', '2026-12-20'); await s.klik('Bewaren')
  assert.equal(gestuurd().bedrag_excl, undefined)
})
