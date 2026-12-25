// Pipeline, het kaartvenster met Cmd/Ctrl+S: een nieuwe kaart komt er één keer, en wat je verder typt terwijl het
// bewaren loopt blijft staan. Uitvoeren: npx tsx --test tests/kaartvenster-bewaren.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nep, open, meldingen, server, vragen } from './hulp-scherm'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h, useState } from 'react'

const leeg = () => null, toetsen = new Set<(e: any) => void>()
Object.assign(globalThis, {
  window: { addEventListener: (_: string, f: any) => toetsen.add(f), removeEventListener: (_: string, f: any) => toetsen.delete(f) },
  document: { querySelector: leeg },
})
Object.assign(nep, {
  './kaart-activiteit': { KaartActiviteit: leeg, KaartTaken: leeg, useKaartTaken: () => ({ taken: [], setTaken() {}, statusFout: null, laad() {} }) },
  '@/components/admin/persoon-foto': { PersoonFoto: leeg, PersoonKnop: (p: any) => h('button', { onClick: p.onClick }, p.naam) },
  ...Object.fromEntries(['./klant-koppelen', './mail-opvolging', './voorstel-voorbereiden', './dubbel-blok', '@/components/admin/offertes-bij', '@/components/werkopdrachten/bij-project', '@/components/admin/doorgeven-knop', '@/components/admin/doorverwezen-door', '@/components/admin/klant-kiezer', '@/components/admin/btw-opzoeken'].map((m) => [m, new Proxy({}, { get: () => leeg })])),
})
const { OpdrachtVenster } = require('../app/admin/opdrachten/opdracht-venster') as typeof import('../app/admin/opdrachten/opdracht-venster')

const props: any = { nieuwKolom: 'opvolging', klanten: [], contracten: [], facturen: [], namen: ['Bram'], ik: 'Bram', onClose() {}, onVerplaats() {}, onStap() {}, onVerwijder() {}, onKlantNieuw() {} }
/** Elke vraag blijft onderweg tot je `door(antwoord)` oproept. */
let onderweg: ((antwoord: unknown) => void)[] = []
type S = Awaited<ReturnType<typeof open>>
const door = async (s: S, antwoord: unknown) => { onderweg.shift()!(antwoord); await s.rust() }
const cmdS = async (s: S) => { for (const f of [...toetsen]) f({ ctrlKey: true, key: 's', preventDefault() {} }); await s.rust() }
beforeEach(() => { toetsen.clear(); onderweg = []; vragen.length = meldingen.length = 0; server.antwoord = () => new Promise((klaar) => onderweg.push(klaar)) })

test('nieuwe kaart: twee keer Cmd/Ctrl+S maakt één kaart, en na een fout kan je opnieuw', async () => {
  const klaar: string[] = []
  const s = await open(h(OpdrachtVenster, { ...props, o: null, onOpgeslagen: (id: string) => klaar.push(id) }))
  await s.typ('Titel', 'Website')
  await s.klik('Bram')
  await cmdS(s); await cmdS(s)
  assert.equal(vragen.length, 1)
  await door(s, new Error('Even niet bereikbaar.'))
  await cmdS(s); await cmdS(s)
  await door(s, { id: 'o1' })
  await cmdS(s) // het bord ververst nog: de kaart is er al
  assert.deepEqual([vragen.length, klaar, meldingen], [2, ['o1'], ['fout: Even niet bereikbaar.', 'Kaart toegevoegd.']])
})

test('bestaande kaart: wat je typt terwijl het bewaren loopt, blijft staan en gaat de volgende keer mee', async () => {
  let kaart: any = { id: 'o1', titel: 'Website', omschrijving: 'Afgesproken:', client_id: null, klant_vrij: 'Voorbeeld', verantwoordelijke: 'Bram', status: 'open', diensten: ['webdesign'], merk: 'nextgenmedia' }
  /** Zoals het bord: na het bewaren komt de kaart opnieuw van de server. */
  function Bord() {
    const [o, setO] = useState(kaart)
    return h(OpdrachtVenster, { ...props, o, onOpgeslagen: () => setO({ ...kaart }) })
  }
  const s = await open(h(Bord)), bewaard = async () => { kaart = { ...kaart, ...vragen.at(-1)!.body }; await door(s, { ok: true }) }
  await s.klik('Gegevens')
  await s.typErachter('Omschrijving', ' levering in maart')
  await cmdS(s)
  await s.typErachter('Omschrijving', ', 3 revisies')
  await bewaard()
  assert.deepEqual([kaart.omschrijving, s.waarde('Omschrijving')], ['Afgesproken: levering in maart', 'Afgesproken: levering in maart, 3 revisies'])
  await cmdS(s)
  await bewaard()
  assert.deepEqual([kaart.omschrijving, meldingen], ['Afgesproken: levering in maart, 3 revisies', ['Bewaard.', 'Bewaard.']])
})
