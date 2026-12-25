// Pipeline, het kaartvenster met Cmd/Ctrl+S: een nieuwe kaart komt er één keer, en wat je verder typt terwijl het
// bewaren loopt blijft staan. Uitvoeren: npx tsx --test tests/kaartvenster-bewaren.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { nep, open, meldingen, server, vragen } from './hulp-scherm'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createElement as h, useState } from 'react'

const leeg = () => null, toetsen = new Set<(e: any) => void>()
Object.assign(globalThis, {
  window: { addEventListener: (_: string, f: any) => toetsen.add(f), removeEventListener: (_: string, f: any) => toetsen.delete(f), location: { href: 'http://x/admin/opdrachten', search: '' } },
  document: { querySelector: leeg }, localStorage: { getItem: leeg }, sessionStorage: { getItem: leeg },
})
Object.assign(nep, {
  './kaart-activiteit': { KaartActiviteit: leeg, KaartTaken: leeg, useKaartTaken: () => ({ taken: [], setTaken() {}, statusFout: null, laad() {} }) },
  '@/components/admin/persoon-foto': { PersoonFoto: leeg, PersoonKnop: (p: any) => h('button', { onClick: p.onClick }, p.naam) },
  './kanban-bord': { KanbanBord: (p: any) => [h('button', { key: 'nieuw', onClick: () => p.onNieuw('potentieel') }, 'Nieuwe kaart'), ...p.kaarten.map((k: any) => h('button', { key: k.id, onClick: () => p.onOpen(k) }, `Kaart ${k.titel}`))] },
  ...Object.fromEntries(['./verplaats-dialoog', './aanvullen-dialoog', '@/components/admin/projecten/instellingen-per-bedrijf', '@/components/admin/projecten/meta-leads', '@/components/admin/mail-projecten', './klant-koppelen', './mail-opvolging', './voorstel-voorbereiden', './dubbel-blok', '@/components/admin/offertes-bij', '@/components/werkopdrachten/bij-project', '@/components/admin/doorgeven-knop', '@/components/admin/doorverwezen-door', '@/components/admin/klant-kiezer', '@/components/admin/btw-opzoeken'].map((m) => [m, new Proxy({}, { get: () => leeg })])),
})
const { OpdrachtVenster } = require('../app/admin/opdrachten/opdracht-venster') as typeof import('../app/admin/opdrachten/opdracht-venster')
const { OpdrachtenClient } = require('../app/admin/opdrachten/opdrachten-client') as typeof import('../app/admin/opdrachten/opdrachten-client')

const props: any = { nieuwKolom: 'opvolging', klanten: [], contracten: [], facturen: [], namen: ['Bram'], ik: 'Bram', onClose() {}, onVerplaats() {}, onStap() {}, onVerwijder() {}, onKlantNieuw() {} }
/** Elke vraag blijft onderweg tot je `door(antwoord)` oproept. */
let onderweg: ((antwoord: unknown) => void)[] = []
type S = Awaited<ReturnType<typeof open>>
const door = async (s: S, antwoord: unknown) => { onderweg.shift()!(antwoord); await s.rust() }
const cmdS = async (s: S, repeat = false) => { for (const f of [...toetsen]) f({ ctrlKey: true, key: 's', repeat, preventDefault() {} }); await s.rust() }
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

/**
 * Het echte bord met een server die onthoudt wat bewaard is. Elk antwoord blijft onderweg tot je het doorlaat; wat het
 * bord toont, is wat er stond toen het vroeg.
 */
const echtBord = async (kaarten: any[]) => {
  let wachtend: { soort: 'bewaren' | 'bord'; antwoord: (fout?: Error) => void }[] = []
  server.antwoord = ({ url, body }) => {
    if (!url.endsWith('/opdrachten')) return {}
    const stond = structuredClone(kaarten)
    return new Promise((klaar) => wachtend.push({
      soort: body ? 'bewaren' : 'bord',
      antwoord: (fout) => {
        if (fout) return klaar(fout)
        if (!body) return klaar({ opdrachten: stond, verantwoordelijken: ['Bram'], ikNaam: 'Bram' })
        const kaart = kaarten.find((k) => k.id === body.id)
        if (kaart) Object.assign(kaart, body)
        else kaarten.push({ ...body, id: 'nieuw1' })
        klaar({ ok: true, id: body.id ?? 'nieuw1' })
      },
    }))
  }
  const s = await open(h(OpdrachtenClient, {}))
  const antwoord = async (soort: 'bewaren' | 'bord', fout?: Error) => {
    const eerste = wachtend.find((w) => w.soort === soort)
    assert.ok(eerste, `er wacht geen antwoord (${soort})`)
    wachtend = wachtend.filter((w) => w !== eerste)
    eerste.antwoord(fout)
    await s.rust()
  }
  await antwoord('bord')
  return { s, antwoord, wacht: () => wachtend.map((w) => w.soort) }
}

