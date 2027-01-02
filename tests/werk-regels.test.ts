// Werkopdrachten, Care en het auditrapport: wat een medewerker ziet en mag, geen dubbele Care-reeks,
// en een bestandsnaam met een vreemde letter.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { eventsVoorMedewerker, magBestanden, veldenOngewijzigd, voorMedewerker } from '../lib/werkopdrachten/model'
import { careReeksId } from '../lib/ngs/care-reeks'
import { veiligeMonitorUrl } from '../lib/ngs/care'
import { rechtVoorActie } from '../lib/uitvoering/rechten'
import { contentDisposition } from '../lib/contract-archief-model'

const ev = (soort: string, tekst: string, extra: Partial<{ van: string; door_naam: string | null; personeel_id: string | null }> = {}) => ({ soort, tekst, van: 'team', door_naam: 'Team', personeel_id: null as string | null, ...extra })

test('tijdlijn van de medewerker: geen interne notitie en geen naam van een intern bestand', () => {
  const lijst = [ev('intern', 'geheim'), ev('bestand', 'Bestand: marge.xlsx.'), ev('bestand', 'Bestand weg: marge.xlsx.'), ev('bestand', 'Bestand: briefing.pdf.'), ev('bericht', 'Hallo')]
  assert.deepEqual(eventsVoorMedewerker(lijst, ['marge.xlsx'], 'ik').map((e) => e.tekst), ['Bestand: briefing.pdf.', 'Hallo'])
  // Eigen bestand met toevallig dezelfde naam blijft staan.
  assert.equal(eventsVoorMedewerker([ev('bestand', 'Bestand: marge.xlsx.', { van: 'medewerker' })], ['marge.xlsx'], 'ik').length, 1)
  // Niet te lezen welke bestanden intern zijn: liever geen enkele regel van het team.
  assert.deepEqual(eventsVoorMedewerker(lijst, null, 'ik').map((e) => e.tekst), ['Hallo'])
})

test('tijdlijn: waarom een collega weigerde is enkel voor het team, je eigen reden zie je nog', () => {
  const w = ev('geweigerd', 'Jan weigerde: privé, ziek', { van: 'medewerker', door_naam: 'Jan', personeel_id: 'jan' })
  assert.equal(eventsVoorMedewerker([w], [], 'piet')[0].tekst, 'Jan weigerde de opdracht.')
  assert.equal(eventsVoorMedewerker([w], [], 'jan')[0].tekst, 'Jan weigerde: privé, ziek')
  assert.equal(w.tekst, 'Jan weigerde: privé, ziek')
})

test('de medewerker krijgt niets van de projectkaart', () => {
  assert.deepEqual(voorMedewerker({ id: '1', titel: 'x', project: { titel: 'Pipeline' }, project_vorige_status: 'uitvoering' }), { id: '1', titel: 'x' })
})

test('bestanden: enkel na akkoord en zolang de opdracht niet afgesloten is', () => {
  assert.equal(magBestanden({ status: 'bezig' }, { status: 'geaccepteerd' }), null)
  assert.equal(magBestanden({ status: 'opgeleverd' }, { status: 'geaccepteerd' }), null)
  assert.ok(magBestanden({ status: 'afgerond' }, { status: 'geaccepteerd' }))
  assert.ok(magBestanden({ status: 'bezig' }, { status: 'geweigerd' }))
  assert.ok(magBestanden({ status: 'bezig' }, { status: 'aangeboden' }))
})

test('tegelijk bewaren: enkel een conflict als iemand anders dezelfde velden aanpaste', () => {
  const eerst = { versie: 1, briefing_json: { a: 1 }, doel: null, status: 'bezig' }
  assert.ok(veldenOngewijzigd({ briefing_json: { a: 2 } }, eerst, { ...eerst, versie: 2, doel: 'nieuw', status: 'opgeleverd' }))
  assert.ok(!veldenOngewijzigd({ briefing_json: { a: 2 } }, eerst, { ...eerst, versie: 2, briefing_json: { a: 3 } }))
  assert.ok(veldenOngewijzigd({ versie: 1, doel: 'x' }, eerst, { ...eerst, versie: 2 }))
})

test('Care-reeks: altijd hetzelfde id, een weggehaalde reeks geeft een nieuw', () => {
  const a = careReeksId('care-1', null)
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(a, careReeksId('care-1', null))
  assert.notEqual(a, careReeksId('care-2', null))
  assert.notEqual(a, careReeksId('care-1', a))
})

test('Care-monitoring: geen interne adressen, ook niet met een punt achteraan of via een speciaal bereik', () => {
  for (const u of ['https://localhost./', 'https://198.18.0.1', 'https://224.0.0.1', 'https://192.0.0.8']) assert.equal(veiligeMonitorUrl(u), false, u)
  assert.equal(veiligeMonitorUrl('https://voorbeeld.be/status'), true)
  assert.equal(veiligeMonitorUrl('https://198.51.1.1'), true)
})

test('welk recht een knop nodig heeft', () => {
  for (const a of ['nieuw', 'notitie', 'story.nieuw', 'wf.nieuw', 'taak.nieuw', 'tijd.weg', 'bijlage.upload', 'bijlage.bewaar', 'bijlage.link']) assert.equal(rechtVoorActie(a), 'toevoegen', a)
  for (const a of ['wijzig', 'verplaats', 'wf.fase', 'care.factuur', 'heropen', 'afronden', 'zet', 'klaar', undefined]) assert.equal(rechtVoorActie(a), 'aanpassen', String(a))
  for (const a of ['verwijder', 'archiveer', 'project.archiveer', 'bijlage.weg', 'workflow.weg', 'care.uren_weg', 'wf.call_weg']) assert.equal(rechtVoorActie(a), 'verwijderen', a)
})

test('rapport-pdf: een naam met letters buiten Latin-1 geeft een geldige kop', () => {
  for (const naam of ['Auditrapport Škoda', 'Auditrapport Cœur']) {
    const kop = contentDisposition(`${naam}.pdf`, 'inline')
    assert.doesNotThrow(() => new Response('x', { headers: { 'Content-Disposition': kop } }))
    assert.ok(kop.includes(encodeURIComponent(naam)))
  }
})
