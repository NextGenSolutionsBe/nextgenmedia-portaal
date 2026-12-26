// De agendaroutes: het scherm krijgt nooit een lege lijst die het daarna bewaart omdat een lezing even mislukte,
// en wat niet bewaard werd, meldt de app.
// Uitvoeren: npx tsx --test tests/agenda-route-leesfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { BRAM, CHIARA, LIJST, MARCO, U, dag, wereld, type Db, type Rij } from './hulp-taken'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

console.error = () => {}
const IK = { userId: U(11), naam: 'Bram R', email: null, isAdmin: true, rol: 'admin' }
const M = Module as any, vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (/instellingen\/laden(\.ts)?$/.test(req)) return { ...vorige.call(this, req, parent, isMain), magIk: async () => IK, leesPersoon: async () => IK }
  if (/bedrijven\/afscherming-server(\.ts)?$/.test(req)) return { ...vorige.call(this, req, parent, isMain), klantenVoor: async () => null, magKaartZien: async () => true }
  return vorige.call(this, req, parent, isMain)
}
const { NextRequest } = require('next/server') as typeof import('next/server')
const agenda = require('../app/api/admin/agenda/route') as typeof import('../app/api/admin/agenda/route')
const team = require('../app/api/admin/agenda/team/route') as typeof import('../app/api/admin/agenda/team/route')

const STORING = 'Timed out acquiring connection from connection pool.'
const TAAK = U(70), SUB = U(71), DOC = U(80), SHOOT = U(85), VOORSTEL = U(90), KAART = U(95), VANDAAG = `${dag(0)}T10:00:00.000Z`
const adres = (naam: string) => [naam, 'voorbeeld.test'].join('@')
/** Een lezing van deze tabel (met deze kolommen) mislukt. */
let stuk: ((tabel: string, kolommen: string) => boolean) | null = null
const maak = (extra: Record<string, Rij[]> = {}): Db & any => {
  const taak = (id: string, x: Rij = {}): Rij => ({ id, titel: 'Montage', soort: 'taak', status: 'open', afgerond_op: null, eigenaar_id: BRAM, lijst_id: LIJST, parent_id: null, prive: false, labels: [], verwijderd_op: null, start_op: VANDAAG, eind_op: VANDAAG, deadline_op: null, heel_dag: false, updated_at: VANDAAG, ...x })
  const db = wereld({
    ag_items: [taak(TAAK), taak(SUB, { titel: 'Muziek', parent_id: TAAK })], ag_toegewezen: [{ item_id: TAAK, persoon_id: BRAM }, { item_id: SUB, persoon_id: MARCO }],
    ag_lijsten: [{ id: LIJST, naam: 'NextGenMedia', space_id: U(60), map_id: null, client_id: null, prive: false, verwijderd_op: null }], ag_spaces: [{ id: U(60), naam: 'Klanten', prive: false, verwijderd_op: null }],
    ag_delen: [{ eigenaar_id: BRAM, kijker_id: CHIARA }],
    ag_docs: [{ id: DOC, titel: 'Doc', lijst_id: LIJST, item_id: null, prive: true, eigenaar_id: BRAM, kijkers: [MARCO], verwijderd_op: null, updated_at: VANDAAG }],
    shoot_briefings: [{ id: SHOOT, client_id: null, titel: 'Reels', shoot_date: dag(0), start_time: '10:00', end_time: '12:00', location: null, locaties: [], programma: [], status: 'gepland', betrokkenen: [{ naam: 'Marco', email: adres('marco') }], created_by: null, wie_gekozen_op: VANDAAG, updated_at: VANDAAG }],
    ag_mail_voorstellen: [{ id: VOORSTEL, status: 'voorstel', titel: 'Teams overleg', start_op: VANDAAG, eind_op: VANDAAG, locatie: null, meet_url: null, beschrijving: null, organisator: null, deelnemers: [], geannuleerd: false, vervangt_item_id: null, item_id: null }],
    ...extra,
  })
  db.tabellen.ag_personen[1].email = adres('marco')
  const van = db.from.bind(db), fout = { data: null, error: { message: STORING } }
  const p: any = new Proxy({}, { get: (_o, k) => (k === 'then' ? (g: any, s: any) => Promise.resolve(fout).then(g, s) : () => p) })
  db.from = ((t: string) => {
    const q = van(t), echt = q.select.bind(q)
    q.select = (kol = '') => (stuk?.(t, kol) ? p : echt(kol))
    q.lt = q.gt = q.ilike = () => q
    return q
  }) as never
  stuk = null
  return db
}
const haal = async (vraag: string, route: { GET: (r: any) => Promise<Response> } = agenda) => { const r = await route.GET(new NextRequest(`http://x/api?${vraag}`)); return [r.status, await r.json()] as const }
const doe = async (body: Rij, route: { POST: (r: any) => Promise<Response> } = agenda) => { const r = await route.POST(new NextRequest('http://x/api', { method: 'POST', body: JSON.stringify(body) })); return [r.status, await r.json()] as const }
const PERIODE = `van=${dag(-1)}T00:00:00Z&tot=${dag(2)}T00:00:00Z`

