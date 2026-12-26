/**
 * Wekenlang willekeurig facturen bijmaken, verzetten, versturen en annuleren, contracten tekenen, en intussen zelf in de agenda
 * taken afvinken, weghalen en aanvullen. Na elke stap klopt de agenda met Facturen: elke open factuur staat op precies één taak
 * van haar dag, wat iemand zelf afvinkte of weghaalde komt niet vanzelf terug, en wat iemand erbij typte blijft staan.
 * Draaien: npx tsx --test tests/factuur-taken-willekeurig.test.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { KLANT, KLANT2, U, wereld, wieOp, type Rij } from './hulp-taken'
import Module from 'module'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const M = Module as any, vorige = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (/instellingen\/laden(\.ts)?$/.test(req)) return { leesInstellingen: async () => ({ facturatie: { standaard_btw_pct: 21 }, organisatie: { planning_persoon: 'Chiara' } }) }
  return vorige.call(this, req, ...rest)
}
const { laadMomenten } = require('../lib/facturatie/planner') as typeof import('../lib/facturatie/planner')
const { syncFactuurTaken } = require('../lib/facturatie/factuur-taken-server') as typeof import('../lib/facturatie/factuur-taken-server')
const { isOpen, vasteId, leesRef, taakTitel, venster } = require('../lib/facturatie/factuur-taken') as typeof import('../lib/facturatie/factuur-taken')
const { plusDagen } = require('../lib/facturatie/planner-model') as typeof import('../lib/facturatie/planner-model')

const dobbel = (zaad: number) => () => { zaad = (zaad + 0x6d2b79f5) | 0; let t = Math.imul(zaad ^ (zaad >>> 15), 1 | zaad); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })

for (let zaad = 1; zaad <= 10; zaad++) {
  test(`verloop ${zaad}: de taken "Factuur sturen" volgen Facturen`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-20T09:00:00Z') })
    const r = dobbel(zaad), kies = <T,>(xs: T[]): T | undefined => xs[Math.floor(r() * xs.length)]
    let teller = 100
    const factuur = (): Rij => {
      const datum = plusDagen(vandaag(), Math.floor(r() * 40) - 6)
      return { id: U(++teller), client_id: kies([KLANT, KLANT2]), contract_id: kies([null, null, U(40), U(41)]), kind: 'client', description: `Factuur ${teller}`, invoice_month: datum.slice(0, 7), invoice_date: datum, amount_excl: 100 + teller, vat_pct: 21, amount_incl: null, status: 'te_versturen', cancelled_at: null, gebundeld_in: null, verantwoordelijke: kies(['Bram', 'Bram', 'Marco', null]) }
    }
    const reeks = (n: number) => ({ id: U(n), client_id: KLANT, description: `Reeks ${n}`, amount_excl: n, vat_pct: 21, amount_incl: null, start_month: '2026-11', end_month: '2027-03', invoice_day: 'last', active: true, payment_term_days: 30, contract_id: null, deleted_at: null })
    const db = wereld({
      contracts: [{ id: U(40), title: 'Getekend', status: 'signed' }, { id: U(41), title: 'Nog niet', status: 'sent' }],
      recurring_invoices: [reeks(50), reeks(51)], recurring_invoice_months: [], invoices: Array.from({ length: 6 }, factuur),
    })
    const T = db.tabellen as Record<string, Rij[]>
    const taken = () => T.ag_items.filter((x) => leesRef(x.bron_ref ?? ''))
    /** Wat er in een taak stond toen iemand ze afvinkte of weghaalde: dat komt niet vanzelf terug. */
    const doorMens = new Map<string, Set<string>>(), weggehaald = new Map<string, string[]>()
    const getypt = new Map<string, string[]>()
    let gedaan = '', aantal = 0

    const kijkNa = async () => {
      const { van, tot } = venster(vandaag())
      const { momenten } = await laadMomenten(db as never, van, tot, vandaag())
      const open = momenten.filter((m) => isOpen(m.status)), levend = taken().filter((x) => !x.verwijderd_op)
      assert.ok(T.ag_items.length >= aantal, `een taak verdween na: ${gedaan}`); aantal = T.ag_items.length
      assert.equal(new Set(levend.map((x) => x.bron_ref)).size, levend.length, `twee taken voor dezelfde dag en persoon na: ${gedaan}`)
      for (const x of levend) {
        const { datum, persoonId } = leesRef(x.bron_ref)!, naam = persoonId ? String(T.ag_personen.find((p) => p.id === persoonId)!.naam) : null
        const eigen = open.filter((m) => m.datum === datum && (naam ? naam.startsWith(m.verantwoordelijke ?? '?') : !m.verantwoordelijke))
        for (const regel of getypt.get(x.id) ?? []) assert.ok(String(x.beschrijving).includes(regel), `getypte tekst weg na: ${gedaan}`)
        if (datum < van || datum > tot) continue
        if (x.status !== 'klaar') {
          assert.ok(eigen.length > 0, `open taak zonder factuur (${x.bron_ref}) na: ${gedaan}`)
          assert.equal(x.titel, taakTitel({ open: [...eigen].sort((a, b) => a.klant.localeCompare(b.klant, 'nl') || a.id.localeCompare(b.id)) }), `titel van ${x.bron_ref} na: ${gedaan}`)
          assert.deepEqual([...(x.velden.facturen.open as string[])].sort(), eigen.map(vasteId).sort(), `inhoud van ${x.bron_ref} na: ${gedaan}`)
          assert.deepEqual(wieOp(db, x.id), naam ? [naam.split(' ')[0]] : [])
        } else for (const m of eigen) assert.ok(doorMens.get(x.bron_ref)?.has(vasteId(m)), `${m.id} open, maar de taak van ${datum} is af na: ${gedaan}`)
      }
      for (const m of open) {
        const naam = m.verantwoordelijke, persoon = naam ? T.ag_personen.find((p) => String(p.naam).startsWith(naam))!.id : 'niemand'
        const ref = `facturen:${m.datum}:${persoon}`
        if (!levend.some((x) => x.bron_ref === ref)) assert.ok(doorMens.get(ref)?.has(vasteId(m)), `${m.id} (${m.datum}) staat op geen enkele taak na: ${gedaan}`)
      }
    }
    /** Tot er niets meer verandert, zoals de planner elk kwartier. */
    const planner = async () => {
      for (let i = 0; i < 4; i++) {
        t.mock.timers.setTime(Date.now() + 1000)
        const voor = db.schrijf.length, stond = new Map(taken().filter((k) => !k.verwijderd_op).map((k) => [k.bron_ref as string, { ...k }]))
        await syncFactuurTaken(db as never)
        // Wat iemand zelf afvinkte of weghaalde, gaat enkel terug open als er een factuur bijkwam.
        for (const k of taken().filter((n) => !n.verwijderd_op && n.status !== 'klaar')) {
          const oud = stond.get(k.bron_ref), was: string[] | null = oud ? (oud.status === 'klaar' && oud.afgerond_door !== 'De app' ? oud.velden.facturen.open : null) : weggehaald.get(k.bron_ref) ?? null
          if (was) assert.ok((k.velden.facturen.open as string[]).some((id) => !was.includes(id)), `${k.bron_ref} kwam vanzelf terug na: ${gedaan}`)
        }
        if (db.schrijf.length === voor) return
      }
      assert.fail(`de planner blijft schrijven na: ${gedaan}`)
    }

    await planner(); await kijkNa()
    for (let stap = 0; stap < 110; stap++) {
      if (r() < 0.25) t.mock.timers.setTime(Date.now() + 86_400_000 * (1 + Math.floor(r() * 2)))
      const lot = r(), f = kies(T.invoices), x = kies(taken().filter((k) => !k.verwijderd_op))
      const inhoud = (k: Rij) => { const s = doorMens.get(k.bron_ref) ?? new Set<string>(); for (const id of k.velden.facturen.open) s.add(id); doorMens.set(k.bron_ref, s) }
      const nu = () => new Date().toISOString()
      if (lot < 0.2) { gedaan = 'factuur erbij'; T.invoices.push(factuur()) }
      else if (lot < 0.35) { gedaan = 'factuur verzet'; if (f?.status === 'te_versturen') f.invoice_date = plusDagen(vandaag(), Math.floor(r() * 40) - 6) }
      else if (lot < 0.5) { gedaan = 'factuur verstuurd'; if (f?.status === 'te_versturen') Object.assign(f, { status: 'verstuurd', sent_at: nu() }) }
      else if (lot < 0.55) { gedaan = 'terug te factureren'; if (f?.status === 'verstuurd') Object.assign(f, { status: 'te_versturen', sent_at: null }) }
      else if (lot < 0.6) { gedaan = 'factuur geannuleerd'; if (f?.status === 'te_versturen') Object.assign(f, { status: 'geannuleerd', cancelled_at: nu() }) }
      else if (lot < 0.65) { gedaan = 'contract getekend of terug'; const c = T.contracts[1]; c.status = c.status === 'signed' ? 'sent' : 'signed' }
      else if (lot < 0.7) { gedaan = 'iemand anders verantwoordelijk'; if (f) f.verantwoordelijke = kies(['Bram', 'Marco', null]) }
      else if (lot < 0.75) { // een maand van een reeks: verzet, verstuurd of een eigen factuur
        gedaan = 'maand van een reeks'; const maand = kies(['2026-11', '2026-12', '2027-01'])!, id = kies([U(50), U(51)])!
        let rij = T.recurring_invoice_months.find((m) => m.recurring_id === id && m.month === maand)
        if (!rij) { rij = { id: U(++teller), recurring_id: id, month: maand, status: 'te_versturen', billing_date: null, invoice_id: null, amount_excl: null, vat_pct: null, amount_incl: null }; T.recurring_invoice_months.push(rij) }
        if (!rij.invoice_id && r() < 0.4) rij.billing_date = plusDagen(vandaag(), Math.floor(r() * 30))
        else if (!rij.invoice_id && r() < 0.5) rij.status = rij.status === 'verstuurd' ? 'te_versturen' : 'verstuurd'
        else if (!rij.invoice_id && rij.status !== 'verstuurd') { const eigen = { ...factuur(), contract_id: null, verantwoordelijke: null } as ReturnType<typeof factuur>; T.invoices.push(eigen); Object.assign(rij, { invoice_id: eigen.id }) }
      } else if (lot < 0.82) { gedaan = 'zelf afgevinkt'; if (x && x.status !== 'klaar') { inhoud(x); Object.assign(x, { status: 'klaar', afgerond_op: nu(), afgerond_door: 'Bram Reinquin', updated_at: nu() }) } }
      else if (lot < 0.87) { gedaan = 'taak weggehaald'; if (x) { inhoud(x); weggehaald.set(x.bron_ref, [...(weggehaald.get(x.bron_ref) ?? []), ...x.velden.facturen.open]); Object.assign(x, { verwijderd_op: nu(), updated_at: nu() }) } }
      else if (lot < 0.95) { gedaan = 'zelf iets getypt'; if (x) { const regel = `Eigen notitie ${stap}.`; x.beschrijving = `${x.beschrijving}\n\n${regel}`; x.updated_at = nu(); getypt.set(x.id, [...(getypt.get(x.id) ?? []), regel]) } }
      else { gedaan = 'zelf terug opengezet'; if (x?.status === 'klaar') Object.assign(x, { status: 'open', afgerond_op: null, afgerond_door: null, updated_at: nu() }) }
      await planner(); await kijkNa()
    }
    assert.ok(taken().length > 15, 'er kwamen taken in deze proef')
  })
}
