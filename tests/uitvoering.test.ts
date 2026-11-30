// Projecten: het werk na de Pipeline (30 nov 2026).
//   npx tsx tests/uitvoering.test.ts
import assert from 'node:assert/strict'
import {
  KIEZEN, STANDAARD_FASES, SOORTEN, gaatInUitvoering, kaartenVoorProject, fasesVan, controleerFases, faseVanKaart,
  volgendeFase, isLaatsteFase, beginFase, deadlineLabel, leesDeadline, leesWie, pipelineRegel, soortLabel, soortenVoor, isNgsSoort,
} from '../lib/uitvoering/model'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

test('enkel naar In uitvoering vanuit een fase ervoor, nooit terug uit Afgerond', () => {
  assert.equal(gaatInUitvoering('getekend', 'bezig'), true)
  assert.equal(gaatInUitvoering('interesse', 'bezig'), true)
  assert.equal(gaatInUitvoering('contract_verstuurd', 'wacht'), true)
  assert.equal(gaatInUitvoering(null, 'bezig'), true)
  assert.equal(gaatInUitvoering('bezig', 'wacht'), false)
  assert.equal(gaatInUitvoering('afgerond', 'bezig'), false)
  assert.equal(gaatInUitvoering('getekend', 'afgerond'), false)
  assert.equal(gaatInUitvoering('open', 'voorstel_klaar'), false)
})

test('Solutions: één kaart volgens het contract, anders = geen, onbekend = kiezen', () => {
  assert.deepEqual(kaartenVoorProject({ merk: 'nextgensolutions', diensten: ['ngs'], ngsSoort: 'audit' }), { bedrijf: 'nextgensolutions', soorten: ['audit'] })
  assert.deepEqual(kaartenVoorProject({ merk: null, diensten: ['ngs'], ngsSoort: 'implementatie' }), { bedrijf: 'nextgensolutions', soorten: ['implementatie'] })
  assert.deepEqual(kaartenVoorProject({ merk: 'nextgensolutions', diensten: [], ngsSoort: 'anders' }), { bedrijf: 'nextgensolutions', soorten: [] })
  assert.deepEqual(kaartenVoorProject({ merk: 'nextgensolutions', diensten: [], ngsSoort: null }), { bedrijf: 'nextgensolutions', soorten: [KIEZEN] })
  assert.deepEqual(kaartenVoorProject({ merk: 'nextgensolutions', diensten: [], ngsSoort: 'iets' }), { bedrijf: 'nextgensolutions', soorten: [KIEZEN] })
})

test('Media: één kaart per dienst (oude sleutels tellen mee), zonder dienst Algemeen', () => {
  assert.deepEqual(kaartenVoorProject({ merk: 'nextgenmedia', diensten: ['social_media', 'webdesign'], ngsSoort: null }), { bedrijf: 'nextgenmedia', soorten: ['social_media', 'webdesign'] })
  assert.deepEqual(kaartenVoorProject({ merk: 'nextgenmedia', diensten: ['branding', 'grafisch', 'meta_ads'], ngsSoort: null }), { bedrijf: 'nextgenmedia', soorten: ['grafisch', 'advertising'] })
  assert.deepEqual(kaartenVoorProject({ merk: 'nextgenmedia', diensten: [], ngsSoort: 'audit' }), { bedrijf: 'nextgenmedia', soorten: ['algemeen'] })
  assert.deepEqual(kaartenVoorProject({ merk: null, diensten: ['founders'], ngsSoort: null }), { bedrijf: 'nextgenmedia', soorten: ['algemeen'] })
})