test('niet te lezen wie erop staat: een fout, nooit een taak met niemand erop (het venster bewaart de hele lijst mensen)', async () => {
  maak()
  for (const vraag of [PERIODE, `container=lijst&id=${LIJST}`, `item=${TAAK}`]) {
    stuk = (t, kol) => t === 'ag_toegewezen' && kol === 'item_id, persoon_id'
    const [st, j] = await haal(vraag)
    assert.ok(st >= 400 && /kon niet gelezen worden/.test(j.error), `${vraag}: ${st}`)
    stuk = null
    const goed = (await haal(vraag))[1]
    assert.deepEqual((goed.item ?? goed.items.find((i: Rij) => i.id === TAAK)).toegewezen, [BRAM], vraag)
  }
})

test('shoots: zijn ze, hun klant of wie erbij is niet te lezen, dan een fout: nooit een week zonder shoots of een shoot met niemand erbij', async () => {
  const db = maak()
  Object.assign(db.tabellen.shoot_briefings[0], { client_id: U(99), titel: null }); db.tabellen.clients = [{ id: U(99), company_name: 'Voorbeeld' }]
  const shoot = async () => { const [st, j] = await haal(PERIODE); return st === 200 ? j.items.filter((i: Rij) => i.bron === 'shoot').map((i: Rij) => [i.titel, i.toegewezen]) : st }
  assert.deepEqual(await shoot(), [['Shoot Voorbeeld', [MARCO]]])
  for (const [t, k] of [['ag_personen', 'id, email, user_id'], ['shoot_briefings', ''], ['clients', 'id, company_name']] as const) {
    stuk = (tabel, kol) => tabel === t && kol.startsWith(k)
    assert.ok(Number(await shoot()) >= 400, t)
  }
})

test('met wie je deelt: niet gelezen is null en geen lege lijst (elke keuze bewaart de hele lijst)', async () => {
  maak()
  assert.deepEqual((await haal('boom=1'))[1].deelIkMet, [CHIARA])
  stuk = (t, kol) => t === 'ag_delen' && kol === 'eigenaar_id, kijker_id'
  const [st, j] = await haal('boom=1')
  assert.deepEqual([st, j.deelIkMet], [200, null])
})

test('de kaart bij een taak: niet gelezen = het veld blijft weg, "geen kaart" is null', async () => {
  maak({ opdracht_taken: [], opdrachten: [{ id: KAART, titel: 'Website', client_id: null, diensten: [], status: 'open', merk: 'nextgenmedia', bedrijf: 'nextgenmedia', verantwoordelijke: 'Bram' }] }).tabellen.opdracht_taken.push({ id: U(96), opdracht_id: KAART, ag_item_id: TAAK })
  assert.equal((await haal(`item=${TAAK}`))[1].pipeline.id, KAART)
  assert.equal((await haal(`item=${SUB}`))[1].pipeline, null)
  stuk = (t) => t === 'opdracht_taken'
  const [st, j] = await haal(`item=${TAAK}`)
  assert.deepEqual([st, 'pipeline' in j, j.item.id], [200, false, TAAK])
})

