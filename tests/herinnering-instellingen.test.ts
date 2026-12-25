// Pipeline, Instellingen (herinneringsmail per bedrijf): wat de server weigert, meldt het scherm nooit als
// bewaard, en wie geen zaakvoerder is ziet de velden die enkel een zaakvoerder aanpast als alleen-lezen.
// Het echte scherm tegen de echte route, met een nagebootste databank en mail (25 dec 2026).
// Uitvoeren: npx tsx --test tests/herinnering-instellingen.test.ts
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { scherm } from './hulp-scherm-vlak'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')
const IK = adres('ik')
let zaakvoerder = true
let rijen: Record<string, any>[] = []
const mails: any[] = [], meldingen: [string, string][] = []

const nep: Record<string, object> = {
  'server-only': {},
  sonner: { toast: Object.fromEntries(['success', 'error', 'warning'].map((s) => [s, (t: string) => meldingen.push([s, t])])) },
  '@/lib/supabase/server': {
    requireStaff: async () => ({ id: 'u1', email: IK }),
    requireAdmin: async () => (zaakvoerder ? { id: 'u1', email: IK } : null),
    createAdminSupabaseClient: () => ({ from: () => ({ update: (p: object) => ({ eq: async (_k: string, id: string) => { Object.assign(rijen.find((r) => r.id === id)!, p); return { error: null } } }) }) }),
  },
  '@/lib/sales/pipelines': { listPipelines: async () => rijen.map((r) => ({ ...r })), defaultFromFor: () => null },
  '@/lib/sales/reminders': { reminderBody: () => ['Tot morgen'] },
  '@/lib/email': { EMAIL_FROM: adres('app'), baseUrl: () => 'https://app.test', resendKeyFor: () => undefined, sendEmailMetAfzenderTerugval: async (m: object) => { mails.push(m); return { ok: true } } },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({}) },
  '@/lib/rate-limit': { rateLimit: async () => ({ allowed: true }) },
  '@/lib/bedrijven/afscherming-server': { vastVoor: async () => null },
}
const laad = (Module as any)._load
;(Module as any)._load = function (naam: string, ...rest: unknown[]) { return nep[naam] ?? laad.call(this, naam, ...rest) }
const { NextRequest } = require('next/server') as typeof import('next/server')
const route = require('../app/api/admin/sales/pipelines/route') as Record<'GET' | 'PATCH' | 'POST', (r?: unknown) => Promise<Response>>
const { ReminderSettings } = require('../components/admin/projecten/instellingen-per-bedrijf') as typeof import('../components/admin/projecten/instellingen-per-bedrijf')

/** Elke vraag van het scherm gaat naar de echte route. */
globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
  if (!url.endsWith('/sales/pipelines')) return new Response(JSON.stringify({ lijsten: [], ingesteld: true }))
  const methode = (init.method ?? 'GET') as 'GET' | 'PATCH' | 'POST'
  return route[methode](new NextRequest(`https://app.test${url}`, { method: methode, body: init.body as string | undefined }))
}) as unknown as typeof fetch

let gesloten = 0
async function open() {
  const s = scherm(ReminderSettings, { onClose: () => { gesloten++ } })
  s.teken()
  await s.rust()
  const veld = (waarde: string) => s.teken().find((e) => (e.type === 'input' || e.type === 'select') && e.props.value === waarde)!
  const vul = (oud: string, nieuw: string) => veld(oud).props.onChange({ target: { value: nieuw } })
  return { ...s, veld, vul }
}
beforeEach(() => {
  zaakvoerder = true
  mails.length = meldingen.length = gesloten = 0
  rijen = [{
    id: 'p1', key: 'nextgenmedia', name: 'NextGenMedia', position: 1, reminder_enabled: true, brochure_url: '/brochures/oud.pdf', brochure_filename: 'oud.pdf',
    reminder_from: adres('oud'), reminder_reply_to: adres('antwoord'), notify_email: adres('melding'), ag_lijst_id: 'a0000000-0000-4000-8000-000000000001',
  }]
})

