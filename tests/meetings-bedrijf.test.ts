// Wie aan één bedrijf vastzit, ziet en koppelt in de Meeting Inplanner en het
// sparrapport enkel wat bij dat bedrijf hoort. De echte routes, met een databank
// in het geheugen (tests/hulp-meetings-nep.ts) en een nagebootste login.
//
//   npx tsx tests/meetings-bedrijf.test.ts

import { tabellen, nepDb } from './hulp-meetings-nep'
import assert from 'node:assert/strict'
import Module from 'module'
import React from 'react'
import { NextRequest } from 'next/server'

const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')
const ik = { id: 'u-solutions', email: adres('sol') }
let vast: string | null = 'nextgensolutions'

// React.cache bestaat enkel in de server van Next. Hier niets onthouden: de login wisselt per test.
;(React as unknown as { cache: unknown }).cache = (f: unknown) => f
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => nepDb, requireStaff: async () => ik, getSessionUser: async () => ik }
  if (req === '@/lib/bedrijven/weergave' || req === './weergave') return { vastBedrijfVan: async () => vast, leesBedrijfFilter: async () => vast ?? 'alles' }
  if (req === '@/lib/meetings/rechten') {
    const alles = { bekijken: true, toevoegen: true, aanpassen: true }
    return { plannerRechten: async () => ({ persoon: { userId: ik.id, email: ik.email, naam: 'Sol' }, meetings: alles, verkoop: { bekijken: false, toevoegen: false, aanpassen: false } }), magMeeting: () => true }
  }
  if (req === '@/lib/audit') return { logAudit: async () => null, requestMeta: () => ({ ip: null, userAgent: null }) }
  return vorige.call(this, req, parent, isMain)
}
;(Object.getPrototypeOf(nepDb.from('klant_meetings')) as { range: unknown }).range = function () { return this }

let n = 0
const test = async (naam: string, fn: () => Promise<void>) => { await fn(); n++; console.log(`  ✓ ${naam}`) }

const KLANT_M = 'c0000000-0000-4000-8000-00000000000a', KLANT_S = 'c0000000-0000-4000-8000-00000000000b', KLANT_VRIJ = 'c0000000-0000-4000-8000-00000000000c'
const KAART_M = 'd0000000-0000-4000-8000-00000000000a', KAART_S = 'd0000000-0000-4000-8000-00000000000b'
const WF = 'e0000000-0000-4000-8000-00000000000a', PROJ = 'e0000000-0000-4000-8000-00000000000b'
const RAPPORT = 'e0000000-0000-4000-8000-00000000000c'
tabellen.clients = [{ id: KLANT_M, company_name: 'Media' }, { id: KLANT_S, company_name: 'Solutions' }, { id: KLANT_VRIJ, company_name: 'Vrij' }]
tabellen.opdrachten = [
  { id: KAART_M, titel: 'M', client_id: KLANT_M, bedrijf: 'nextgenmedia', merk: 'nextgenmedia', diensten: [], status: 'open' },
  { id: KAART_S, titel: 'S', client_id: KLANT_S, bedrijf: 'nextgensolutions', merk: 'nextgensolutions', diensten: [], status: 'open' },
]
const start = new Date(Date.now() + 3 * 86400e3)
const m = (extra: Record<string, unknown>) => {
  const r = {
    id: crypto.randomUUID(), aanvraag_sleutel: crypto.randomUUID(), bron: 'intern', status: 'ingepland', client_id: null, klant_naam: 'X', titel: 'Overleg', beschrijving: null, tijdzone: 'Europe/Brussels',
    starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 1800e3).toISOString(), klant_ontvangers: [], deelnemers: [], herinnering_aan: false, vorm: 'online', locatie: null, met_meet: true,
    google_status: 'geannuleerd', clickup_status: 'overgeslagen', created_by: 'iemand', created_by_email: adres('iemand'), organisator_email: adres('iemand'), created_at: new Date().toISOString(), ...extra,
  }
  tabellen.klant_meetings.push(r)
  return r
}
const vraag = (pad: string, methode = 'GET', body?: unknown) => new NextRequest(`https://app.voorbeeld.test${pad}`, { method: methode, ...(body ? { body: JSON.stringify(body) } : {}) })

