// Weekoverleg: drie mensen bewaren tegelijk en niemands notitie of actiepunt verdwijnt.
// Uitvoeren: npx tsx --test tests/ritme-samen-bewaren.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { nepDatabank } from './hulp-databank'
import { OVERLEG_AGENDA, notitiesSamen, notitiesVerschil } from '../lib/ritme/model'

let wie: any = null, agendaNaam: string | null = 'Jan Voorbeeld'
const acties: any[] = []
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/audit') return { logAudit: async () => {} }
  if (req === '@/lib/instellingen/laden') return { leesPersoon: async () => wie, leesInstellingen: async () => ({ werking: { domeinen: {}, beslissen: { groot_vanaf: 1000 } } }), bewaarInstelling: async () => {} }
  if (req === '@/lib/instellingen/edge' || req === '@/lib/klantcall-server' || req === '@/lib/werk/capaciteit-v3-server') return {}
  if (req === './doelen-server') return {}
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => ({}) }
  if (req === '@/lib/team/medewerkers-server') return { wieBenIk: async (_a: any, p: any) => ({ ...p, naam: agendaNaam ?? p.naam ?? p.email }) }
  return origineel.call(this, req, parent, isMain)
}
const server = require('../lib/ritme/server') as typeof import('../lib/ritme/server')

const [A, B] = OVERLEG_AGENDA.map((a) => a.key)
const WEEK = '2026-12-21'
const ik = { userId: 'u', email: null, naam: 'Jan', isAdmin: true }
const rij = (x: object = {}) => ({ id: 'o', week: WEEK, notities: {}, acties: [], aanwezig: [], afgesloten_op: null, updated_at: '2026-12-21T10:00:00.123456+00:00', ...x })

test('notities per punt: wat er niet bij zit blijft, leeg haalt weg, niets veranderd stuurt niets', () => {
  assert.deepEqual(notitiesSamen({ [A]: 'van Jan', [B]: 'van An' }, { [B]: 'nieuw' }), { [A]: 'van Jan', [B]: 'nieuw' })
  assert.deepEqual(notitiesSamen({ [A]: 'x', [B]: 'y' }, { [A]: '' }), { [B]: 'y' })
  assert.deepEqual(notitiesSamen({ [A]: 'x' }, { onbekend: 'y' }), { [A]: 'x' })
  assert.deepEqual(notitiesVerschil({ [A]: 'x', [B]: 'y' }, { [A]: 'x' }), { [B]: 'y' })
  assert.deepEqual(notitiesVerschil({ [A]: '' }, { [A]: 'x' }), { [A]: '' })
  assert.deepEqual(notitiesVerschil({ [A]: ' ' }, {}), {})
})

test('een collega voegt een actiepunt toe terwijl jij een notitie bewaart: beide blijven', async () => {
  const punt = { id: 'p', tekst: 'Offerte nakijken', wie: 'An', aan_wie: null, tegen: null, klaar: false, taak_id: null }
  let ertussen = true
  const t: Record<string, any[]> = { ritme_weekoverleg: [rij({ notities: { [B]: 'van An' } })] }
  const db = nepDatabank(t, { ervoor: () => { if (ertussen) { ertussen = false; Object.assign(t.ritme_weekoverleg[0], { acties: [punt], updated_at: '2026-12-21T10:00:01.5+00:00' }) } } })
  const o = await server.overlegActie(db, { actie: 'overleg.bewaar', week: WEEK, notities: { [A]: 'van Jan' } }, ik)
  assert.deepEqual(o.notities, { [A]: 'van Jan', [B]: 'van An' })
  assert.deepEqual(o.acties.map((a) => a.tekst), ['Offerte nakijken'])
  assert.equal(t.ritme_weekoverleg[0].acties.length, 1)
})

test('een nieuwe week: twee tegelijk maken één rij met beide punten', async () => {
  const t: Record<string, any[]> = { ritme_weekoverleg: [] }
  const db = nepDatabank(t, { uniek: { ritme_weekoverleg: (r) => r.week } })
  const maak = (tekst: string) => server.overlegActie(db, { actie: 'overleg.actie', week: WEEK, tekst, wie: 'Jan', aan_wie: 'An', tegen: '2026-12-28' }, ik)
  await Promise.all([maak('eerste'), maak('tweede')])
  assert.equal(t.ritme_weekoverleg.length, 1)
  assert.deepEqual(t.ritme_weekoverleg[0].acties.map((a: any) => a.tekst).sort(), ['eerste', 'tweede'])
})

test('afvinken, weghalen, aanwezig en afsluiten raken enkel zichzelf', async () => {
  const t: Record<string, any[]> = { ritme_weekoverleg: [rij({ notities: { [A]: 'x' }, acties: [{ id: 'p', tekst: 'Bellen', wie: 'An', klaar: false }] })] }
  const db = nepDatabank(t)
  const doe = (b: object) => server.overlegActie(db, { week: WEEK, ...b }, ik)
  assert.equal((await doe({ actie: 'overleg.actie_wijzig', id: 'p', klaar: true })).acties[0].klaar, true)
  assert.deepEqual((await doe({ actie: 'overleg.bewaar', aanwezig: ['An'] })).aanwezig, ['An'])
  assert.ok((await doe({ actie: 'overleg.bewaar', afsluiten: true })).afgesloten_op)
  assert.equal((await doe({ actie: 'overleg.bewaar', afsluiten: false })).afgesloten_op, null)
  await assert.rejects(doe({ actie: 'overleg.actie_wijzig', id: 'weg', klaar: true }), /bestaat niet meer/)
  const o = await doe({ actie: 'overleg.actie_wijzig', id: 'p', weg: true })
  assert.deepEqual([o.acties, o.notities, o.aanwezig], [[], { [A]: 'x' }, ['An']])
})

