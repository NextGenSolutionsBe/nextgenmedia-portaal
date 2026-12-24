/**
 * Financiële planning: winstdoel per boekjaar, de stand als het boekjaar vandaag
 * sluit, verwacht enkel voor deze maand en later, potentiële opdrachten en
 * kostensuggesties (24 dec 2026).
 * Draaien: npx tsx tests/financiele-planning-doel.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boekjaren, leesInstellingen } from '../lib/fiscaal/model'
import { paramsVoor } from '../lib/financieel/planning/belgie'
import { planJaar, leesPlan, doelVanBoekjaar, STANDAARD_PLAN, type MaandBasis } from '../lib/financieel/planning/model'
import { isPotentieel } from '../lib/financieel/planning/detail'
import { KOST_SUGGESTIES, alToegevoegd } from '../lib/financieel/planning/kost-suggesties'

const NGA = leesInstellingen({ bv: { eerste_boekjaar_start: '2026-10-01', eerste_boekjaar_einde: '2027-09-30', boekjaar_einde: '09-30' } })
const maanden = boekjaren(NGA, 2028)[0].maanden
const basis = (gef: number, open: number): MaandBasis[] => maanden.map((maand) => ({
  maand, omzetGefactureerd: gef, omzetTeFactureren: open, btwGefactureerd: gef * 0.21, btwTeFactureren: open * 0.21,
  interneKosten: 0, vasteKosten: 1000, eenmaligeKosten: 0, andereKosten: 0, btwAftrekbaar: 210,
}))
const p = paramsVoor(2027)
const zonderLoon = { ...STANDAARD_PLAN, vennoten: { bram: { ...STANDAARD_PLAN.vennoten.bram, lonen: [] }, marco: { ...STANDAARD_PLAN.vennoten.marco, lonen: [] }, chiara: { ...STANDAARD_PLAN.vennoten.chiara, lonen: [] } } }

test('boekjaar 2027 heeft standaard € 300.000 als doel, € 25.000 per maand', () => {
  const d = doelVanBoekjaar(STANDAARD_PLAN, 2027, 12)
  assert.deepEqual(d, { jaar: 300000, perMaand: 25000, eigen: true })
  // Een boekjaar zonder eigen doel: het doel per maand × het aantal maanden.
  assert.deepEqual(doelVanBoekjaar(STANDAARD_PLAN, 2028, 12), { jaar: 120000, perMaand: 10000, eigen: false })
  // Een doel van 0 = geen eigen doel.
  assert.equal(doelVanBoekjaar({ ...STANDAARD_PLAN, doel_winst_jaar: { '2027': 0 } }, 2027, 12).eigen, false)
})

test('leesPlan: jaardoel uit de instellingen, ongeldig valt weg, zonder bewaarde waarde de beginwaarde', () => {
  assert.equal(leesPlan({}).doel_winst_jaar['2027'], 300000)
  const i = leesPlan({ doel_winst_jaar: { '2027': '250000', '2028': 400000, x: 5, '2029': 'abc' } })
  assert.equal(i.doel_winst_jaar['2027'], 250000)
  assert.equal(i.doel_winst_jaar['2028'], 400000)
  assert.equal(i.doel_winst_jaar['x'], undefined)
  assert.equal(i.doel_winst_jaar['2029'], undefined)
})

test('meter: de winst van de maanden tot nu opgeteld; doel per maand volgt het jaardoel', () => {
  // 24 dec 2026: oktober, november en december tellen (3 maanden).
  const plan = planJaar(2027, basis(30000, 0), zonderLoon, p, { boekjaarNr: 1, vandaag: '2026-12-24', vbijdrageInKosten: false })
  assert.equal(plan.nu.maanden, 3)
  assert.equal(plan.nu.tot, '2026-12')
  assert.equal(plan.doel.totNu, 3 * (30000 - 1000))
  assert.equal(plan.doel.jaar, 300000)
  assert.equal(plan.doel.perMaand, 25000)
  assert.equal(plan.maanden[0].doelGehaald, true)   // 29.000 ≥ 25.000
  assert.equal(plan.nu.winst, plan.doel.totNu)
  // Nog nodig voor de 9 maanden erna.
  assert.equal(Math.round(plan.doel.nodigPerMaandRest!), Math.round((300000 - 87000) / 9))
  // Vennootschapsbelasting op de winst tot nu (eerste boekjaar: 20%).
  assert.equal(Math.round(plan.nu.venb.belasting), Math.round(87000 * 0.2))
})

test('een maand die voorbij is, telt enkel wat gefactureerd is; verwacht enkel deze maand en later', () => {
  const plan = planJaar(2027, basis(10000, 2000), zonderLoon, p, { boekjaarNr: 1, vandaag: '2026-12-24', vbijdrageInKosten: false })
  const okt = plan.maanden.find((m) => m.maand === '2026-10')!
  const dec = plan.maanden.find((m) => m.maand === '2026-12')!
  const jan = plan.maanden.find((m) => m.maand === '2027-01')!
  assert.equal(okt.omzetTeFactureren, 0)
  assert.equal(okt.omzet, 10000)
  assert.equal(okt.btwTeFactureren, 0)
  assert.equal(dec.omzetTeFactureren, 2000)
  assert.equal(dec.omzet, 12000)
  assert.equal(jan.omzet, 12000)
  // Totalen: 2 voorbije maanden zonder verwacht, 10 met.
  assert.equal(plan.omzetTeFactureren, 10 * 2000)
  assert.equal(plan.nu.omzetTeFactureren, 2000)
})

test('potentiële opdrachten: enkel verstuurd of bekeken, niet verlopen, niet enkel wij', () => {
  const v = '2026-12-24'
  assert.equal(isPotentieel({ status: 'sent' }, v), true)
  assert.equal(isPotentieel({ status: 'viewed', expires_at: '2027-01-10' }, v), true)
  assert.equal(isPotentieel({ status: 'viewed', expires_at: '2026-12-01' }, v), false)
  assert.equal(isPotentieel({ status: 'signed' }, v), false)
  assert.equal(isPotentieel({ status: 'draft' }, v), false)
  assert.equal(isPotentieel({ status: 'sent', enkel_ons: true }, v), false)
})

test('kostensuggesties: geldige bedragen, en herkennen wat er al staat', () => {
  for (const s of KOST_SUGGESTIES) {
    assert.ok(s.bedrag === null || s.bedrag > 0, s.key)
    assert.ok(['monthly', 'quarterly', 'annual'].includes(s.freq), s.key)
    assert.ok([0, 6, 12, 21].includes(s.btw), s.key)
  }
  const huur = KOST_SUGGESTIES.find((s) => s.key === 'huur')!
  assert.equal(alToegevoegd(huur, []), false)
  assert.equal(alToegevoegd(huur, [{ name: 'Huur kantoor', category: 'Overig' }]), true)          // zelfde naam
  assert.equal(alToegevoegd(huur, [{ name: 'Huur Corda', category: 'Kantoor & Huur' }]), true)    // woord + categorie
  assert.equal(alToegevoegd(huur, [{ name: 'Huur camera', category: 'Materiaal & Apparatuur' }]), false)
})

test('lijktVennootLoon: bezoldiging van de vennoten herkend, studenten en andere kosten niet', async () => {
  const { lijktVennootLoon } = await import('../lib/financieel/planning/detail')
  const namen = ['Bram', 'Marco', 'Chiara']
  assert.equal(lijktVennootLoon({ name: 'Bezoldigingen', category: 'Lonen' }, namen), true)
  assert.equal(lijktVennootLoon({ name: 'Loon Bram', category: 'Lonen' }, namen), true)
  assert.equal(lijktVennootLoon({ name: 'Zaakvoerdersloon', category: 'Personeel' }, namen), true)
  assert.equal(lijktVennootLoon({ name: 'Studenten lonen', category: 'Lonen' }, namen), false)
  assert.equal(lijktVennootLoon({ name: 'Bezoldigingen', category: 'Software & Tools' }, namen), false)
  assert.equal(lijktVennootLoon({ name: 'Huur kantoor', category: 'Kantoor & Huur' }, namen), false)
  assert.equal(lijktVennootLoon({ name: 'Werknemer Jonathan', category: 'Lonen' }, namen), false)
})
