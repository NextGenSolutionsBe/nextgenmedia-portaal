/**
 * Werkopdrachten als de databank even niet antwoordt of iets weigert: nooit "gelukt" zonder dat het bewaard is,
 * geen halve opdracht, en de status, de projectkaart en de medewerker lopen niet uit elkaar.
 * Draaien: npx tsx --test tests/stille-fouten-werkopdrachten.test.ts
 */
import { nepDatabank, type Rij } from './hulp-nepdatabank'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
let bank: any, meldingen: string[] = []
const M = Module as any, vorige = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === '@/lib/personeel/server') return { meld: async (_a: unknown, m: { titel: string }) => { meldingen.push(m.titel) } }
  return vorige.call(this, req, parent, isMain)
}
const W = require('../lib/werkopdrachten/server') as typeof import('../lib/werkopdrachten/server')
/* eslint-enable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */

const STORING = 'canceling statement due to statement timeout'
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [WO, JAN, AN, PROJECT, TAAK, FASE, UUR, BESTAND, UPDATE] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(U)
const team = { soort: 'team', naam: 'Bram', userId: 'u1' } as const
const jan = { soort: 'medewerker', naam: 'Jan', personeelId: JAN } as const
const opdracht = (over: Rij = {}): Rij => ({ id: WO, titel: 'Montage reel', status: 'bezig', versie: 1, opdracht_id: null, client_id: null, contract_id: null, project_vorige_status: null, verwijderd_op: null, links: [], ...over })
const opJan = (status = 'geaccepteerd', over: Rij = {}): Rij => ({ id: 'm1', werkopdracht_id: WO, personeel_id: JAN, status, reden: null, ...over })
const zet = (tabellen: Record<string, Rij[]>) => {
  bank = nepDatabank({ werkopdrachten: [opdracht()], werkopdracht_mensen: [opJan()], werkopdracht_events: [], app_settings: [{ key: 'werking', value: { werkopdrachten: { taken_nakijken: true } } }], ...tabellen })
}
const mislukt = (tabel: string, soort = 'select') => { bank.schrijf = []; meldingen = []; bank.fout = (t: string, s: string) => (t === tabel && s === soort ? STORING : undefined) }
const goed = () => { bank.fout = null }
const t = (naam: string): Rij[] => bank.tabellen[naam] ?? []
const soorten = () => t('werkopdracht_events').map((e) => e.soort)
beforeEach(() => { meldingen = []; console.warn = () => {}; console.error = () => {} })

test('nieuwe opdracht: weigert de databank wie erop staat, de fases of de taken, dan geen halve opdracht', async () => {
  const maak = () => W.maak(bank, { titel: 'Montage reel', aanbieden: true, personeel_ids: [JAN], fases: [{ naam: 'Ruwe montage' }], taken: [{ titel: 'Intro knippen', fase: 0 }] }, team)
  for (const tabel of ['werkopdracht_mensen', 'werkopdracht_fases', 'werkopdracht_taken']) {
    zet({ werkopdrachten: [], werkopdracht_mensen: [] })
    mislukt(tabel, 'insert')
    await assert.rejects(maak(), /timeout/, tabel)
    assert.deepEqual([meldingen, t('werkopdrachten').filter((w) => !w.verwijderd_op).length], [[], 0], tabel)
    goed()
    await maak()
    assert.deepEqual([meldingen.length, t('werkopdrachten').filter((w) => !w.verwijderd_op).length], [1, 1], tabel)
  }
})

test('taak op klaar terwijl niet te lezen is of wij ze nakijken: een fout, de taak blijft staan', async () => {
  zet({ werkopdracht_taken: [{ id: TAAK, werkopdracht_id: WO, titel: 'Intro', status: 'bezig', personeel_id: JAN, verwijderd_op: null }] })
  const klaar = () => W.taak(bank, WO, { taak_actie: 'verplaats', taak_id: TAAK, status: 'klaar' }, jan)
  mislukt('app_settings')
  await assert.rejects(klaar(), /timeout/)
  assert.equal(t('werkopdracht_taken')[0].status, 'bezig')
  goed()
  await assert.rejects(klaar(), /Zet de taak op Ter controle/)
  // Een andere kolom heeft de instelling niet nodig.
  mislukt('app_settings')
  await W.taak(bank, WO, { taak_actie: 'verplaats', taak_id: TAAK, status: 'ter_controle' }, jan)
  assert.equal(t('werkopdracht_taken')[0].status, 'ter_controle')
})