test('privé document: kan de lijst mensen niet nagekeken worden, dan blijft staan wie het ziet', async () => {
  const db = maak()
  stuk = (t, kol) => t === 'ag_personen' && kol === 'id'
  assert.ok((await doe({ actie: 'doc.wijzig', id: DOC, kijkers: [MARCO, CHIARA] }))[0] >= 400)
  assert.deepEqual(db.tabellen.ag_docs[0].kijkers, [MARCO])
  stuk = null
  assert.equal((await doe({ actie: 'doc.wijzig', id: DOC, kijkers: [MARCO, CHIARA] }))[0], 200)
  assert.deepEqual(db.tabellen.ag_docs[0].kijkers, [MARCO, CHIARA])
})

test('uitnodiging ingepland, maar de band met de mail niet bewaard: je hoort dat de app een latere annulering niet herkent', async () => {
  const db = maak()
  let keer = 0
  db.fout = ((t: string, s: string) => (t === 'ag_mail_voorstellen' && s === 'update' && ++keer === 2 ? STORING : undefined)) as never
  const [st, j] = await doe({ actie: 'mail.plan', id: VOORSTEL })
  assert.deepEqual([st, j.ok, db.tabellen.ag_items.some((i: Rij) => i.id === j.id)], [200, true, true])
  assert.match(j.waarschuwing, /latere wijziging of annulering per mail/)
  const heel = maak()
  const goed = (await doe({ actie: 'mail.plan', id: VOORSTEL }))[1]
  assert.deepEqual([goed.waarschuwing, heel.tabellen.ag_mail_voorstellen[0].item_id], [undefined, goed.id])
})

test('uitnodiging niet ingepland: het voorstel staat weer open, of je hoort dat je de meeting zelf moet zetten', async () => {
  for (const ookTerugNiet of [false, true]) {
    const db = maak()
    let keer = 0
    db.fout = ((t: string, s: string) => ((t === 'ag_items' && s === 'insert') || (ookTerugNiet && t === 'ag_mail_voorstellen' && s === 'update' && ++keer === 2) ? STORING : undefined)) as never
    const [st, j] = await doe({ actie: 'mail.plan', id: VOORSTEL })
    assert.ok(st >= 400 && !j.ok)
    assert.deepEqual([db.tabellen.ag_mail_voorstellen[0].status, /Zet de meeting zelf/.test(j.error)], ookTerugNiet ? ['ingepland', true] : ['voorstel', false])
  }
})

test('uitnodiging inplannen: weigert de databank al de eerste stap, dan is dat "lukte niet" en niet "al behandeld"', async () => {
  const db = maak()
  db.fout = ((t: string, s: string) => (t === 'ag_mail_voorstellen' && s === 'update' ? STORING : undefined)) as never
  const [st, j] = await doe({ actie: 'mail.plan', id: VOORSTEL })
  assert.ok(st >= 400 && /lukte niet/.test(j.error), `${st} ${j.error}`)
  assert.deepEqual([db.tabellen.ag_mail_voorstellen[0].status, db.tabellen.ag_items.length], ['voorstel', 2])
  db.fout = null
  assert.equal((await doe({ actie: 'mail.plan', id: VOORSTEL }))[0], 200)
  assert.match((await doe({ actie: 'mail.plan', id: VOORSTEL }))[1].error, /al behandeld/)
})

test('dupliceren: een subtaak die niet bewaard raakt, geeft een fout en geen kopie waar iets aan ontbreekt', async () => {
  for (const [tabel, welke] of [['ag_items', 2], ['ag_toegewezen', 2]] as const) {
    const db = maak()
    let keer = 0
    db.fout = ((t: string, s: string) => (t === tabel && s === 'insert' && ++keer === welke ? STORING : undefined)) as never
    const [st, j] = await doe({ actie: 'item.dupliceer', id: TAAK })
    assert.ok(st >= 400 && !j.ok, `${tabel}: ${st}`)
    assert.ok(db.tabellen.ag_items.slice(2).every((i: Rij) => i.verwijderd_op), tabel)
    assert.deepEqual(db.tabellen.ag_items.slice(0, 2).map((i: Rij) => i.verwijderd_op), [null, null])
  }
  const db = maak()
  const [, j] = await doe({ actie: 'item.dupliceer', id: TAAK })
  assert.deepEqual([j.subtaken, db.tabellen.ag_toegewezen.slice(2).map((r: Rij) => r.persoon_id), db.tabellen.ag_items.some((i: Rij) => i.verwijderd_op)], [1, [BRAM, MARCO], false])
})

