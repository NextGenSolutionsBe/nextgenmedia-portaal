/**
 * Maandenlang willekeurig uren noteren, aanpassen en weghalen, facturen versturen, samenvoegen en annuleren, en na elke stap
 * nakijken of alles nog klopt: elk uur staat op precies één factuur, een factuur is de som van haar uren, wat verstuurd is
 * verandert nooit meer, en de klant ziet in de klantapp hetzelfde bedrag als op zijn facturen.
 * Draaien: npx tsx --test tests/uren-willekeurig.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { metKolommen } from './hulp-factuurroutes'
import { test } from 'node:test'
import assert from 'node:assert/strict'
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
const { syncUrenFacturen, handUren, wijzigUren, haalUrenWeg, urenVerslag } = require('../lib/uitvoering/tijd-server') as typeof import('../lib/uitvoering/tijd-server')
const { klantUrenVoorApp } = require('../lib/klanten/solutions-server') as typeof import('../lib/klanten/solutions-server')

const KLANT = '33333333-3333-4333-8333-333333333333', KAARTEN = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
const JAN = { userId: 'jan', email: null, naam: 'Jan Voorbeeld', zaakvoerder: true }, PIET = { userId: 'piet', email: null, naam: 'Piet Proef', zaakvoerder: true }
const dobbel = (zaad: number) => () => { zaad = (zaad + 0x6d2b79f5) | 0; let t = Math.imul(zaad ^ (zaad >>> 15), 1 | zaad); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const rond2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const terug = (dag: string, n: number) => new Date(Date.parse(`${dag}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10)

for (let zaad = 1; zaad <= 12; zaad++) {
  test(`verloop ${zaad}: elk uur op precies één factuur, en nooit iets aan een verstuurde factuur`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-05T09:00:00Z') })
    const r = dobbel(zaad), kies = <T,>(xs: T[]): T | undefined => xs[Math.floor(r() * xs.length)]
    const db = metKolommen(nepDatabank({
      uitvoering_kaarten: KAARTEN.map((id, i) => ({ id, titel: i ? 'Koppeling' : 'Software', klant_naam: 'Voorbeeld', bedrijf: 'nextgensolutions', client_id: KLANT, contract_id: null, opdracht_id: null, wie: [], facturatie_soort: 'uren', uurtarief: i ? 86.88 : 95, projectwaarde: null })),
      clients: [{ id: KLANT }], personeel: [], project_uren: [], invoices: [], project_facturen: [], invoice_lines: [], factuur_links: [], factuur_peppol: [], invoice_wijzigingen: [], uitvoering_notities: [],
    })) as any
    const T = db.tabellen as Record<string, Rij[]>
    const uren = () => T.project_uren.filter((u) => !u.verwijderd_op)
    const items = () => T.invoices.filter((f) => String(f.voorstel_sleutel ?? '').startsWith('uren:'))
    const vanItem = (id: string) => T.invoice_lines.filter((l) => l.invoice_id === id)
    const hoofdVan = (f: Rij) => (f.gebundeld_in ? T.invoices.find((x) => x.id === f.gebundeld_in)! : f)
    const leeft = (f: Rij) => (f.gebundeld_in ? hoofdVan(f).status !== 'geannuleerd' : f.status !== 'geannuleerd')
    const weg = (f: Rij) => ['verstuurd', 'betaald'].includes(hoofdVan(f).status)
    const foto = (f: Rij) => JSON.stringify([f.status, f.amount_excl, vanItem(f.id).map((l) => [l.artikel, l.aantal, l.prijs_excl]), uren().filter((u) => u.factuur_id === f.id).map((u) => [u.id, u.datum, u.minuten]).sort()])
    /** Hoe elke verstuurde factuur eruitzag op het moment dat ze vertrok. */
    const vertrok = new Map<string, string>()
    let gedaan = ''

    const kijkNa = async () => {
      for (const f of items()) {
        const eigen = uren().filter((u) => u.factuur_id === f.id)
        if (vertrok.has(f.id)) { assert.equal(foto(f), vertrok.get(f.id), `verstuurde factuur veranderd na: ${gedaan}`); continue }
        if (!leeft(f) || f.gebundeld_in) continue
        const perDag = new Map<string, number>()
        for (const u of eigen) perDag.set(`${u.datum} ${u.wie_naam}`, (perDag.get(`${u.datum} ${u.wie_naam}`) ?? 0) + u.minuten)
        const tarief = T.uitvoering_kaarten.find((k) => k.id === String(f.voorstel_sleutel).split(':')[1])!.uurtarief
        const hoort = rond2([...perDag.values()].reduce((s, m) => s + rond2(rond2(m / 60) * tarief), 0))
        assert.equal(f.amount_excl, hoort, `bedrag van ${f.voorstel_sleutel} na: ${gedaan}`)
        assert.equal(rond2(vanItem(f.id).reduce((s, l) => s + rond2(l.aantal * l.prijs_excl), 0)), hoort, `regels van ${f.voorstel_sleutel} na: ${gedaan}`)
        assert.equal((await urenVerslag(db, f.id))?.minuten ?? 0, eigen.reduce((s, u) => s + u.minuten, 0), `urenverslag van ${f.voorstel_sleutel} na: ${gedaan}`)
      }
      for (const u of uren()) {
        const f = items().find((x) => x.id === u.factuur_id)
        if (u.factureerbaar && u.minuten > 0) {
          assert.ok(f && leeft(f), `uur ${u.datum} (${u.minuten} min) staat op geen enkele factuur na: ${gedaan}`)
          assert.equal(String(f.voorstel_sleutel).split(':')[1], u.kaart_id, `uur op de factuur van een ander project na: ${gedaan}`)
        } else if (f && leeft(f)) assert.ok(vertrok.has(f.id), `niet te factureren uur op ${f.voorstel_sleutel} na: ${gedaan}`)
      }
      // De klant: wat hij over alle maanden samen verschuldigd is, is de som van zijn facturen met uren.
      const app = await klantUrenVoorApp(db, KLANT)
      const facturen = rond2(items().filter(leeft).reduce((s, f) => s + Number(f.amount_excl), 0))
      assert.equal(rond2((app?.maanden ?? []).reduce((s, m) => s + (m.bedrag ?? 0), 0)), facturen, `klantapp na: ${gedaan}`)
    }

    for (let stap = 0; stap < 90; stap++) {
      t.mock.timers.setTime(Date.now() + Math.floor(r() * 3.5 * 86_400_000) + 60_000)
      const kaart = kies(KAARTEN)!, wie = r() < 0.5 ? JAN : PIET, lot = r(), dag = vandaag()
      // Een factuur van een maand die nog moet komen, verstuurt of verzet niemand.
      const open = items().filter((f) => f.status === 'te_versturen' && String(f.voorstel_sleutel).split(':')[2] <= dag.slice(0, 7))
      const mis = (e: unknown) => { assert.match(String((e as Error).message), /liggen vast|terug apart|toekomst|datum/, `${gedaan}`) }
      if (lot < 0.5) { gedaan = 'uren erbij'; await handUren(db, kaart, { datum: terug(dag, Math.floor(r() * 45)), duur: `${5 + Math.floor(r() * 560)}min`, notitie: 'werk', factureerbaar: r() < 0.9 }, wie).catch(mis) }
      else if (lot < 0.62) { const u = kies(uren()); gedaan = 'uren aangepast'; if (u) await wijzigUren(db, u.id, { duur: `${5 + Math.floor(r() * 300)}min`, ...(r() < 0.4 ? { datum: terug(dag, Math.floor(r() * 60)) } : {}), ...(r() < 0.2 ? { factureerbaar: !u.factureerbaar } : {}) }, wie).catch(mis) }
      else if (lot < 0.7) { const u = kies(uren()); gedaan = 'uren weggehaald'; if (u) await haalUrenWeg(db, u.id, wie).catch(mis) }
      else if (lot < 0.82) { const f = kies(open); gedaan = 'factuur verstuurd'; if (f) Object.assign(f, { status: 'verstuurd', sent_at: new Date().toISOString(), extern_factuurnummer: `2027-${stap}`, updated_at: db.tijd() }) }
      else if (lot < 0.86) { const f = kies(open); gedaan = 'factuur geannuleerd'; if (f) Object.assign(f, { status: 'geannuleerd', cancelled_at: new Date().toISOString(), updated_at: db.tijd() }) }
      else if (lot < 0.93) {
        const f = kies(open); gedaan = 'samengevoegd'
        if (f) {
          const id = `99999999-0000-4000-8000-${String(stap).padStart(12, '0')}`
          T.invoices.push({ id, voorstel_sleutel: null, status: 'te_versturen', cancelled_at: null, gebundeld_in: null, amount_excl: Number(f.amount_excl) + 100, client_id: KLANT, contract_id: null, updated_at: db.tijd() })
          for (const l of vanItem(f.id)) T.invoice_lines.push({ ...l, id: `${l.id}-${stap}`, invoice_id: id, gebundeld_uit: f.id })
          Object.assign(f, { gebundeld_vorige_status: f.status, status: 'geannuleerd', gebundeld_in: id, updated_at: db.tijd() })
        }
      } else { const h = kies(T.invoices.filter((x) => !x.voorstel_sleutel && x.status === 'te_versturen')); gedaan = 'samengevoegde factuur verstuurd'; if (h) Object.assign(h, { status: 'verstuurd', sent_at: new Date().toISOString(), extern_factuurnummer: `2027-H${stap}`, updated_at: db.tijd() }) }
      for (const f of items()) if (leeft(f) && weg(f) && !vertrok.has(f.id)) vertrok.set(f.id, foto(f))
      t.mock.timers.setTime(Date.now() + 60_000) // de planner komt later langs
      for (const k of KAARTEN) await syncUrenFacturen(db, k, 'Planner')
      await kijkNa()
    }
    assert.ok(vertrok.size >= 3, 'er vertrokken facturen in deze proef')
  })
}