test('fases: beginwaarden, eigen fases gaan voor, onbekende fase telt als de eerste', () => {
  assert.deepEqual(fasesVan({}, 'audit').map((f) => f.label), ['Audit inplannen', 'Audit', 'Rapport maken', 'Rapport opgeleverd'])
  assert.equal(fasesVan({}, 'social_media')[0].label, 'Intakegesprek')
  assert.deepEqual(fasesVan({}, 'webdesign').map((f) => f.label), ['Intakegesprek', 'Eerste versie', 'Feedback', 'Tweede oplevering', 'Online'])
  const eigen = { social_media: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }] }
  assert.deepEqual(fasesVan(eigen, 'social_media').map((f) => f.key), ['a', 'b'])
  assert.equal(fasesVan(eigen, 'onbekend').length, STANDAARD_FASES.algemeen.length)
  assert.equal(faseVanKaart(eigen.social_media, 'weg').key, 'a')
  assert.equal(volgendeFase(eigen.social_media, 'a')?.key, 'b')
  assert.equal(volgendeFase(eigen.social_media, 'b'), null)
  assert.equal(isLaatsteFase(eigen.social_media, 'b'), true)
  assert.equal(beginFase({}, KIEZEN), KIEZEN)
  assert.equal(beginFase({}, 'implementatie'), 'briefing')
  // Elke soort heeft beginwaarden met unieke sleutels.
  for (const s of SOORTEN) {
    const f = fasesVan({}, s.key)
    assert.ok(f.length >= 3, s.key)
    assert.equal(new Set(f.map((x) => x.key)).size, f.length, s.key)
  }
})

test('fases aanpassen: naam wijzigen houdt de sleutel, nieuwe krijgen er een, nooit dubbel of leeg', () => {
  const c = controleerFases([{ key: 'intakegesprek', label: 'Kennismaking' }, { key: '', label: 'Nieuwe fase' }, { key: '', label: 'Nieuwe fase' }, '  ', 'Feedback'])
  assert.ok(c.ok)
  if (c.ok) {
    assert.deepEqual(c.fases.map((f) => f.key), ['intakegesprek', 'nieuwe_fase', 'nieuwe_fase_2', 'feedback'])
    assert.equal(c.fases[0].label, 'Kennismaking')
  }
  assert.equal(controleerFases([]).ok, false)
  assert.equal(controleerFases('x').ok, false)
  assert.equal(controleerFases(Array.from({ length: 13 }, (_, i) => `F${i}`)).ok, false)
})

test('deadline: te laat, vandaag, morgen, later; ongeldige datum geweigerd', () => {
  assert.deepEqual(deadlineLabel('2026-11-28', '2026-11-30'), { tekst: '2 dagen te laat', telaat: true, vandaag: false })
  assert.deepEqual(deadlineLabel('2026-11-29', '2026-11-30'), { tekst: '1 dag te laat', telaat: true, vandaag: false })
  assert.equal(deadlineLabel('2026-11-30', '2026-11-30')?.vandaag, true)
  assert.equal(deadlineLabel('2026-12-01', '2026-11-30')?.tekst, 'Deadline morgen')
  assert.match(deadlineLabel('2026-12-04', '2026-11-30')!.tekst, /^Deadline .*4 dec/)
  assert.equal(deadlineLabel(null, '2026-11-30'), null)
  assert.equal(leesDeadline('2026-12-04'), '2026-12-04')
  assert.equal(leesDeadline(''), null)
  assert.equal(leesDeadline('4/12'), undefined)
})

test('wie: namen zonder dubbels, hoogstens 6', () => {
  assert.deepEqual(leesWie(['Bram', ' Bram ', 'Chiara Walmagh', '', 3]), ['Bram', 'Chiara Walmagh'])
  assert.equal(leesWie(Array.from({ length: 9 }, (_, i) => `P${i}`)).length, 6)
  assert.deepEqual(leesWie('Bram'), [])
})

test('regel op de pipelinekaart en labels', () => {
  assert.equal(pipelineRegel('nextgenmedia', [{ soort: 'social_media', fase: 'intakegesprek' }], {}), 'Staat nu ook op Projecten van NextGenMedia: Sociale media (Intakegesprek).')
  assert.equal(pipelineRegel('nextgensolutions', [{ soort: KIEZEN, fase: KIEZEN }], {}), 'Staat nu ook op Projecten van NextGenSolutions: nog te kiezen: audit of implementatie.')
  assert.equal(pipelineRegel('nextgenmedia', [], {}), '')
  assert.equal(soortLabel(KIEZEN), 'Nog te kiezen')
  assert.deepEqual(soortenVoor('nextgensolutions').map((s) => s.key), ['audit', 'implementatie'])
  assert.ok(soortenVoor('nextgenmedia').every((s) => s.key !== 'ngs' && s.key !== 'founders'))
  assert.ok(isNgsSoort('anders') && !isNgsSoort('kiezen'))
})

console.log(`\n${n} tests geslaagd`)
