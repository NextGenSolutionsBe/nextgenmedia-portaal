// Materiaalbeheer: lukt een stap niet, dan zegt de app dat. Wat uitgeleend is krijgt zijn mail, een halve mail vertrekt nooit,
// en wat ze niet kan nakijken voegt ze niet toe of archiveert ze niet.
// Uitvoeren: npx tsx --test tests/materiaal-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { NextRequest } from 'next/server'
import { db, leegDb, rijen } from './hulp-postgrest'

console.error = () => {} // De mislukte vragen komen anders allemaal in de uitvoer.
const TIMEOUT = { code: '57014', message: 'canceling statement due to statement timeout', status: 500 }
const AN = ['an', 'voorbeeld.test'].join('@')
const mails: any[] = []
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => admin }
  if (req === '@/lib/instellingen/laden') return { magIk: async () => ({ naam: 'Team', email: null }) }
  if (req === '@/lib/email') return { EMAIL_FROM: 'Team', sendEmail: async (m: any) => { mails.push(m); return { ok: true, id: 'mail-1' } } }
  return origineel.call(this, req, parent, isMain)
}
const admin = (require('../lib/supabase/admin-client') as typeof import('../lib/supabase/admin-client')).createAdminSupabaseClient()
const { GET, POST } = require('../app/api/admin/materiaal/route') as typeof import('../app/api/admin/materiaal/route')
const foto = require('../app/api/admin/materiaal/foto/route') as typeof import('../app/api/admin/materiaal/foto/route')

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const PERSOON = id(1), CAMERA = id(2), LENS = id(3), UITLENING = id(4)
const post = async (body: object) => { const r = await POST(new NextRequest('http://x.test', { method: 'POST', body: JSON.stringify(body) })); return { ...(await r.json()) as any, status: r.status } }
const zonder = (...tabellen: string[]) => { db.leesfout = (t) => (tabellen.includes(t) ? TIMEOUT : null) }
const uitlening = () => rijen('materiaal_uitleningen')[0]

beforeEach(() => {
  leegDb(); mails.length = 0
  rijen('materiaal_ontleners').push({ id: PERSOON, voornaam: 'An', achternaam: 'Voorbeeld', email: AN, gearchiveerd_op: null })
  rijen('materiaal_items').push({ id: CAMERA, naam: 'Camera', serienummer: 'SN1', foto_pad: 'materiaal/camera.jpg', gearchiveerd_op: null }, { id: LENS, naam: 'Lens', serienummer: null, foto_pad: null, gearchiveerd_op: null })
})
const uitgeleend = () => rijen('materiaal_uitleningen').push({ id: UITLENING, item_id: CAMERA, ontlener_id: PERSOON, uitgeleend_op: '2026-12-01T09:00:00Z', verwacht_terug: null, teruggebracht_op: null, geannuleerd_op: null })

test('uitlenen: hapert het halverwege, dan krijgt wat al uitgeleend is zijn mail en noemt de app de rest', async () => {
  rijen('materiaal_items').push({ id: id(5), naam: 'Statief', gearchiveerd_op: null })
  let geprobeerd = 0
  db.weiger = (t, r) => (t === 'materiaal_uitleningen' && r.item_id && ++geprobeerd > 1 ? TIMEOUT : null)
  const r = await post({ actie: 'uitlenen', item_ids: [CAMERA, LENS, id(5)], ontlener_id: PERSOON, sleutel: 'handeling-1' })
  assert.deepEqual([r.status, r.uitgeleend, r.mail, geprobeerd], [200, 1, 'verzonden', 2])
  assert.deepEqual(r.fouten, ['Lens', 'Statief'].map((n) => `${n} kon niet uitgeleend worden, probeer het opnieuw`))
  assert.deepEqual([mails.length, /Camera/.test(mails[0].text), /Lens|Statief/.test(mails[0].text)], [1, true, false])
})

test('terugnemen: zijn de gegevens voor de mail niet te lezen, dan vertrekt er geen halve mail en kan ze opnieuw', async () => {
  uitgeleend(); zonder('materiaal_items')
  const opnieuw = () => post({ actie: 'mail.opnieuw', uitlening_id: UITLENING, soort: 'terug' })
  for (const doe of [() => post({ actie: 'terugnemen', uitlening_id: UITLENING }), opnieuw]) {
    assert.equal((await doe()).mail, 'mislukt')
    assert.deepEqual([mails.length, uitlening().mail_terug_status], [0, 'mislukt'])
  }
  db.leesfout = null
  assert.equal((await opnieuw()).mail, 'verzonden')
  assert.deepEqual([mails.length, /Camera/.test(mails[0].text)], [1, true])
})

