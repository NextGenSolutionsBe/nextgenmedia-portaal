// Werkopdrachten: regels.
// Uitvoeren: npx tsx --test tests/werkopdrachten.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  statusUitMensen, magBeslissen, controleerWeigering, magOpleveren, projectAfronden, volgendeTaakStatus, magTaakVerplaatsen,
  controleerTaak, controleerWerkopdracht, leesDuur, controleerUren, duur, standVan, deadlineTekst, takenTeLaat, voorMedewerker,
  controleerBestand, bestandSoort, type Persoon,
  controleerLinks, linksUitTekst, linkSoort, linkLabel, leesUrl, controleerUpdate, controleerReactie, naReactie,
} from '../lib/werkopdrachten/model'

const p = (status: Persoon['status'], id = 'a'): Persoon => ({ personeel_id: id, status })

test('status volgt de mensen: één akkoord = bezig, iedereen weigert = geweigerd', () => {
  assert.equal(statusUitMensen('aangeboden', [p('aangeboden')]), 'aangeboden')
  assert.equal(statusUitMensen('aangeboden', [p('geaccepteerd'), p('geweigerd', 'b')]), 'bezig')
  assert.equal(statusUitMensen('aangeboden', [p('geweigerd'), p('geweigerd', 'b')]), 'geweigerd')
  assert.equal(statusUitMensen('concept', [p('geaccepteerd')]), 'concept')
  assert.equal(statusUitMensen('opgeleverd', [p('geweigerd')]), 'opgeleverd')
  assert.equal(statusUitMensen('geweigerd', [p('geweigerd'), p('aangeboden', 'b')]), 'aangeboden')
})

test('accepteren, weigeren en opleveren', () => {
  assert.equal(magBeslissen({ status: 'aangeboden' }, p('aangeboden')), null)
  assert.match(magBeslissen({ status: 'aangeboden' }, p('geaccepteerd'))!, /al geaccepteerd/)
  assert.match(magBeslissen({ status: 'concept' }, p('aangeboden'))!, /niet meer open/)
  assert.match(magBeslissen({ status: 'aangeboden' }, undefined)!, /niet voor jou/)
  assert.equal(controleerWeigering('ok').ok, false)
  assert.deepEqual(controleerWeigering('  Ik zit die week  vol '), { ok: true, reden: 'Ik zit die week vol' })
  assert.equal(magOpleveren({ status: 'bezig' }, p('geaccepteerd')), null)
  assert.match(magOpleveren({ status: 'bezig' }, p('aangeboden'))!, /Accepteer/)
  assert.match(magOpleveren({ status: 'opgeleverd' }, p('geaccepteerd'))!, /al opgeleverd/)
})

test('de projectkaart gaat pas naar Afgerond als alle werkopdrachten klaar zijn', () => {
  assert.equal(projectAfronden([{ status: 'opgeleverd' }], true), true)
  assert.equal(projectAfronden([{ status: 'opgeleverd' }, { status: 'bezig' }], true), false)
  assert.equal(projectAfronden([{ status: 'opgeleverd' }, { status: 'geannuleerd' }, { status: 'afgerond' }], true), true)
  assert.equal(projectAfronden([{ status: 'opgeleverd' }], false), false)
  assert.equal(projectAfronden([{ status: 'geannuleerd' }], true), false)
})

test('taken: volgende kolom en wie mag verplaatsen', () => {
  assert.equal(volgendeTaakStatus('te_doen'), 'bezig')
  assert.equal(volgendeTaakStatus('klaar'), null)
  const t = { id: 't', status: 'bezig' as const, personeel_id: 'a', deadline: null, fase_id: null }
  assert.equal(magTaakVerplaatsen(t, 'klaar', { team: true }), null)
  assert.equal(magTaakVerplaatsen(t, 'ter_controle', { team: false, personeel_id: 'a', geaccepteerd: true, nakijken: true }), null)
  assert.match(magTaakVerplaatsen(t, 'klaar', { team: false, personeel_id: 'a', geaccepteerd: true, nakijken: true })!, /Ter controle/)
  assert.equal(magTaakVerplaatsen(t, 'klaar', { team: false, personeel_id: 'a', geaccepteerd: true, nakijken: false }), null)
  assert.match(magTaakVerplaatsen(t, 'klaar', { team: false, personeel_id: 'b', geaccepteerd: true, nakijken: false })!, /collega/)
  assert.match(magTaakVerplaatsen({ ...t, personeel_id: null }, 'bezig', { team: false, personeel_id: 'b', geaccepteerd: false, nakijken: false })!, /Accepteer/)
  assert.equal(controleerTaak({ titel: 'x' }).ok, false)
  assert.equal(controleerTaak({ titel: 'Logo uitwerken', deadline: '2026-12-01', geschatte_min: '90' }).ok, true)
  assert.equal(controleerTaak({ titel: 'Logo', deadline: '1 dec' }).ok, false)
})