test('een mislukte lezing is een fout, nooit een leeg overleg of een lege lijst', async () => {
  let mislukt: string | null = null
  const t: Record<string, any[]> = { ritme_weekoverleg: [rij({ notities: { [A]: 'van Jan' } })], ritme_kwartaaldoelen: [], ritme_beslissingen: [], ritme_stemmen: [], ritme_beslissing_reacties: [], team_taken: [] }
  const db = nepDatabank(t, { fout: (tabel, soort) => (soort === 'select' && tabel === mislukt && 'canceling statement due to statement timeout') })
  assert.deepEqual((await server.overleg(db, WEEK)).overleg.notities, { [A]: 'van Jan' })
  for (const [tabel, lees] of [
    ['ritme_weekoverleg', () => server.overleg(db, WEEK)], ['ritme_kwartaaldoelen', () => server.doelen(db, '2026-Q4')],
    ['ritme_stemmen', () => server.beslissingen(db)], ['team_taken', () => server.beloftes(db)],
  ] as const) {
    mislukt = null
    await lees()
    mislukt = tabel
    await assert.rejects(lees(), /timeout/, tabel)
  }
})

test('de naam van een zaakvoerder komt uit de agenda, zodat hij een kleine beslissing kan nemen', async () => {
  M._load = ((vorige) => function (this: unknown, req: string, parent: unknown, isMain: boolean) {
    if (req === '@/lib/ritme/server') return { RitmeFout: class extends Error {}, beslissingen: async () => [], beslissingActie: async (_a: any, _b: any, x: any) => { acties.push(x) } }
    return vorige.call(this, req, parent, isMain)
  })(M._load)
  const route = require('../app/api/admin/ritme/route') as typeof import('../app/api/admin/ritme/route')
  wie = { userId: 'u', email: ['jan', 'voorbeeld.test'].join('@'), naam: null, isAdmin: true }
  await route.POST(new Request('http://x.test', { method: 'POST', body: JSON.stringify({ actie: 'beslissing.beslis' }) }) as any)
  assert.equal(acties[0].naam, 'Jan Voorbeeld')
  const j = await (await route.GET({ nextUrl: new URL('http://x.test/?deel=beslissingen') } as any)).json() as any
  assert.equal(j.ik, 'Jan Voorbeeld')
  wie = { ...wie, isAdmin: false }
  assert.equal((await route.GET({ nextUrl: new URL('http://x.test/?deel=beslissingen') } as any)).status, 403)
})

test('aanwezig: elk tikt zichzelf aan vanop een scherm dat al open stond', async () => {
  const t: Record<string, any[]> = { ritme_weekoverleg: [rij()] }
  const db = nepDatabank(t)
  const tik = (naam: string, aan: boolean) => server.overlegActie(db, { actie: 'overleg.bewaar', week: WEEK, aanwezig_wijzig: { naam, aan } }, ik)
  await tik('An', true); await tik('Jan', true); await tik('Jan', true)
  assert.deepEqual(t.ritme_weekoverleg[0].aanwezig, ['An', 'Jan'])
  assert.deepEqual((await tik('An', false)).aanwezig, ['Jan'])
  assert.deepEqual((await tik('', true)).aanwezig, ['Jan'])
})

test('een belofte verschuiven terwijl een collega een actiepunt toevoegt: beide blijven', async () => {
  M._load = ((vorige) => function (this: unknown, req: string, parent: unknown, isMain: boolean) {
    if (req === '@/lib/agenda/app-taken-server') return {}
    return vorige.call(this, req, parent, isMain)
  })(M._load)
  const { verschuifDeadline } = require('../lib/team/medewerkers-server') as typeof import('../lib/team/medewerkers-server')
  const punt = (id: string) => ({ id, tekst: `Punt ${id}`, wie: 'An', aan_wie: null, tegen: '2099-01-10', klaar: false, taak_id: null })
  let ertussen = 1
  const t: Record<string, any[]> = { ritme_weekoverleg: [rij({ acties: [punt('p')] })], deadline_verschuivingen: [] }
  const db = nepDatabank(t, { ervoor: (tabel) => { if (tabel === 'ritme_weekoverleg' && ertussen-- > 0) { const r = t.ritme_weekoverleg[0]; Object.assign(r, { acties: [...r.acties, punt(`q${ertussen}`)], updated_at: `2026-12-21T10:00:0${ertussen + 1}+00:00` }) } } })
  const vraag = { soort: 'overleg', week: WEEK, id: 'p', reden: 'Ziek geweest', oplossing: 'Later afwerken', nieuwe_deadline: '2099-01-20T12:00:00Z' }
  await verschuifDeadline(db as any, { ...ik, naam: 'Jan' } as any, vraag)
  assert.deepEqual(t.ritme_weekoverleg[0].acties.map((a: any) => [a.id, a.tegen]), [['p', '2099-01-20'], ['q0', '2099-01-10']])
  assert.equal(t.deadline_verschuivingen.length, 1)
  // Lukt het niet, dan zegt de app dat en wordt er niets genoteerd.
  t.ritme_weekoverleg[0].acties = [punt('p')]
  await assert.rejects(verschuifDeadline(nepDatabank(t, { fout: (tabel, soort) => tabel === 'ritme_weekoverleg' && soort === 'update' && 'timeout' }) as any, { ...ik, naam: 'Jan' } as any, vraag), /timeout/)
  assert.equal(t.deadline_verschuivingen.length, 1)
})