test('wie erop staat niet te lezen: geen "niemand" in het detail, en goedkeuren, terugsturen of annuleren doet niets half', async () => {
  zet({ werkopdrachten: [opdracht({ status: 'opgeleverd' })] })
  mislukt('werkopdracht_mensen')
  for (const doe of [() => W.detail(bank, WO), () => W.goedkeuren(bank, WO, team), () => W.terugsturen(bank, WO, 'Intro korter maken', team), () => W.annuleren(bank, WO, team)]) await assert.rejects(doe(), /timeout/)
  assert.deepEqual([bank.schrijf, meldingen, t('werkopdrachten')[0].status], [[], [], 'opgeleverd'])
  goed()
  await W.terugsturen(bank, WO, 'Intro korter maken', team)
  assert.deepEqual([t('werkopdrachten')[0].status, meldingen], ['bezig', ['Nog werk aan: Montage reel']])
})

test('terugsturen: blijft de projectkaart staan of raakt de uitleg niet bewaard, dan hoor je dat', async () => {
  const wereld = () => zet({ werkopdrachten: [opdracht({ status: 'opgeleverd', opdracht_id: PROJECT, project_vorige_status: 'bezig' })], opdrachten: [{ id: PROJECT, status: 'afgerond', status_bron: 'werkopdracht' }], opdracht_notities: [] })
  wereld()
  mislukt('opdrachten')
  await assert.rejects(W.terugsturen(bank, WO, 'Intro korter maken', team), /timeout/)
  assert.equal(t('werkopdrachten')[0].status, 'opgeleverd')
  mislukt('opdrachten', 'update')
  await assert.rejects(W.terugsturen(bank, WO, 'Intro korter maken', team), /kaart in de Pipeline staat nog op Afgerond/)
  assert.equal(t('opdracht_notities').length, 0)
  wereld()
  mislukt('werkopdracht_events', 'insert')
  await assert.rejects(W.terugsturen(bank, WO, 'Intro korter maken', team), /uitleg kon niet bewaard worden/)
  assert.equal(t('opdrachten')[0].status, 'bezig')
})

test('opleveren: de projectkaart gaat enkel op Afgerond als de instelling leesbaar is en we haar vorige plek onthielden', async () => {
  const wereld = (instelling = true) => { zet({ werkopdrachten: [opdracht({ opdracht_id: PROJECT })], opdrachten: [{ id: PROJECT, status: 'bezig', status_bron: null }], opdracht_notities: [], app_settings: [{ key: 'werking', value: { werkopdrachten: { project_afronden: instelling } } }] }) }
  const stand = () => [t('werkopdrachten')[0].status, t('opdrachten')[0].status, t('werkopdrachten')[0].project_vorige_status, t('opdracht_notities').length]
  wereld(false)
  mislukt('app_settings')
  await W.opleveren(bank, WO, null, jan)
  assert.deepEqual(stand(), ['opgeleverd', 'bezig', null, 0])
  wereld()
  // De eerste keer schrijven op de opdracht is de status zelf, de tweede de vorige plek van de kaart.
  let keer = 0
  bank.fout = (tabel: string, s: string) => (tabel === 'werkopdrachten' && s === 'update' && ++keer === 2 ? STORING : undefined)
  await W.opleveren(bank, WO, null, jan)
  assert.deepEqual(stand(), ['opgeleverd', 'bezig', null, 0])
  wereld()
  mislukt('opdrachten', 'update')
  await W.opleveren(bank, WO, null, jan)
  assert.deepEqual(stand(), ['opgeleverd', 'bezig', 'bezig', 0])
  assert.equal(soorten().includes('project'), false)
  wereld()
  await W.opleveren(bank, WO, null, jan)
  assert.deepEqual(stand(), ['opgeleverd', 'afgerond', 'bezig', 1])
})

test('accepteren terwijl de databank hapert: het antwoord telt, en bij het openen volgt de opdracht alsnog', async () => {
  zet({ werkopdrachten: [opdracht({ status: 'aangeboden' })], werkopdracht_mensen: [opJan('aangeboden')] })
  mislukt('werkopdrachten', 'update')
  await W.beslis(bank, WO, 'accepteren', null, jan)
  assert.deepEqual([t('werkopdracht_mensen')[0].status, t('werkopdrachten')[0].status], ['geaccepteerd', 'aangeboden'])
  goed()
  assert.equal((await W.detail(bank, WO)).wo.status, 'bezig')
  // Gewoon openen schrijft niets.
  bank.schrijf = []
  await W.detail(bank, WO)
  assert.deepEqual(bank.schrijf, [])
})

