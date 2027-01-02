// Gebruikers van een klant: maak je een naam, telefoon of rol leeg, dan is die na Opslaan ook echt weg.
// Het echte scherm tegen de echte route. Uitvoeren: npx tsx --test tests/subaccount-leegmaken.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nep, open, meldingen, server } from './hulp-scherm'
import { nepDatabank } from './hulp-nep-databank'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h } from 'react'

const rij: any = { id: 'u1', client_id: 'k1', auth_user_id: null, name: 'Jan Voorbeeld', email: ['jan', 'voorbeeld.test'].join('@'), phone: '0470 00 00 00', role_label: 'Marketing', active: true, permissions: {} }
const db = nepDatabank({ client_users: [rij] })
Object.assign(nep, {
  'server-only': {}, 'next/cache': { revalidatePath() {} },
  '@/lib/supabase/server': { requireAdmin: async () => ({ id: 'a1', email: null }), createAdminSupabaseClient: () => db },
  '@/lib/audit': { logAudit: async () => {}, requestMeta: () => ({}) },
  '@/lib/twofa/server': { uitloggenNaNieuwAdres: async () => undefined },
})
const { NextRequest } = require('next/server') as typeof import('next/server')
const { PATCH } = require('../app/api/admin/clients/[id]/users/[userId]/route') as typeof import('../app/api/admin/clients/[id]/users/[userId]/route')
const { ClientUsers } = require('../app/admin/clients/[id]/client-users') as typeof import('../app/admin/clients/[id]/client-users')
server.antwoord = async ({ url, body }) => (body
  ? (await PATCH(new NextRequest(`https://app.test${url}`, { method: 'PATCH', body: JSON.stringify(body) }), { params: Promise.resolve({ id: 'k1', userId: 'u1' }) })).json()
  : { users: [{ ...rij }] })

test('naam, telefoon en rol leegmaken wist ze, de rest blijft zoals het was', async () => {
  const s = await open(h(ClientUsers, { clientId: 'k1', clientName: 'Voorbeeld' }))
  const email = rij.email
  await s.klik('Bewerk')
  for (const veld of ['Naam', 'Telefoon', 'Rol']) await s.typ(veld, '')
  await s.klik('Opslaan')
  assert.deepEqual([rij.name, rij.phone, rij.role_label, rij.email, rij.active], [null, null, null, email, true])
  assert.deepEqual(meldingen, ['Opgeslagen'])
  // Invullen gaat zoals altijd.
  await s.klik('Bewerk')
  await s.typ('Telefoon', '011 00 00 00')
  await s.klik('Opslaan')
  assert.deepEqual([rij.name, rij.phone], [null, '011 00 00 00'])
})
