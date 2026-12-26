// Na het bewaren laadt een scherm opnieuw. Wisselde je intussen van maand of week, dan staat er wat bij de nieuwe keuze hoort,
// nooit de cijfers van de vorige onder de nieuwe titel. Uitvoeren: npx tsx --test tests/schermen-na-bewaren.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { readFileSync } from 'fs'
import { join } from 'path'
import { scherm } from './hulp-scherm-vlak'

const laad = (Module as any)._load
;(Module as any)._load = function (naam: string, ...rest: unknown[]) {
  if (naam === 'sonner') return { toast: { success: () => {}, error: (t: string) => { throw new Error(t) }, message: () => {} } }
  return laad.call(this, naam, ...rest)
}
const { ResultsClient } = require('../app/admin/sales/resultaten/results-client') as typeof import('../app/admin/sales/resultaten/results-client')
const { useNieuwste } = require('../lib/laatste-vraag') as typeof import('../lib/laatste-vraag')

let gevraagd: string[] = [], laatLos: (() => void) | null = null
beforeEach(() => { gevraagd = []; laatLos = null })
const JAN = '2027-01-01', FEB = '2027-02-01'
globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
  const u = new URL(String(url), 'http://app.test'), maand = u.searchParams.get('month')!
  if (init.method === 'POST') { await new Promise<void>((r) => { laatLos = r }); return Response.json({ ok: true }) }
  gevraagd.push(`${u.pathname.split('/').pop()} ${maand}`)
  if (u.pathname.endsWith('/payouts')) return Response.json({ payouts: [{ setterId: 's1', setterName: 'An', month: maand, kind: 'hours', amountCents: maand === JAN ? 11100 : 22200, status: 'open', paidAt: null }] })
  const cijfers = { seconds: 3600, earnedCents: 0, closedSeconds: 3600, closedEarnedCents: 0, runningSince: null, appointments: 0, won: 0, lost: 0, open: 0, dealValueCents: 0, commissionCents: 0, totalCents: 0, gewogenOmzetCents: 0, resultaatCents: 0, roi: null, deals: [] }
  return Response.json({ stats: [{ setter: { id: 's1', name: 'An', hourly_rate_cents: 1500, commission_pct: 7 }, ...cijfers }], isAdmin: true, meId: null })
}) as unknown as typeof fetch

test('altijd de functie van nu, ook als een oude knop ze oproept', () => {
  let getal = 1
  const geteld: number[] = [], knoppen: (() => number)[] = []
  const Proef = () => { const n = getal; knoppen.push(useNieuwste(() => { geteld.push(n); return n })); return null }
  const s = scherm(Proef)
  s.teken(); getal = 2; s.teken()
  assert.deepEqual([knoppen[0](), knoppen[1]()], [2, 2])
  assert.equal(knoppen[0], knoppen[1]) // dezelfde functie: een effect dat ervan afhangt, loopt niet opnieuw
  assert.deepEqual(geteld, [2, 2])
})

test('uitbetaling op betaald zetten en meteen een maand verder: de cijfers van die maand', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-15T12:00:00+01:00') })
  const s = scherm(ResultsClient)
  s.teken(); await s.rust()
  assert.match(s.tekst(), /januari 2027/)
  const betaald = s.klik('Op betaald zetten')
  s.teken().find((e) => e.props['aria-label'] === 'Volgende maand')!.props.onClick()
  s.teken(); await s.rust()
  assert.deepEqual(gevraagd.slice(-2), [`stats ${FEB}`, `payouts ${FEB}`])
  gevraagd = []
  laatLos!(); await betaald; await s.rust()
  // Het bewaren was voor januari, maar wat er nu staat is februari: dat laadt opnieuw.
  assert.deepEqual(gevraagd, [`stats ${FEB}`, `payouts ${FEB}`])
  assert.match(s.tekst(), /februari 2027/); assert.match(s.tekst(), /222/); assert.doesNotMatch(s.tekst(), /111/)
})

test('elk scherm met een maand, week of filter laadt na een actie via useNieuwste', () => {
  const bestanden = [
    'app/admin/maandplanning/month-clients.tsx', 'app/admin/sales/resultaten/time-entries.tsx', 'app/admin/sales/resultaten/results-client.tsx', 'app/admin/agenda/week-plannen.tsx',
    'app/admin/agenda/agenda-app.tsx', 'app/admin/personeel/planning-tab.tsx', 'app/admin/opleveringen/opleveringen-admin.tsx', 'app/admin/meetings/calendar.tsx',
    'app/admin/offertes/offertes-client.tsx', 'app/admin/projecten/projecten-bord.tsx', 'app/admin/informatief/werkinstructies-client.tsx', 'app/admin/aankoopfacturen/aankoopfacturen-client.tsx',
    'app/team/beschikbaarheid/page.tsx', 'app/team/planning/team-planning.tsx', 'components/admin/sales-beltijd.tsx', 'components/admin/goedkeuring-deadlines.tsx',
  ]
  for (const b of bestanden) assert.match(readFileSync(join(__dirname, '..', b), 'utf8'), /= useNieuwste\(/, b)
})