test('beschikbaarheid en abonnement: niet gelezen of niet ingetrokken = een fout', async () => {
  const db = maak({ ag_beschikbaarheid: [{ persoon_id: BRAM, weekdag: 1, van: '09:00', tot: '17:00' }], ag_ical_links: [{ id: U(75), persoon_id: BRAM, team: false, token_hash: 'x', ingetrokken_op: null }] })
  stuk = (t) => t === 'ag_beschikbaarheid'
  const [st, j] = await haal('beschikbaarheid=1', team)
  assert.ok(st >= 400 && /kon niet gelezen worden/.test(j.error))
  stuk = null
  assert.equal((await haal('beschikbaarheid=1', team))[1].beschikbaarheid.length, 1)
  stuk = (t) => t === 'ag_ical_links'
  assert.ok((await haal('ical=1', team))[0] >= 400)
  stuk = null
  assert.equal((await haal('ical=1', team))[1].links.length, 1)
  db.fout = ((t: string, s: string) => (t === 'ag_ical_links' && s === 'update' ? STORING : undefined)) as never
  for (const actie of ['ical.intrekken', 'ical.nieuw']) {
    const [s, r] = await doe({ actie }, team)
    assert.ok(s >= 400 && !r.ok && !/connection/.test(r.error), actie)
  }
  assert.deepEqual(db.tabellen.ag_ical_links.map((l: Rij) => l.ingetrokken_op), [null])
})

test('de mappen: iets wat geen scherm nog toont (de oude koppeling met ClickUp) houdt de agenda niet tegen', async () => {
  maak()
  stuk = (t) => t === 'ag_clickup_bronnen'
  const [st, j] = await haal('boom=1')
  assert.equal(st, 200, j.error)
  assert.deepEqual(j.lijsten.map((l: Rij) => l.id), [LIJST])
  // De klanten en hun kleuren wel: anders staan taken zonder klant of in de verkeerde kleur.
  for (const tabel of ['clients', 'ag_klant_kleuren']) { stuk = (t) => t === tabel; assert.ok((await haal('boom=1'))[0] >= 400, tabel) }
})

test('terugzetten uit de prullenbak: staat er intussen al een nieuwe taak voor hetzelfde, dan zegt de app dat', async () => {
  const ref = `facturen:${dag(0)}:${BRAM}`, db = maak()
  Object.assign(db.tabellen.ag_items[0], { bron_ref: ref, verwijderd_op: VANDAAG })
  db.tabellen.ag_items.push({ ...db.tabellen.ag_items[0], id: U(72), verwijderd_op: null })
  db.tabellen.ag_toegewezen.push({ item_id: U(72), persoon_id: BRAM })
  // Zoals de unieke index: één taak per bron die niet in de prullenbak zit.
  const van = db.from.bind(db)
  db.from = ((t: string) => {
    const q = van(t), echt = q.update.bind(q)
    q.update = (d: Rij) => {
      const rest = echt(d)
      if (t !== 'ag_items' || d.verwijderd_op !== null) return rest
      return { eq: (_k: string, id: string) => {
        const r = db.tabellen.ag_items.find((x: Rij) => x.id === id)
        const dubbel = db.tabellen.ag_items.some((x: Rij) => x.id !== id && x.bron_ref && x.bron_ref === r.bron_ref && !x.verwijderd_op)
        return dubbel ? Promise.resolve({ error: { code: '23505', message: 'duplicate key value violates unique constraint "ag_items_bron_ref_uniek"' } }) : rest.eq('id', id)
      } }
    }
    return q
  }) as never
  const [st, j] = await doe({ actie: 'item.herstel', id: TAAK })
  assert.deepEqual([st >= 400, j.error, db.tabellen.ag_items[0].verwijderd_op], [true, 'Hiervoor staat er al een nieuwe taak in de agenda.', VANDAAG])
  // Is die nieuwe er niet, dan komt ze gewoon terug.
  db.tabellen.ag_items.pop()
  assert.equal((await doe({ actie: 'item.herstel', id: TAAK }))[0], 200)
  assert.equal(db.tabellen.ag_items[0].verwijderd_op, null)
})
