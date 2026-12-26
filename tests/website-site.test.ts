// Websiteaanvragen per bedrijf (30 nov 2026).
//   npx tsx tests/website-site.test.ts
import assert from 'node:assert/strict'
import { siteVan, dienstenVoorSite, domeinVoorSite } from '../lib/sales/website-site'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

test('site lezen zoals de website het stuurt', () => {
  assert.equal(siteVan('solutions'), 'nextgensolutions')
  assert.equal(siteVan('NextGenSolutions.be'), 'nextgensolutions')
  assert.equal(siteVan('media'), 'nextgenmedia')
  assert.equal(siteVan('https://nextgenmedia.be'), 'nextgenmedia')
  assert.equal(siteVan('agency'), 'agency')
  assert.equal(siteVan('NextGen Agency'), 'agency')
  assert.equal(siteVan(''), null)
  assert.equal(siteVan(undefined), null)
  assert.equal(siteVan('iets anders'), null)
})

test('diensten: Solutions altijd de dienst van Solutions, Media nooit', () => {
  assert.deepEqual(dienstenVoorSite('nextgensolutions', ['social_media'], 'ngs'), ['ngs'])
  assert.deepEqual(dienstenVoorSite('nextgenmedia', ['ngs', 'webdesign'], 'ngs'), ['webdesign'])
  assert.deepEqual(dienstenVoorSite('agency', ['ngs', 'webdesign'], 'ngs'), ['ngs', 'webdesign'])
  assert.deepEqual(dienstenVoorSite(null, ['grafisch'], 'ngs'), ['grafisch'])
})

test('verantwoordelijke uit het domein van dat bedrijf, Agency niemand vast', () => {
  assert.equal(domeinVoorSite('nextgensolutions'), 'solutions')
  assert.equal(domeinVoorSite('nextgenmedia'), 'media')
  assert.equal(domeinVoorSite('agency'), null)
  assert.equal(domeinVoorSite(null), null)
})

console.log(`\n${n} tests geslaagd`)
