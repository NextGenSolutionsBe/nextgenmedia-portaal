// Bestanden van een klant terwijl de databank of de opslag hapert: is de map even niet te lezen, dan zegt de app dat het
// niet lukte en blijft het bestand staan. En "verwijderd" enkel als het bestand ook echt uit de opslag is.
// Uitvoeren: npx tsx --test tests/klantuploads-storing.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nepDatabank } from './hulp-nepdatabank'
import Module from 'module'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const KLANT = ID(1), MAP = ID(2), NAAM = `${ID(3)}.jpg`, PAD = `${KLANT}/${NAAM}`

let bank: any, weg: string[] = [], opslagFout = ''
const M = Module as any, vorige = M._load
const NEP: Record<string, any> = {
  '@/lib/supabase/server': {
    createAdminSupabaseClient: () => bank, requireStaff: async () => ({ id: 'u', email: null, user_metadata: { full_name: 'Team' } }), signedUrlMap: async () => new Map(),
    insertResilient: async (a: any, tabel: string, rij: any) => a.from(tabel).insert(rij).select('*').single(),
  },
  '@/lib/portal-auth': { requirePortalPermission: async () => ({ ok: true, session: { clientId: KLANT, userId: 'u', name: 'An', email: null } }), logPortalAction: async () => undefined },
  '@/lib/bedrijven/afscherming-server': { vastVoor: async () => null, klantenVoor: async () => new Set(), magKlantZien: async () => true },
  '@/lib/audit': { logAudit: async () => undefined, requestMeta: () => ({ ip: null, userAgent: null }) },
}
M._load = function (req: string, parent: unknown, isMain: boolean) {
  return req in NEP ? NEP[req] : vorige.call(this, req, parent, isMain)
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const klantapp = require('../app/api/portal/uploads/route') as typeof import('../app/api/portal/uploads/route')
const team = require('../app/api/admin/uploads/route') as typeof import('../app/api/admin/uploads/route')

beforeEach(() => {
  weg = []; opslagFout = ''; console.error = () => {}
  bank = nepDatabank({ clients: [{ id: KLANT }], client_uploads: [], client_upload_folders: [{ id: MAP, client_id: KLANT }] })
  bank.storage = { from: () => ({ list: async () => (opslagFout ? { data: null, error: { message: opslagFout } } : { data: [{ name: NAAM, metadata: { size: 10 } }], error: null }), remove: async (p: string[]) => { if (opslagFout) return { error: { message: opslagFout } }; weg.push(...p); return { error: null } } }) }
})

for (const [wie, route] of [['klantapp', klantapp], ['team', team]] as const) {
  test(`${wie}: bestand in een map die even niet te lezen is`, async () => {
    const bevestig = async (map: string) => {
      const r = await route.POST(new NextRequest('http://app.test/api', { method: 'POST', body: JSON.stringify({ client_id: KLANT, pad: PAD, titel: 'Foto', bestandsnaam: 'foto.jpg', mimetype: 'image/jpeg', map_id: map }) }))
      return { status: r.status, fout: (await r.json()).error as string | undefined }
    }
    bank.fout = (t: string) => (t === 'client_upload_folders' ? 'canceling statement due to statement timeout' : undefined)
    const r = await bevestig(MAP)
    assert.equal(r.status, 400)
    assert.doesNotMatch(r.fout ?? '', /map bestaat niet/)
    assert.deepEqual([weg, bank.tabellen.client_uploads.length], [[], 0])
    // Een map die er echt niet is (of van iemand anders): zoals vroeger geweigerd, zonder weesbestand.
    bank.fout = null
    assert.match((await bevestig(ID(9))).fout ?? '', /map bestaat niet/)
    assert.deepEqual([weg, bank.tabellen.client_uploads.length], [[PAD], 0])
    assert.equal((await bevestig(MAP)).status, 200)
    assert.equal(bank.tabellen.client_uploads[0].map_id, MAP)
  })

  test(`${wie}: is de opslag even niet na te kijken, dan zegt de app niet dat het bestand niet aankwam`, async () => {
    opslagFout = 'The connection to the database timed out'
    const r = await route.POST(new NextRequest('http://app.test/api', { method: 'POST', body: JSON.stringify({ client_id: KLANT, pad: PAD, titel: 'Foto', bestandsnaam: 'foto.jpg', mimetype: 'image/jpeg' }) }))
    assert.ok(r.status >= 400)
    assert.doesNotMatch((await r.json()).error, /niet aangekomen/)
    assert.deepEqual([weg, bank.tabellen.client_uploads.length], [[], 0])
  })

  test(`${wie}: bestand verwijderen terwijl de opslag weigert`, async () => {
    bank.tabellen.client_uploads = [{ id: ID(4), client_id: KLANT, bestandspad: PAD, titel: 'Foto', status: 'nieuw' }]
    const verwijder = async () => (await route.DELETE(new NextRequest(`http://app.test/api?id=${ID(4)}`, { method: 'DELETE' }))).status
    opslagFout = 'The connection to the database timed out'
    assert.deepEqual([await verwijder(), weg, bank.tabellen.client_uploads.length], [500, [], 1])
    opslagFout = ''
    assert.deepEqual([await verwijder(), weg, bank.tabellen.client_uploads.length], [200, [PAD], 0])
  })
}