async function main() {
  console.log('\nMeetings per bedrijf\n')
  const lijst = await import('../app/api/admin/meetings/route')
  const een = await import('../app/api/admin/meetings/[id]/route')
  const mail = await import('../app/api/admin/meetings/[id]/mail/route')
  const spar = await import('../app/api/admin/meetings/sparrapport/route')
  const media = m({ bedrijf: 'nextgenmedia', client_id: KLANT_M, project_id: KAART_M, meeting_soort: 'sparren' })
  const solutions = m({ bedrijf: 'nextgensolutions', client_id: KLANT_S })
  const erbij = m({ bedrijf: 'nextgenmedia', deelnemers: [{ naam: null, email: ik.email }] })
  tabellen.sparrapporten = [{ id: RAPPORT, meeting_id: media.id, client_id: KLANT_M, titel: 'Rapport', status: 'concept' }]
  const p = (id: string) => ({ params: { id } }) as never

  await test('1. Een meeting van het andere bedrijf openen, aanpassen of mailen: niet gevonden', async () => {
    for (const route of [een, mail]) {
      assert.equal((await route.GET(vraag('/x'), p(media.id))).status, 404)
      assert.equal((await route.PATCH(vraag('/x', 'PATCH', { actie: 'annuleer' }), p(media.id))).status, 404)
    }
    assert.equal(media.status, 'ingepland')
  })

  await test('2. De eigen meetings, en waar je zelf bij bent, blijven gewoon werken; zonder vast bedrijf alles', async () => {
    assert.equal((await een.GET(vraag('/x'), p(solutions.id))).status, 200)
    assert.equal((await een.GET(vraag('/x'), p(erbij.id))).status, 200)
    assert.equal((await mail.GET(vraag('/x'), p(solutions.id))).status, 200)
    vast = null
    assert.equal((await een.GET(vraag('/x'), p(media.id))).status, 200)
    vast = 'nextgensolutions'
  })

  await test('3. Sparrapport: enkel bij een meeting of klant die je ziet', async () => {
    for (const q of [`meeting=${media.id}`, `klant=${KLANT_M}`, `mail=${RAPPORT}`, `pdf=${RAPPORT}`, 'meeting=geen-id']) {
      assert.equal((await spar.GET(vraag(`/x?${q}`))).status, 404, q)
    }
    for (const b of [{ actie: 'soort', meeting: media.id, soort: null }, { actie: 'bewaar', meeting: media.id }, { actie: 'bevestig', rapport: RAPPORT }, { actie: 'heropen', rapport: RAPPORT, meeting: solutions.id }]) {
      assert.equal((await spar.PATCH(vraag('/x', 'PATCH', b))).status, 404, b.actie)
    }
    assert.equal((media as Record<string, unknown>).meeting_soort, 'sparren')
    assert.notEqual((await spar.GET(vraag(`/x?klant=${KLANT_S}`))).status, 404)
    vast = null
    assert.equal((await spar.GET(vraag(`/x?meeting=${media.id}`))).status, 200)
    vast = 'nextgensolutions'
  })

  const nieuw = (extra: Record<string, unknown>) => lijst.POST(vraag('/x', 'POST', {
    aanvraag_sleutel: crypto.randomUUID(), titel: 'Overleg', dag: start.toISOString().slice(0, 10), uur: '10:00', duur_minuten: 30, klant_ontvangers: [{ email: adres('ann') }], ...extra,
  })).then(async (r) => ({ status: r.status, fout: ((await r.json()) as { error?: string }).error }))

  await test('4. Inplannen met een klant, kaart, deal of workflow van het andere bedrijf kan niet', async () => {
    tabellen.ngs_deals = [{ id: PROJ, client_id: null, verwijderd_op: null }]
    tabellen.ngs_workflows = [{ id: WF, project_id: PROJ, verwijderd_op: null }]
    tabellen.ngs_projecten = [{ id: PROJ, client_id: KLANT_M }]
    assert.deepEqual(await nieuw({ client_id: KLANT_M }), { status: 404, fout: 'Klant niet gevonden.' })
    assert.deepEqual(await nieuw({ project_id: KAART_M }), { status: 404, fout: 'Project niet gevonden.' })
    // Alles in orde tot de agenda: de volgende stap vraagt de Google-agenda.
    const verder = { status: 400, fout: 'Kies de Google-agenda waarin de meeting komt.' }
    assert.deepEqual(await nieuw({ client_id: KLANT_S, project_id: KAART_S }), verder)
    assert.deepEqual(await nieuw({ client_id: KLANT_VRIJ }), verder)
    assert.deepEqual(await nieuw({ client_id: KLANT_M, ngs_workflow_id: WF }), verder, 'nazorgcall: de klant van dat project mag')
    vast = 'nextgenmedia'
    assert.equal((await nieuw({ ngs_deal_id: PROJ })).status, 404)
    assert.equal((await nieuw({ ngs_workflow_id: WF })).status, 404)
    vast = null
    assert.deepEqual(await nieuw({ client_id: KLANT_M, project_id: KAART_S }), verder)
    vast = 'nextgensolutions'
  })

  await test('5. Aanpassen: een andere klant of kaart van het andere bedrijf niet, de huidige laten staan wel', async () => {
    const wijzig = (id: string, extra: Record<string, unknown>) => een.PATCH(vraag('/x', 'PATCH', {
      actie: 'wijzig', titel: 'Overleg', dag: start.toISOString().slice(0, 10), uur: '10:00', duur_minuten: 30, klant_ontvangers: [{ email: adres('ann') }], ...extra,
    }), p(id))
    assert.equal((await wijzig(solutions.id, { client_id: KLANT_M })).status, 404)
    assert.equal((await wijzig(solutions.id, { client_id: KLANT_S, project_id: KAART_M })).status, 404)
    assert.equal(solutions.client_id, KLANT_S)
    erbij.client_id = KLANT_M as never
    assert.notEqual((await wijzig(erbij.id, { client_id: KLANT_M })).status, 404)
  })

  await test('6. Lijst: oplopend op datum, enkel het eigen bedrijf, met de laatste herinnering', async () => {
    const later = m({ bedrijf: 'nextgensolutions', starts_at: new Date(start.getTime() + 86400e3).toISOString() })
    tabellen.klant_meeting_herinneringen = [
      { id: 'h1', meeting_id: later.id, status: 'geannuleerd', created_at: '2026-01-01' }, { id: 'h2', meeting_id: later.id, status: 'gepland', created_at: '2026-01-02' },
    ]
    const r = (await (await lijst.GET(vraag('/x'))).json()) as { meetings: { id: string; starts_at: string; herinnering: { id: string } | null }[] }
    const ids = r.meetings.map((x) => x.id)
    assert.ok(ids.includes(solutions.id) && !ids.includes(media.id))
    assert.deepEqual(r.meetings.map((x) => x.starts_at), [...r.meetings.map((x) => x.starts_at)].sort())
    assert.equal(ids[ids.length - 1], later.id)
    assert.ok(r.meetings[r.meetings.length - 1].herinnering)
  })

  console.log(`\n${n} tests geslaagd\n`)
}
main().catch((e) => { console.error(e); process.exit(1) })
