// Contentkalender (21 dec 2026): knop Ingepland, standaard kleur per type, wie zelf mag inplannen.
import assert from 'node:assert/strict'
import { isIngepland, planningkleur } from '../lib/content/planning-kleur'
import { kalenderRechten, magIngeplandMarkeren, magBewerken, type KalenderRol } from '../lib/content/kalender-rol'
import { leegStijl, standaardBlokKleur } from '../lib/content/kalender-stijl'

let n = 0
const t = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }
console.log('\nContentkalender: Ingepland en kleur per type\n')

t('ingepland = de knop of de status Ingepland, los van de goedkeuring', () => {
  assert.equal(isIngepland({ status: 'draft' }), false)
  assert.equal(isIngepland({ status: 'draft', ingepland_op: null }), false)
  assert.equal(isIngepland({ status: 'draft', ingepland_op: '2026-12-21T10:00:00Z' }), true)
  assert.equal(isIngepland({ status: 'ready_for_review', ingepland_op: '2026-12-21T10:00:00Z' }), true)
  assert.equal(isIngepland({ status: 'scheduled' }), true)
  assert.equal(isIngepland({ status: 'published' }), false)
})

t('planningweergave telt de knop mee, status blijft zoals ze was', () => {
  const nu = { dag: '2026-12-21', tijd: '12:00' }
  assert.equal(planningkleur({ status: 'draft', planned_date: '2026-12-28' }, nu), 'niet_ingepland')
  assert.equal(planningkleur({ status: 'draft', planned_date: '2026-12-28', ingepland_op: '2026-12-21T10:00:00Z' }, nu), 'ingepland')
  assert.equal(planningkleur({ status: 'draft', planned_date: '2026-12-01', ingepland_op: '2026-11-20T10:00:00Z' }, nu), 'geplaatst')
  assert.equal(planningkleur({ status: 'scheduled', planned_date: '2026-12-28' }, nu), 'ingepland')
})

t('enkel wie zelf mag inplannen kan de knop gebruiken; slepen volgt de aanpasrechten', () => {
  const eigenaar = { isOwner: true, perms: {} }
  const uit = { kalender_beheer: false, kalender_beheer_wie: 'alle', kalender_beheer_eigenaar: true }
  const r = (rol: KalenderRol | null) => kalenderRechten(rol, uit as never, eigenaar)
  assert.equal(magIngeplandMarkeren(r('beheren')), true)
  assert.equal(magIngeplandMarkeren(r('meewerken')), false)
  assert.equal(magIngeplandMarkeren(r('feedback')), false)
  assert.equal(magIngeplandMarkeren(r('bekijken')), false)
  assert.equal(magIngeplandMarkeren(r(null)), false)
  // Een subaccount zonder recht om aan te passen nooit.
  assert.equal(magIngeplandMarkeren(kalenderRechten('beheren', uit as never, { isOwner: false, perms: { view: true } })), false)
  // Slepen = de datum aanpassen: meewerken enkel tot een item goedgekeurd is.
  assert.equal(magBewerken(r('meewerken'), { status: 'draft' }), true)
  assert.equal(magBewerken(r('meewerken'), { status: 'approved' }), false)
  assert.equal(magBewerken(r('bekijken'), { status: 'draft' }), false)
})

t('zonder keuze kleurt elk vakje volgens zijn type', () => {
  assert.equal(standaardBlokKleur(leegStijl), 'type')
  assert.equal(standaardBlokKleur({ ...leegStijl, blokKleur: 'status' }), 'status')
})

console.log(`\n${n} tests geslaagd\n`)