test('weigeren of iemand vervangen terwijl de databank hapert: ook dan volgt de opdracht bij het openen', async () => {
  const hapert = async (doe: () => Promise<unknown>, was: string, hoort: string) => {
    mislukt('werkopdrachten', 'update')
    await doe()
    assert.equal(t('werkopdrachten')[0].status, was)
    goed()
    assert.equal((await W.detail(bank, WO)).wo.status, hoort)
    assert.equal(t('werkopdrachten')[0].status, hoort)
  }
  zet({ werkopdrachten: [opdracht({ status: 'aangeboden' })], werkopdracht_mensen: [opJan('aangeboden')] })
  await hapert(() => W.beslis(bank, WO, 'weigeren', 'Geen tijd deze week', jan), 'aangeboden', 'geweigerd')
  zet({})
  await hapert(() => W.zetMensen(bank, WO, [AN], team), 'bezig', 'aangeboden')
  // Teruggestuurd werk blijft bezig, ook als wie het overneemt nog moet accepteren.
  zet({ werkopdrachten: [opdracht({ status: 'opgeleverd' })] })
  await W.zetMensen(bank, WO, [AN], team)
  await W.terugsturen(bank, WO, 'Intro korter maken', team)
  assert.equal((await W.detail(bank, WO)).wo.status, 'bezig')
})

test('wat de databank weigert, is een fout en komt niet als gedaan in de tijdlijn', async () => {
  const gevallen: [string, string, () => Promise<unknown>][] = [
    ['werkopdrachten', 'update', () => W.archiveer(bank, WO, true, team)],
    ['werkopdracht_fases', 'insert', () => W.fase(bank, WO, { fase_actie: 'nieuw', naam: 'Kleur' }, team)],
    ['werkopdracht_fases', 'update', () => W.fase(bank, WO, { fase_actie: 'klaar', fase_id: FASE }, team)],
    ['werkopdracht_fases', 'update', () => W.fase(bank, WO, { fase_actie: 'wijzig', fase_id: FASE, naam: 'Kleur' }, team)],
    ['werkopdracht_fases', 'delete', () => W.fase(bank, WO, { fase_actie: 'verwijder', fase_id: FASE }, team)],
    ['werkopdracht_taken', 'update', () => W.taak(bank, WO, { taak_actie: 'verplaats', taak_id: TAAK, status: 'klaar' }, team)],
    ['werkopdracht_taken', 'update', () => W.taak(bank, WO, { taak_actie: 'wijzig', taak_id: TAAK, titel: 'Nieuwe intro' }, team)],
    ['werkopdracht_taken', 'update', () => W.taak(bank, WO, { taak_actie: 'verwijder', taak_id: TAAK }, team)],
    ['werkopdracht_uren', 'update', () => W.uren(bank, WO, { uren_actie: 'verwijder', uur_id: UUR }, team)],
    ['werkopdracht_bestanden', 'update', () => W.bestandWeg(bank, WO, BESTAND, team)],
    ['werkopdracht_bestanden', 'update', () => W.bestandIntern(bank, WO, BESTAND, true)],
    ['werkopdracht_updates', 'update', () => W.update(bank, WO, { update_actie: 'feedback', update_id: UPDATE }, jan)],
    ['werkopdracht_updates', 'update', () => W.update(bank, WO, { update_actie: 'verwijder', update_id: UPDATE }, team)],
    ['werkopdracht_fases', 'select', () => W.update(bank, WO, { update_actie: 'nieuw', tekst: 'Eerste versie', fase_id: FASE }, jan)],
  ]
  for (const [tabel, soort, doe] of gevallen) {
    zet({
      werkopdracht_fases: [{ id: FASE, werkopdracht_id: WO, naam: 'Montage', klaar_op: null }],
      werkopdracht_taken: [{ id: TAAK, werkopdracht_id: WO, titel: 'Intro', status: 'bezig', personeel_id: JAN, verwijderd_op: null }],
      werkopdracht_uren: [{ id: UUR, werkopdracht_id: WO, personeel_id: JAN, minuten: 60, verwijderd_op: null, created_at: new Date().toISOString() }],
      werkopdracht_bestanden: [{ id: BESTAND, werkopdracht_id: WO, naam: 'intro.mp4', van: 'team', intern: false, verwijderd_op: null }],
      werkopdracht_updates: [{ id: UPDATE, werkopdracht_id: WO, van: 'medewerker', personeel_id: JAN, tekst: 'Klaar?', verwijderd_op: null }],
    })
    mislukt(tabel, soort)
    await assert.rejects(doe(), /timeout/, `${tabel} ${soort} ${doe}`)
    assert.deepEqual([soorten(), meldingen], [[], []], `${tabel} ${soort} ${doe}`)
    goed()
    await doe()
  }
})

test('een bericht of een nieuwe link blijft gewoon bewaard als enkel de melding niet kan', async () => {
  zet({ werkopdracht_mensen: [opJan(), opJan('geaccepteerd', { id: 'm2', personeel_id: AN })] })
  mislukt('werkopdracht_mensen')
  await W.bericht(bank, WO, 'Neem het blauwe logo.', team)
  await W.zetLinks(bank, WO, [{ url: 'https://voorbeeld.test/map' }], team)
  assert.deepEqual([soorten(), meldingen], [['bericht', 'link'], []])
})
