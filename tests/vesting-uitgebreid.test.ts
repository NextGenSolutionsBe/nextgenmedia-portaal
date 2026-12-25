// Vesting, uitgebreide weergave: dezelfde cijfers als het overzicht, ook voor een inbound contract (Marco 50%, 25% of
// 0%), een contract per dienst en een klant die vroeger stopte met een vastgelegd bedrag. Op het scherm, in het venster
// en in de Excel. Het venster zegt er ook bij waar het percentage vandaan komt.
// Uitvoeren: npx tsx --test tests/vesting-uitgebreid.test.ts
import { nep, open } from './hulp-scherm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'
import { nepDatabank } from './hulp-databank'
import { leadInfo, pct } from '../lib/vesting'
import { formatEuro } from '../lib/utils'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
let excel: any = null
/** De rijen van een tabel waar je op kan klikken. */
const rijen = (k: any): any[] => [k?.props?.children].flat(9).flatMap((x: any) => (x?.type === 'tr' && x.props.onClick ? [x] : x?.props ? rijen(x) : []))
Object.assign(nep, {
  // Het potloodje van een rij heeft enkel een icoon, en een rij is geen knop: hier krijgen ze een naam.
  'lucide-react': new Proxy({}, { get: (_t, icoon) => () => (icoon === 'Pencil' ? 'Potlood' : null) }),
  '@/components/ui/kaart-tabel': { KaartTabel: (p: any) => [p.children, ...rijen({ props: p }).map((x) => h('button', { key: x.key, onClick: x.props.onClick }, `Rij ${x.key}`))] },
  'server-only': {},
  '@/lib/supabase/server': { createAdminSupabaseClient: () => null },
  '@/components/admin/export-knop': { ExportKnop: (p: { werkmap: () => unknown }) => { excel = p.werkmap; return null } },
})
const { laadVestingData } = require('../lib/vesting-data-server') as typeof import('../lib/vesting-data-server')
const { VestingClient } = require('../app/admin/vesting/vesting-client') as typeof import('../app/admin/vesting/vesting-client')

const contract = (nr: number, waarde: number, extra: object) => ({
  id: `c${nr}`, nr: `C-00${nr}`, klant: `Klant ${nr}`, dienst: 'Social media', ondertekend_op: `2026-11-1${nr}`, handmatige_totaalwaarde: waarde, facturatiemodel: 'eenmalig', status: 'actief',
  uitgesloten_kosten: 0, betalingen_op_schema: true, appointment_door_marco: true, closed_door_marco: true, toerekening_pct: null, geschrapt_op: null, contract_id: null, client_id: null, ...extra,
})
const laad = () => laadVestingData(nepDatabank({
  vesting_contracten: [
    contract(1, 60000, { lead_soort: 'inbound_ngm' }),
    contract(2, 40000, { lead_soort: 'inbound_ngs_marco' }),
    contract(3, 20000, { lead_soort: 'inbound_ngs_bram' }),
    contract(4, 30000, { status: 'stopgezet', meetellend_vast: 12000, meetellend_uitleg: 'Betaald tot de stop' }),
    contract(5, 10000, { lead_soort: 'outbound', closed_door_marco: false }),
    contract(6, 8000, { verdeling: [{ dienst: 'Social media', bedrag: 6000, afspraak: true, closing: false, pct: null }, { dienst: 'Advertising', bedrag: 2000, afspraak: true, closing: true, pct: null }] }),
  ],
}) as any)