test('nieuwe kaart: wat je verder typt terwijl ze bewaard wordt, staat er ook op, op het scherm en op de server', async () => {
  const kaarten: any[] = [], { s, antwoord, wacht } = await echtBord(kaarten)
  await s.klik('Nieuwe kaart')
  await s.typ('Titel', 'Website')
  await s.klik('Marco')
  await s.typErachter('Omschrijving', 'Vijf pagina\'s')
  await cmdS(s)
  await s.typErachter('Omschrijving', ', klaar tegen maart')
  await antwoord('bewaren')
  await s.typErachter('Omschrijving', ', 3 revisies') // en nog, terwijl ook dat bewaard wordt
  await cmdS(s)
  await antwoord('bewaren')
  await antwoord('bewaren')
  assert.deepEqual(wacht(), ['bord'])
  await antwoord('bord')
  await s.klik('Gegevens') // het venster staat opnieuw open, nu met de kaart van de server
  const alles = 'Vijf pagina\'s, klaar tegen maart, 3 revisies'
  assert.deepEqual([s.waarde('Omschrijving'), kaarten.map((k) => k.omschrijving), meldingen], [alles, [alles], ['Kaart toegevoegd.']])
})

test('nieuwe kaart: raakt dat laatste stuk niet bewaard, dan hoor je het en komt er geen tweede kaart', async () => {
  const kaarten: any[] = [], { s, antwoord, wacht } = await echtBord(kaarten)
  await s.klik('Nieuwe kaart')
  await s.typ('Titel', 'Website')
  await s.klik('Marco')
  await cmdS(s)
  await s.typErachter('Omschrijving', 'Klaar')
  await antwoord('bewaren')
  await s.typErachter('Omschrijving', ' in maart')
  await antwoord('bewaren', new Error('Geweigerd.')) // je typt nog: dan telt enkel de volgende poging
  assert.deepEqual([wacht(), meldingen], [['bewaren'], ['Kaart toegevoegd.']])
  await antwoord('bewaren', new Error('Geweigerd.'))
  await cmdS(s)
  assert.deepEqual([wacht(), kaarten.length, meldingen], [['bord'], 1, ['Kaart toegevoegd.', 'fout: Wat je na het bewaren nog typte, is niet bewaard.']])
})

test('nieuwe kaart: de eerste notitie vertrekt samen met de kaart, dus tijdens het bewaren komt er geen tekst meer bij', async () => {
  const s = await open(h(OpdrachtVenster, { ...props, o: null, onOpgeslagen() {} }))
  const dicht = () => !!s.velden().find((v) => v.props['aria-label'] === 'Eerste notitie')!.props.readOnly
  await s.typ('Titel', 'Website')
  await s.klik('Bram')
  const stand = [dicht()]
  await cmdS(s)
  stand.push(dicht())
  await door(s, new Error('Even niet bereikbaar.'))
  assert.deepEqual([...stand, dicht()], [false, true, false])
})

test('bestaande kaart: een tweede Cmd/Ctrl+S wacht op de eerste, en een ouder antwoord van het bord zet niets terug', async () => {
  const kaarten: any[] = [{ id: 'o1', titel: 'Website', omschrijving: 'Afgesproken:', client_id: null, klant_vrij: 'Voorbeeld', verantwoordelijke: 'Bram', status: 'open', diensten: ['webdesign'], merk: 'nextgenmedia' }]
  const { s, antwoord, wacht } = await echtBord(kaarten), alles = 'Afgesproken: levering in maart, 3 revisies'
  await s.klik('Kaart Website')
  await s.klik('Gegevens')
  await s.typErachter('Omschrijving', ' levering in maart')
  await cmdS(s)
  await s.typErachter('Omschrijving', ', 3 revisies')
  await cmdS(s)
  await cmdS(s, true) // ingehouden telt als één keer
  assert.deepEqual(wacht(), ['bewaren'])
  await antwoord('bewaren') // het bord vraagt de kaart op, de tweede bewaring vertrekt
  await antwoord('bewaren')
  assert.deepEqual([wacht(), kaarten[0].omschrijving], [['bord', 'bord'], alles])
  await antwoord('bord') // van voor de tweede bewaring
  assert.equal(s.waarde('Omschrijving'), alles)
  await antwoord('bord')
  assert.deepEqual([s.waarde('Omschrijving'), meldingen], [alles, ['Bewaard.', 'Bewaard.']])
})