test('werkopdracht invoeren', () => {
  assert.equal(controleerWerkopdracht({ titel: 'x' }).ok, false)
  const r = controleerWerkopdracht({ titel: 'Huisstijl Bakkerij Peeters', start_op: '2026-12-01', deadline_op: '2026-12-15T17:00:00+01:00', geschatte_uren: '12,5', prioriteit: 'hoog', client_id: 'nee' })
  assert.ok(r.ok)
  if (r.ok) {
    assert.equal(r.w.geschatte_uren, 12.5)
    assert.equal(r.w.prioriteit, 'hoog')
    assert.equal(r.w.client_id, null)
    assert.equal(r.w.deadline_op, '2026-12-15T16:00:00.000Z')
  }
  assert.equal(controleerWerkopdracht({ titel: 'Huisstijl', start_op: '2026-12-10', deadline_op: '2026-12-01' }).ok, false)
})

test('uren zoals mensen ze typen', () => {
  assert.equal(leesDuur('2'), 120)
  assert.equal(leesDuur('1,5'), 90)
  assert.equal(leesDuur('1u30'), 90)
  assert.equal(leesDuur('1:15'), 75)
  assert.equal(leesDuur('45 min'), 45)
  assert.equal(leesDuur('90m'), 90)
  assert.equal(leesDuur('2u'), 120)
  assert.equal(leesDuur('veel'), null)
  assert.equal(controleerUren({ datum: '2026-11-29', duur: '1u30', wat: 'Logo uitgewerkt' }, '2026-11-29').ok, true)
  assert.equal(controleerUren({ datum: '2026-11-30', duur: '1u', wat: 'Logo' }, '2026-11-29').ok, false)
  assert.equal(controleerUren({ datum: '2026-11-29', duur: '20u', wat: 'Logo' }, '2026-11-29').ok, false)
  assert.equal(duur(90), '1u30')
  assert.equal(duur(120), '2u')
  assert.equal(duur(45), '45 min')
})

test('voortgang, deadlines en te laat', () => {
  const nu = new Date('2026-11-29T10:00:00Z')
  const s = standVan({ status: 'bezig', deadline_op: '2026-11-28T16:00:00Z', geschatte_uren: 2 }, [{ status: 'klaar' }, { status: 'bezig' }], 150, nu)
  assert.equal(s.procent, 50)
  assert.equal(s.teLaat, true)
  assert.equal(s.uren, 2.5)
  assert.equal(s.urenOver, true)
  assert.equal(standVan({ status: 'opgeleverd', deadline_op: '2026-11-28T16:00:00Z', geschatte_uren: null }, [], 0, nu).teLaat, false)
  assert.equal(deadlineTekst('2026-11-29T16:00:00Z', nu), 'Deadline vandaag')
  assert.equal(deadlineTekst('2026-12-02T16:00:00Z', nu), 'Nog 3 dagen')
  assert.equal(deadlineTekst('2026-11-27T16:00:00Z', nu), '2 dagen te laat')
  assert.equal(takenTeLaat([{ status: 'bezig', deadline: '2026-11-28' }, { status: 'klaar', deadline: '2026-11-01' }, { status: 'te_doen', deadline: null }], '2026-11-29'), 1)
})

test('de medewerker ziet nooit een bedrag of de interne koppelingen', () => {
  const w = voorMedewerker({ id: '1', titel: 'x', contract_id: 'c', opdracht_id: 'o', bedrag: 5000, interne_notitie: 'marge', briefing: 'ok' })
  assert.deepEqual(Object.keys(w).sort(), ['briefing', 'id', 'titel'])
})