test('testmail: weigert de server de instellingen, dan vertrekt er niets en staat de reden op het scherm', async () => {
  const s = await open()
  s.vul(adres('oud'), adres('nieuw'))
  s.vul(adres('melding'), `${adres('een')}, ${adres('twee')}`)
  s.vul('', IK)
  await s.klik('Testmail')
  assert.equal(mails.length, 0, 'geen testmail met de vorige afzender')
  assert.deepEqual(meldingen, [['error', 'Dat is geen geldig e-mailadres voor de melding.']])
  assert.equal(rijen[0].reminder_from, adres('oud'))
  // Hersteld: bewaard en verstuurd, met de nieuwe afzender.
  s.vul(`${adres('een')}, ${adres('twee')}`, adres('een'))
  await s.klik('Testmail')
  assert.equal(mails.length, 1)
  assert.deepEqual([mails[0].from, mails[0].to], [adres('nieuw'), IK])
  assert.deepEqual([rijen[0].reminder_from, rijen[0].notify_email], [adres('nieuw'), adres('een')])
  assert.deepEqual(meldingen[1], ['success', 'Testmail verstuurd, met brochure.'])
})

test('opslaan: geweigerd = het venster blijft open met de reden, gelukt = bewaard en dicht', async () => {
  const s = await open()
  s.vul(adres('melding'), 'geen adres')
  await s.klik('Opslaan')
  assert.deepEqual([gesloten, meldingen], [0, [['error', 'Dat is geen geldig e-mailadres voor de melding.']]])
  s.vul('geen adres', '')
  await s.klik('Opslaan')
  assert.deepEqual([gesloten, meldingen[1], rijen[0].notify_email], [1, ['success', 'Opgeslagen.'], null])
})

test('opslaan bewaart elk bedrijf dat je aanpaste, ook van het tabblad dat niet meer openstaat', async () => {
  rijen.push({ ...rijen[0], id: 'p2', key: 'nextgensolutions', name: 'NextGenSolutions', position: 2 })
  const s = await open()
  s.teken().find((e) => e.type === 'input' && e.props.type === 'checkbox')!.props.onChange({ target: { checked: false } })
  s.vul(adres('melding'), 'geen adres')
  await s.klik('NextGenSolutions')
  s.vul(adres('oud'), adres('solutions'))
  await s.klik('Opslaan')
  // Geweigerd: het venster blijft open en zegt over welk bedrijf het gaat.
  assert.deepEqual([gesloten, meldingen], [0, [['error', 'NextGenMedia: Dat is geen geldig e-mailadres voor de melding.']]])
  await s.klik('NextGenMedia')
  s.vul('geen adres', adres('melding'))
  await s.klik('NextGenSolutions')
  await s.klik('Opslaan')
  assert.deepEqual([gesloten, meldingen[1]], [1, ['success', 'Opgeslagen.']])
  assert.deepEqual(rijen.map((r) => [r.reminder_enabled, r.reminder_from]), [[false, adres('oud')], [true, adres('solutions')]])
})

const ENKEL_ZAAKVOERDER = [adres('oud'), adres('antwoord'), '/brochures/oud.pdf', 'oud.pdf', adres('melding'), 'a0000000-0000-4000-8000-000000000001']

test('een zaakvoerder past alles aan', async () => {
  const s = await open()
  for (const w of ENKEL_ZAAKVOERDER) assert.ok(!s.veld(w).props.readOnly && !s.veld(w).props.disabled, w)
})

test('wie geen zaakvoerder is, past enkel aan of uit aan; de rest is alleen-lezen', async () => {
  zaakvoerder = false
  const s = await open()
  for (const w of ENKEL_ZAAKVOERDER) assert.ok(s.veld(w).props.readOnly || s.veld(w).props.disabled, w)
  const vinkje = s.teken().find((e) => e.type === 'input' && e.props.type === 'checkbox')!
  assert.ok(!vinkje.props.disabled)
  vinkje.props.onChange({ target: { checked: false } })
  await s.klik('Opslaan')
  assert.deepEqual([rijen[0].reminder_enabled, rijen[0].reminder_from], [false, adres('oud')])
  assert.deepEqual(meldingen, [['success', 'Opgeslagen.']])
})
