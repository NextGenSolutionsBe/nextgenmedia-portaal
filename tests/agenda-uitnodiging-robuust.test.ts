// Uitnodigingen uit de mail: een kapot agendabestand mag het lezen nooit tegenhouden, en één
// keer uit een reeks is niet de hele reeks (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/agenda-uitnodiging-robuust.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { leesIcs, reeksSleutel } from '../lib/agenda/ics'

const ics = (...regels: string[]) => ['BEGIN:VCALENDAR', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:reeks-1', 'SUMMARY:Overleg', ...regels, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')

test('een onzinnige duur geeft een meeting zonder einde, geen fout', () => {
  for (const d of ['P999999999D', 'P99999999999999999999999D', 'P3000000D', 'PT99999999999H']) {
    const [e] = leesIcs(ics('DTSTART:20270101T100000Z', `DURATION:${d}`))
    assert.equal(e.start_op, '2027-01-01T10:00:00.000Z', d)
    assert.equal(e.eind_op, null, d)
  }
  assert.equal(leesIcs(ics('DTSTART:20270101T100000Z', 'DURATION:PT1H'))[0].eind_op, '2027-01-01T11:00:00.000Z')
  assert.equal(leesIcs(ics('DTSTART:20270101T100000Z', 'DURATION:P2DT30M'))[0].eind_op, '2027-01-03T10:30:00.000Z')
})

test('één keer uit een reeks krijgt een eigen sleutel, behalve de keer die we al kennen', () => {
  const eerste = '2027-01-04T09:00:00.000Z', later = '2027-01-11T09:00:00.000Z'
  const [gewoon] = leesIcs(ics('DTSTART:20270104T090000Z'))
  assert.equal(gewoon.herhaling_van, null)
  assert.equal(reeksSleutel(gewoon, [eerste]), 'reeks-1')
  const [keer] = leesIcs(ics('RECURRENCE-ID;TZID=Romance Standard Time:20270111T100000', 'DTSTART:20270112T090000Z'))
  assert.equal(keer.uid, 'reeks-1')
  assert.equal(keer.herhaling_van, later)
  assert.equal(reeksSleutel(keer, [eerste]), `reeks-1#${later}`)
  assert.equal(reeksSleutel(keer, []), `reeks-1#${later}`)
  // De databank schrijft tijden anders (+00:00), het moment telt.
  assert.equal(reeksSleutel(keer, [null, '2027-01-11T09:00:00+00:00']), 'reeks-1')
})

test('de eerste keer verplaatst en daarna geannuleerd: nog altijd dezelfde rij', () => {
  const [weg] = leesIcs(ics('RECURRENCE-ID:20270104T090000Z', 'DTSTART:20270105T090000Z', 'STATUS:CANCELLED'))
  assert.equal(reeksSleutel(weg, ['2027-01-05T09:00:00+00:00']), 'reeks-1')
  // Een andere keer annuleren raakt die rij niet.
  const [later] = leesIcs(ics('RECURRENCE-ID:20270111T090000Z', 'DTSTART:20270111T090000Z', 'STATUS:CANCELLED'))
  assert.equal(reeksSleutel(later, ['2027-01-05T09:00:00+00:00']), 'reeks-1#2027-01-11T09:00:00.000Z')
})

/* eslint-disable @typescript-eslint/no-explicit-any */
type Rij = Record<string, any>
const orig = (Module as any)._load
;(Module as any)._load = function (naam: string, ...rest: unknown[]) { return naam === 'server-only' ? {} : orig.call(this, naam, ...rest) }
const post = require('../lib/agenda/mail-uitnodigingen') as typeof import('../lib/agenda/mail-uitnodigingen')

