// De afspraakpagina voor prospects (link uit de bellijst): een dag die in Calendar dicht staat of andere uren heeft, is dat
// daar ook. Anders kon een prospect een moment vragen op een dag waarop klanten niet kunnen boeken.
// Uitvoeren: npx tsx --test tests/afspraak-dag-dicht.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { db, hapering, eenKeer, opnieuw, rijen, vervang, type Rij } from './hulp-hapering'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

vervang({
  '@/lib/supabase/server': { createAdminSupabaseClient: () => db },
  '@/lib/meetings/kalender-server': { kalenderData: async (_a: unknown, o: Rij) => ({ agendaId: o.agendaId, beschikbaarheid: { ok: true }, bronnen: { google: { fout: null }, clickup: { fout: null } }, items: [], blokken: [] }) },
  '@/lib/meetings/server': { veiligeFout: (e: unknown) => String(e) },
  '@/lib/agenda/bezet-server': { persoonVanKoppeling: async () => null },
  '@/lib/agenda/server': { shootsInBereik: async () => [] },
  '@/lib/agenda/reistijd-server': { metReistijd: async (_a: unknown, items: unknown[]) => ({ items, teBerekenen: [] }) },
  '@/lib/team/medewerkers-server': { afwezigheidInBereik: async () => [] },
  '@/lib/agenda/app-taken-server': {},
})
const { createAdminSupabaseClient } = require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')
const { vrijeMomenten } = require('../lib/bellijsten/afspraak-server') as typeof import('../lib/bellijsten/afspraak-server')
const admin = createAdminSupabaseClient() as any
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [AGENDA, ANDERE, ORG, LINK] = [1, 2, 3, 4].map(id)
/** Een maandag in de zomer: de uren tellen in Belgische tijd. */
const NU = new Date('2027-06-14T08:00:00Z'), DAG = '2027-06-16'
const uren = async () => {
  const { slots } = await vrijeMomenten(admin, { id: LINK, agenda_id: AGENDA } as any, { vers: true, nu: NU })
  const per = slots.map((s) => new Date(s).toLocaleString('sv-SE', { timeZone: 'Europe/Brussels' }))
  return { dag: per.filter((s) => s.startsWith(DAG)).map((s) => s.slice(11, 16)), morgen: per.filter((s) => s.startsWith('2027-06-15')).length }
}
const dag = (over: Rij) => ({ id: id(9), sales_client_id: ORG, date: DAG, closed: true, start_time: null, end_time: null, calendar_id: null, ...over })
beforeEach(() => { opnieuw(); console.error = () => {}; rijen('sales_calendar_connections').push({ id: AGENDA, sales_client_id: ORG, name: 'Agenda', status: 'connected', active: true }) })

test('dicht, andere uren of de dag van een andere agenda', async () => {
  const gewoon = await uren()
  assert.deepEqual([gewoon.dag.length, gewoon.dag[0], gewoon.dag.at(-1)], [16, '09:00', '16:30'])
  rijen('sales_availability_exceptions').push(dag({}))
  assert.deepEqual(await uren(), { dag: [], morgen: 16 })
  Object.assign(rijen('sales_availability_exceptions')[0], { closed: false, start_time: '13:00:00', end_time: '15:00:00' })
  assert.deepEqual((await uren()).dag, ['13:00', '13:30', '14:00', '14:30'])
  // De eigen dagen van deze agenda gaan voor op de algemene, zoals in Calendar; die van een collega tellen niet.
  Object.assign(rijen('sales_availability_exceptions')[0], { closed: true, start_time: null, end_time: null, calendar_id: ANDERE })
  assert.equal((await uren()).dag.length, 16)
  rijen('sales_availability_exceptions').push(dag({ id: id(10) }), dag({ id: id(11), date: '2027-06-15', calendar_id: AGENDA }))
  assert.deepEqual(await uren(), { ...gewoon, morgen: 0 })
  // Bij het aanvragen kijkt de app enkel dat ene moment na: dezelfde dagen tellen, ook als de eigen dag er ver buiten valt.
  rijen('sales_availability_exceptions').at(-1)!.date = '2027-06-24'
  const moment = Date.parse(`${DAG}T10:00:00+02:00`)
  assert.equal((await vrijeMomenten(admin, { id: LINK, agenda_id: AGENDA } as any, { vers: true, nu: NU, van: moment, tot: moment + 1800_000 })).slots.length, 1)
})

test('zijn die dagen niet te lezen, dan toont de pagina geen momenten', async () => {
  hapering.bij = eenKeer((v) => v.tabel === 'sales_availability_exceptions')
  await assert.rejects(uren(), /lukt nu even niet/)
})
