import { test } from 'node:test'
import assert from 'node:assert/strict'
import { leadVanVast, leadFilterVast, afsprakenVoorScherm } from '../lib/sales/afscherming'
import { dubbelTekst } from '../lib/bellijsten/model'

const PIPE = [{ id: 'p-media', key: 'nextgenmedia' }, { id: 'p-sol', key: 'nextgensolutions' }]

test('lead: de merken gaan voor, anders telt de pipeline', () => {
  assert.equal(leadVanVast('nextgensolutions', { pipeline_id: 'p-sol', merken: [] }, PIPE), true)
  assert.equal(leadVanVast('nextgensolutions', { pipeline_id: 'p-media', merken: null }, PIPE), false)
  assert.equal(leadVanVast('nextgensolutions', { pipeline_id: 'p-sol', merken: ['nextgenmedia'] }, PIPE), false)
  assert.equal(leadVanVast('nextgensolutions', { pipeline_id: 'p-media', merken: ['nextgenmedia', 'nextgensolutions'] }, PIPE), true)
  assert.equal(leadVanVast('nextgensolutions', { pipeline_id: null, merken: [] }, PIPE), false)
  assert.equal(leadVanVast('nextgensolutions', { pipeline_id: 'weg' }, PIPE), false)
  assert.equal(leadVanVast(null, { pipeline_id: null }, PIPE), true, 'zonder vast bedrijf alles')
})

test('lead: het filter voor de lijst volgt dezelfde regel', () => {
  assert.equal(leadFilterVast('nextgenmedia', 'x'), 'merken.cs.{nextgenmedia},and(pipeline_id.eq.x,merken.is.null),and(pipeline_id.eq.x,merken.eq.{})')
  assert.equal(leadFilterVast('nextgenmedia', null), 'merken.cs.{nextgenmedia}')
})

const afspraak = (id: string, pipeline: string | null) => ({
  id, starts_at: 'a', ends_at: 'b', status: 'scheduled', calendar_id: 'c', pipeline_id: pipeline,
  deal_value_cents: 100, commission_pct: 7, notes: 'geheim', company: 'Bedrijf', attendee_email: 'x',
})

test('kalender: van het andere bedrijf enkel een bezet blok, het blok zelf blijft staan', () => {
  const uit = afsprakenVoorScherm([afspraak('1', 'p-sol'), afspraak('2', 'p-media'), afspraak('3', null)], { vast: 'nextgensolutions', pipelineId: 'p-sol', beheerder: false })
  assert.equal(uit.length, 3)
  assert.equal(uit[0].notes, 'geheim')
  for (const a of uit.slice(1)) {
    assert.deepEqual([a.starts_at, a.ends_at, a.status, a.calendar_id], ['a', 'b', 'scheduled', 'c'])
    assert.deepEqual([a.notes, a.company, a.attendee_email, a.pipeline_id, a.deal_value_cents], [null, null, null, null, null])
  }
})

test('kalender: dealwaarde en commissie enkel voor beheerders', () => {
  const open = { vast: null, pipelineId: null }
  const [beheer] = afsprakenVoorScherm([afspraak('1', 'p-media')], { ...open, beheerder: true })
  const [setter] = afsprakenVoorScherm([afspraak('1', 'p-media')], { ...open, beheerder: false })
  assert.deepEqual([beheer.deal_value_cents, beheer.commission_pct], [100, 7])
  assert.deepEqual([setter.deal_value_cents, setter.commission_pct, setter.notes], [null, null, 'geheim'])
})

test('dubbels: van het andere bedrijf geen naam, fase of lijst', () => {
  assert.equal(dubbelTekst('klant', 'Al klant: Jansen', true), 'Al klant: Jansen')
  assert.equal(dubbelTekst('klant', 'Al klant: Jansen', false), 'Al gekend bij NextGen Agency')
  assert.equal(dubbelTekst('oud', 'Al ooit gebeld: Jansen', false), 'Al ooit gebeld')
})