/** Kleine databank met één tabel: eq, like, order, limit, update en insert (message_id uniek, zoals echt). */
function databank(rijen: Rij[]): any {
  return { from: () => {
    let sel = [...rijen]; let zet: Rij | null = null
    const q: any = {
      select: () => q, update: (w: Rij) => { zet = w; return q },
      eq: (k: string, v: unknown) => { sel = sel.filter((r) => r[k] === v); return q },
      like: (k: string, patroon: string) => {
        const re = new RegExp(`^${patroon.replace(/\\.|[%_]|[^\w\s]/g, (t) => (t === '%' ? '.*' : t === '_' ? '.' : t.length === 2 ? t : `\\${t}`))}$`)
        sel = sel.filter((r) => re.test(r[k] ?? '')); return q
      },
      order: (k: string, o: { ascending: boolean }) => { sel.sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (o.ascending ? 1 : -1)); return q },
      limit: (n: number) => { sel = sel.slice(0, n); return q },
      insert: async (r: Rij) => { if (rijen.some((x) => x.message_id === r.message_id)) return { error: { code: '23505' } }; rijen.push({ id: `n${rijen.length}`, item_id: null, ...r }); return { error: null } },
      then: (ok: (v: unknown) => unknown) => { if (zet) for (const r of sel) Object.assign(r, zet); return Promise.resolve({ data: sel.map((r) => ({ ...r })), error: null }).then(ok) },
    }
    return q
  } }
}
const over = (dagen: number) => new Date(Math.ceil(Date.now() / 86_400_000) * 86_400_000 + dagen * 86_400_000).toISOString()
const mail = (n: number) => ({ message_id: `m${n}`, van: ['jan', 'voorbeeld.test'].join('@'), vanNaam: null, onderwerp: `mail ${n}`, ontvangen: `2026-12-2${n}T09:00:00.000Z` })
const keer = (p: Rij): any => ({ uid: 'r_1', herhaling_van: null, titel: 'Overleg', start_op: over(3), eind_op: null, heel_dag: false, locatie: null, beschrijving: null, meet_url: null, platform: null, organisator: null, deelnemers: [], geannuleerd: false, bron: 'ics', ...p })
const ctx = { eigenLinks: new Set<string>(), eigenUids: new Set<string>() }

test('uit de mail: eerste keer verplaatst en dan geannuleerd blijft niet open staan', async () => {
  const rijen: Rij[] = []
  const db = databank(rijen)
  assert.equal(await post.bewaar(db, 'mb', mail(1), keer({}), ctx), true)
  assert.equal(await post.bewaar(db, 'mb', mail(2), keer({ herhaling_van: over(3), start_op: over(4) }), ctx), true)
  assert.equal(await post.bewaar(db, 'mb', mail(3), keer({ herhaling_van: over(3), start_op: over(4), geannuleerd: true }), ctx), true)
  assert.equal(rijen.length, 1)
  assert.equal(rijen[0].geannuleerd, true)
})

test('de hele reeks geannuleerd: ook de aparte keren die nog komen, elk één keer', async () => {
  const rij = (id: string, p: Rij): Rij => ({ id, message_id: id, ics_uid: `r_1#${id}`, status: 'voorstel', item_id: null, geannuleerd: false, titel: id, start_op: over(10), eind_op: null, ontvangen_op: '2026-12-20T09:00:00.000Z', ...p })
  const rijen = [
    rij('open', {}), rij('gepland', { status: 'ingepland', item_id: 'taak-1' }), rij('gepland2', { status: 'ingepland', item_id: 'taak-2' }),
    rij('voorbij', { start_op: '2026-01-01T09:00:00.000Z' }), rij('genegeerd', { status: 'genegeerd' }), rij('al', { status: 'ingepland', item_id: 'taak-3', geannuleerd: true }),
    rij('reeks', { ics_uid: 'r_1' }), rij('ander', { ics_uid: 'rx1#ander' }),
  ]
  const db = databank(rijen)
  assert.equal(await post.annuleerKeren(db, 'mb', mail(4), 'r_1'), 3)
  assert.deepEqual(rijen.slice(0, 8).filter((r) => r.geannuleerd).map((r) => r.id), ['open', 'al'])
  assert.deepEqual(rijen.slice(8).map((r) => [r.vervangt_item_id, r.geannuleerd, r.status]), [['taak-1', true, 'voorstel'], ['taak-2', true, 'voorstel']])
  assert.equal(await post.annuleerKeren(db, 'mb', mail(5), 'r_1'), 0)
  assert.equal(rijen.length, 10)
})
