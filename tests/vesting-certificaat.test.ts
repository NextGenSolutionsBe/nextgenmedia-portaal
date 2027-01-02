// Het vestingcertificaat bestaat enkel volledig: met de drie handtekeningen, en de archiefmail vertrekt enkel met de
// pdf erbij. Lukt een lezing niet, dan is er nog niets bewaard of gemaild en doet de knop het later volledig.
// Uitvoeren: npx tsx --test tests/vesting-certificaat.test.ts
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { nepDatabank } from './hulp-databank'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const mails: any[] = []
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const echt = (Module as any)._load
;(Module as any)._load = function (req: string, ...rest: unknown[]) {
  if (req === 'server-only') return {}
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => null }
  if (req === '@/lib/email') return { sendEmail: async (m: any) => { mails.push(m); return { ok: true, id: 'm1' } } }
  return echt.call(this, req, ...rest)
}
const { zorgVoorCertificaat, mailCertificaat } = require('../lib/vesting-certificaat-server') as typeof import('../lib/vesting-certificaat-server')

const ID = '22222222-2222-4222-8222-222222222222'
const inhoud = { soort: 'inkomst', omschrijving: 'Voorbeeld', bedrag: 5000, datum: '2026-12-01', referentie: null, verantwoording: 'Voorbeeld' }
const tekst = JSON.stringify(inhoud)
const data: any = {
  v: { contracten: [], marcoVoorlopig: 0.01, bram: 0.33, chiara: 0.33 }, vennoten: { marco: { naam: 'Marco V' }, bram: { naam: 'Bram V' }, chiara: { naam: 'Chiara V' } },
  akkoordContract: new Map(), akkoordWam: new Map(), akkoordRegistratie: new Map([[ID, { inhoud, tekst, stand: { laatsteVolledig: { tekst, op: '2026-12-22T10:00:00Z' } } }]]),
}

/** Welke tabel of welk bestand nu niet te lezen is. */
let stuk = ''
let t: Record<string, any[]>, bestanden: Record<string, Buffer>, admin: any
beforeEach(() => {
  stuk = ''; mails.length = 0; bestanden = {}
  t = {
    vesting_certificaten: [], email_messages: [], vesting_registraties: [{ id: ID, bewijs_pad: 'bewijs/x.pdf', bewijs_naam: 'factuur.pdf' }],
    vesting_handtekeningen: ['marco', 'bram', 'chiara'].map((v, i) => ({ onderwerp: 'inkomst', onderwerp_id: ID, inhoud_tekst: tekst, vennoot: v, naam: v, email: null, getekend_op: `2026-12-2${i}T10:00:00Z`, handtekening: PNG })),
  }
  admin = Object.assign(nepDatabank(t, { fout: (tabel, soort) => tabel === stuk && soort === 'select' && 'upstream request timeout' }), {
    storage: { from: () => ({
      upload: async (pad: string, b: Uint8Array) => { if (stuk === 'opslag') return { error: { message: 'opslag even weg' } }; bestanden[pad] = Buffer.from(b); return { error: null } },
      download: async (pad: string) => (stuk === 'opslag' || !bestanden[pad] ? { data: null, error: { message: 'opslag even weg' } } : { data: new Blob([bestanden[pad] as BlobPart]), error: null }),
      createSignedUrl: async (pad: string) => (stuk === 'link' ? { data: null, error: { message: 'opslag even weg' } } : { data: { signedUrl: `https://voorbeeld.test/${pad}` }, error: null }),
    }) },
  })
})
const bijlagen = () => mails.map((m) => m.attachments.map((a: any) => a.filename))

test('de handtekeningen niet kunnen lezen: geen certificaat en geen mail, de knop maakt het daarna volledig', async () => {
  stuk = 'vesting_handtekeningen'
  await assert.rejects(zorgVoorCertificaat(admin, data, 'inkomst', ID, { mail: true }))
  assert.deepEqual([t.vesting_certificaten.length, Object.keys(bestanden).length, mails.length], [0, 0, 0])

  stuk = ''
  const rij = await zorgVoorCertificaat(admin, data, 'inkomst', ID, { mail: true })
  assert.deepEqual([rij?.mail_status, Object.keys(bestanden)], ['verstuurd', [`certificaten/${rij?.nummer}.pdf`]])
  assert.deepEqual(bijlagen(), [[`vestingcertificaat-${rij?.nummer}.pdf`, 'factuur.pdf']])
  assert.equal((mails[0].text.match(/^- /gm) ?? []).length, 3)
})

test('minder dan drie handtekeningen op deze cijfers: er komt geen certificaat', async () => {
  t.vesting_handtekeningen.pop()
  await assert.rejects(zorgVoorCertificaat(admin, data, 'inkomst', ID, { mail: true }), /drie handtekeningen/)
  assert.deepEqual([t.vesting_certificaten.length, mails.length], [0, 0])
})

test('de archiefmail vertrekt enkel met het certificaat en het bewijsstuk erbij', async () => {
  // Het opladen mislukte: het certificaat staat er zonder pdf. "Opnieuw versturen" maakt die eerst.
  stuk = 'opslag'
  await assert.rejects(zorgVoorCertificaat(admin, data, 'inkomst', ID, { mail: true }))
  const zonderPdf = { ...t.vesting_certificaten[0], pdf_pad: null, mail_status: 'wacht' }
  await assert.rejects(mailCertificaat(admin, zonderPdf as any, data.vennoten))
  for (stuk of ['vesting_registraties', 'link']) await assert.rejects(mailCertificaat(admin, zonderPdf as any, data.vennoten))
  assert.equal(mails.length, 0)
  assert.equal(t.vesting_certificaten[0].mail_status, undefined)

  stuk = ''
  const na = await mailCertificaat(admin, zonderPdf as any, data.vennoten)
  assert.equal(na.mail_status, 'verstuurd')
  assert.deepEqual(bijlagen(), [[`vestingcertificaat-${na.nummer}.pdf`, 'factuur.pdf']])
})