test('de uitgebreide weergave en haar Excel tonen de cijfers van het overzicht', async () => {
  const data = await laad(), { v, ruw: r } = data
  // Wat het overzicht toont: 0 + 20.000 + 5.000 + 12.000 + 5.000 + 5.000.
  assert.deepEqual(v.contracten.map((c) => c.meetellend), [0, 20000, 5000, 12000, 5000, 5000])
  const s = await open(h(VestingClient, {
    instellingenRij: r.instellingen, contractRijen: r.contracten, wamRijen: r.wam, kostRijen: r.kosten, oudeRegistraties: r.oud, termijnRijen: r.wamTermijnen,
    contractTermijnRijen: r.contractTermijnen, facturen: r.facturen, nietMeetellen: r.nietMeetellen, wamGekoppeld: r.wamGekoppeld, moduleContracten: r.moduleContracten, klanten: r.klanten,
  }))
  for (const [naam, waarde] of [['Meetellende contractwaarde', formatEuro(v.meetellendeWaarde)], ['Marco voorlopig', pct(v.marcoVoorlopig)], ['Marco definitief', pct(v.marcoDefinitief)],
    ['Uitgevallen waarde', formatEuro(v.uitgevallenWaarde)], ['Waar Marco recht op heeft', formatEuro(v.contractTotalen.marcoRecht)], ['Tot de volgende %', formatEuro(v.volgendeProcent!.nodig)]] as const) {
    assert.ok(s.tekst().includes(`${naam}${waarde}`), `${naam}: verwacht ${waarde}`)
  }
  const kpis = excel().bladen[0].blokken[0].items.slice(0, 3).map((i: any) => i.waarde.v ?? i.waarde)
  assert.deepEqual(kpis, [v.meetellendeWaarde, v.marcoVoorlopig, v.marcoDefinitief])
  assert.deepEqual(excel().bladen[1].blokken[0].rijen.map((rij: any[]) => [rij[0], rij[11].v, rij[12].v]), v.contracten.map((c) => [c.nr, c.factor, c.meetellend]))

  // Het venster van een contract rekent met hetzelfde deel, ook als Marco de afspraak en de closing deed.
  await s.klik('Contracten (6)')
  assert.ok(s.tekst().includes('vastgelegd bedrag, klant vroeger gestopt'))
  assert.ok(!s.tekst().includes('betaald bedrag ontbreekt'))
  for (const [id, deel, bedrag] of [['c1', '0%', 0], ['c2', '50%', 20000], ['c3', '25%', 5000], ['c4', '100%', 12000], ['c5', '50%', 5000], ['c6', '63%', 5000]] as const) {
    const een = await open(h(VestingClient, { instellingenRij: r.instellingen, contractRijen: r.contracten.filter((x) => x.id === id), wamRijen: [], kostRijen: [], oudeRegistraties: [] }))
    await een.klik('Contracten (1)')
    await een.klik(`Rij ${id}`)
    assert.ok(een.tekst().includes(`automatisch (${deel})`), `${id}: automatisch ${deel}`)
    if (id === 'c4') assert.ok(een.tekst().includes(`In Marco's vesting${formatEuro(bedrag)}vastgelegd bedrag`))
    // Waar het percentage vandaan komt: de soort lead, de opsplitsing per dienst, of de afspraak en de closing.
    const lead = leadInfo(r.contracten.find((x) => x.id === id)!.lead_soort)
    assert.equal(een.tekst().includes('zolang er geen eigen percentage is.'), !!lead, id)
    if (lead) assert.ok(een.tekst().includes(`${lead.label}: ${deel}, zolang er geen eigen percentage is.`), id)
    await een.klik('Potlood')
    assert.ok(een.tekst().includes(`Toerekening: ${deel}`), `${id}: ${deel}`)
    assert.ok(een.tekst().includes(`Meetellend${formatEuro(bedrag)}`), `${id}: ${bedrag}`)
    const uitleg = id === 'c6' ? 'Opgesplitst per dienst: dat gaat voor.' : lead ? `Leeg = ${lead.kort}: ${deel}.` : 'Leeg = 50% afspraak + 50% closen.'
    assert.ok(een.tekst().includes(`Eigen percentage (%)${uitleg}Toerekening: ${deel}`), `${id}: ${uitleg}`)
    // Een eigen percentage gaat voor op de soort lead, maar niet op de opsplitsing per dienst.
    await een.typ('Eigen percentage (%)', '100')
    assert.ok(een.tekst().includes(id === 'c6' ? 'Toerekening: 63%Status' : 'Toerekening: 100% (eigen percentage)Status'), `${id}: met een eigen percentage`)
  }
})