test('bestanden', () => {
  assert.equal(controleerBestand('offerte.xlsx', 2000), null)
  assert.match(controleerBestand('virus.exe', 2000)!, /programma/)
  // Sinds 29 nov 2026 geen limiet van de app meer: ook 300 MB of 20 GB mag (de opslag zelf heeft een globale limiet).
  assert.equal(controleerBestand('groot.mp4', 300 * 1024 * 1024), null)
  assert.equal(controleerBestand('rauw.mov', 20 * 1024 ** 3), null)
  assert.match(controleerBestand('leeg.txt', 0)!, /Leeg/)
  assert.equal(bestandSoort('Planning.XLSX'), 'excel')
  assert.equal(bestandSoort('brief.pdf'), 'pdf')
  assert.equal(bestandSoort('foto.heic'), 'beeld')
})

test('links: enkel http(s), geen dubbels, YouTube herkend', () => {
  assert.equal(leesUrl('javascript:alert(1)'), null)
  assert.equal(leesUrl('www.youtube.com/watch?v=dQw4w9WgXcQ'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  assert.equal(leesUrl('geen link'), null)
  const l = controleerLinks([{ url: 'https://youtu.be/dQw4w9WgXcQ', titel: ' Voorbeeld  video ' }, 'https://youtu.be/dQw4w9WgXcQ', { url: 'ftp://x.be' }, { url: 'https://we.tl/t-abc' }])
  assert.deepEqual(l.map((x) => x.url), ['https://youtu.be/dQw4w9WgXcQ', 'https://we.tl/t-abc'])
  assert.equal(l[0].titel, 'Voorbeeld video')
  assert.equal(linkSoort(l[0].url), 'youtube')
  assert.equal(linkSoort(l[1].url), 'wetransfer')
  assert.equal(linkLabel({ url: 'https://drive.google.com/file/d/1', titel: null }), 'Google Drive-link')
  assert.equal(linkLabel({ url: 'https://voorbeeld.be/pagina', titel: null }), 'voorbeeld.be')
  assert.deepEqual(linksUitTekst('Kijk eens: https://youtu.be/dQw4w9WgXcQ. En www.peppedup.be!').map((x) => x.url), ['https://youtu.be/dQw4w9WgXcQ', 'https://www.peppedup.be/'])
})

test('tussentijds werk en feedback', () => {
  assert.equal(controleerUpdate({}).ok, false)
  assert.equal(controleerUpdate({ met_bestanden: true }).ok, true)
  assert.equal(controleerUpdate({ links: [{ url: 'https://youtu.be/dQw4w9WgXcQ' }] }).ok, true)
  assert.match((controleerUpdate({ met_bestanden: true, feedback: true }) as { fout: string }).fout, /feedback/)
  const u = controleerUpdate({ tekst: '  Eerste versie van het logo  ', feedback: true })
  assert.deepEqual(u, { ok: true, tekst: 'Eerste versie van het logo', links: [], feedback: true })
  assert.equal(controleerReactie({}, true).ok, false)
  assert.deepEqual(controleerReactie({ oordeel: 'goed' }, true), { ok: true, tekst: 'Goed zo, ga verder', oordeel: 'goed' })
  assert.equal(controleerReactie({ oordeel: 'aanpassen', tekst: '' }, true).ok, false)
  assert.deepEqual(controleerReactie({ oordeel: 'goed', tekst: 'Top' }, false), { ok: true, tekst: 'Top', oordeel: null }) // een medewerker geeft geen oordeel
  // Het team antwoordt op een vraag: feedback gegeven; een medewerker die reageert verandert niets.
  assert.deepEqual(naReactie({ feedback: 'gevraagd', oordeel: null }, { van: 'team', oordeel: 'aanpassen' }), { feedback: 'gegeven', oordeel: 'aanpassen' })
  assert.deepEqual(naReactie({ feedback: 'gevraagd', oordeel: null }, { van: 'team', oordeel: null }), { feedback: 'gegeven', oordeel: null })
  assert.deepEqual(naReactie({ feedback: 'gevraagd', oordeel: null }, { van: 'medewerker', oordeel: null }), { feedback: 'gevraagd', oordeel: null })
  assert.deepEqual(naReactie({ feedback: null, oordeel: null }, { van: 'team', oordeel: 'goed' }), { feedback: null, oordeel: 'goed' })
})