test('annuleren of een mail opnieuw sturen: niet bewaard is niet "al gebeurd"', async () => {
  uitgeleend(); uitlening().mail_uit_status = 'mislukt'
  db.weiger = (t) => (t === 'materiaal_uitleningen' ? TIMEOUT : null)
  for (const body of [{ actie: 'uitlening.annuleer', reden: 'Verkeerd' }, { actie: 'mail.opnieuw', soort: 'uit' }]) assert.equal((await post({ uitlening_id: UITLENING, ...body })).status, 400, body.actie)
  assert.deepEqual([uitlening().geannuleerd_op, mails.length], [null, 0])
})

test('toevoegen: niet te zien of het er al staat = niet toegevoegd', async () => {
  const item = () => post({ actie: 'item.maak', naam: 'Camera', categorie_id: id(9), serienummer: 'SN1' })
  const persoon = () => post({ actie: 'ontlener.maak', voornaam: 'An', achternaam: 'Voorbeeld', email: AN })
  zonder('materiaal_items', 'materiaal_ontleners')
  assert.deepEqual([(await item()).status, (await persoon()).status], [400, 400])
  db.leesfout = null
  assert.deepEqual([(await item()).status, (await persoon()).status], [409, 409])
  assert.deepEqual([rijen('materiaal_items').length, rijen('materiaal_ontleners').length], [2, 1])
})

test('archiveren: niet te zien of het nog uitgeleend is = niet gearchiveerd', async () => {
  uitgeleend()
  for (const [actie, wie, tabel] of [['item.archiveer', CAMERA, 'materiaal_items'], ['ontlener.archiveer', PERSOON, 'materiaal_ontleners']]) {
    zonder('materiaal_uitleningen')
    assert.equal((await post({ actie, id: wie })).status, 400, actie)
    db.leesfout = null
    assert.equal((await post({ actie, id: wie })).status, 409, actie)
    assert.equal(rijen(tabel)[0].gearchiveerd_op, null, actie)
  }
})

test('foto weghalen: het bestand gaat pas weg als het item er niet meer naar wijst', async () => {
  const weg: string[] = []
  const databank = globalThis.fetch
  globalThis.fetch = (async (u: any, i: any = {}) => { if (i.method === 'DELETE' && String(u).includes('/storage/')) weg.push(...JSON.parse(i.body).prefixes); return databank(u, i) }) as typeof fetch
  try {
    const haalWeg = async () => (await foto.DELETE(new NextRequest(`http://x.test?item_id=${CAMERA}`, { method: 'DELETE' }))).status
    db.weiger = (t) => (t === 'materiaal_items' ? TIMEOUT : null)
    assert.deepEqual([await haalWeg(), weg], [400, []])
    db.weiger = null
    assert.deepEqual([await haalWeg(), weg, rijen('materiaal_items')[0].foto_pad], [200, ['materiaal/camera.jpg'], null])
  } finally { globalThis.fetch = databank }
})

test('een e-mailadres uit Personeel pas je daar aan, een ander gewoon hier', async () => {
  rijen('personeel').push(
    { id: id(6), voornaam: 'Bo', achternaam: 'Test', email: ['bo', 'voorbeeld.test'].join('@'), telefoon: null, type: 'werknemer', actief: true },
    { id: id(7), voornaam: 'Cas', achternaam: 'Test', email: null, telefoon: null, type: 'student', actief: true })
  rijen('materiaal_ontleners').push(
    { id: id(8), personeel_id: id(6), voornaam: 'Bo', achternaam: 'Test', email: ['oud', 'voorbeeld.test'].join('@'), gearchiveerd_op: null },
    { id: id(9), personeel_id: id(7), voornaam: 'Cas', achternaam: 'Test', email: null, gearchiveerd_op: null })
  for (const i of rijen('materiaal_items')) i.foto_pad = null
  const { ontleners } = (await (await GET()).json()) as { ontleners: { voornaam: string; email: string | null; email_uit_personeel: boolean }[] }
  assert.deepEqual(ontleners.map((o) => [o.voornaam, o.email_uit_personeel]).sort(), [['An', false], ['Bo', true], ['Cas', false]])
  assert.equal(ontleners.find((o) => o.voornaam === 'Bo')!.email, ['bo', 'voorbeeld.test'].join('@'))
})
