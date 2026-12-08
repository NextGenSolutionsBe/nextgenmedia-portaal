import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  leesMetaRijen, nieuwGenoeg, telSleutel, klantNaam, kaartTitel, contactRegels, leadNotitie, leadDag,
  sheetIdUit, gidUit, googleFoutTekst, vraagLabel, antwoordLabel, zonderVoorvoegsel, leesTijd,
} from '../lib/leads/meta-sheet'

const KOPPEN = ['id', 'created_time', 'ad_id', 'ad_name', 'adset_id', 'adset_name', 'campaign_id', 'campaign_name', 'form_id', 'form_name', 'is_organic', 'platform', 'waar_wil_je_vooral_aan_werken?', 'email', 'full_name', 'phone_number', 'inbox_url', 'lead_status']
const rij = (o: Partial<Record<string, string>>) => KOPPEN.map((k) => o[k] ?? '')

test('een rij van Meta wordt een nette lead', () => {
  const [l] = leesMetaRijen([KOPPEN, rij({
    id: 'l:1234567890', created_time: '2026-12-08T13:37:00+0000', campaign_name: 'Leads december', ad_name: 'Reel 1',
    form_name: 'Gratis strategiegesprek', is_organic: 'false', platform: 'ig', 'waar_wil_je_vooral_aan_werken?': 'meer_klanten_via_sociale_media',
    email: ' Jan@Voorbeeld.BE ', full_name: 'Jan Peeters', phone_number: 'p:+32470123456', inbox_url: 'https://business.facebook.com/latest/inbox/1',
  })])
  assert.equal(l.id, '1234567890')
  assert.equal(l.email, 'jan@voorbeeld.be')
  assert.equal(l.telefoon, '+32470123456')
  assert.equal(l.platform, 'Instagram')
  assert.equal(l.organisch, false)
  assert.equal(l.aangemaakt, '2026-12-08T13:37:00.000Z')
  assert.deepEqual(l.antwoorden, [{ vraag: 'Waar wil je vooral aan werken?', antwoord: 'Meer klanten via sociale media' }])
  assert.equal(l.test, false)
  assert.equal(klantNaam(l), 'Jan Peeters')
  assert.equal(kaartTitel(l), 'Meer klanten via sociale media')
  assert.deepEqual(contactRegels(l), ['Contact: Jan Peeters', 'E-mail: jan@voorbeeld.be', 'Telefoon: +32470123456'])
  const n = leadNotitie(l)
  assert.match(n, /^Lead uit een Meta-advertentie via Instagram/)
  assert.match(n, /Waar wil je vooral aan werken: Meer klanten via sociale media/)
  assert.match(n, /Campagne: Leads december/)
  assert.match(n, /Openen in Meta: https:\/\/business\.facebook\.com/)
  assert.equal(leadDag(l), '2026-12-08')
})

test('lege kolomnamenrij, rijen zonder id of zonder contact en dubbels vallen weg', () => {
  assert.deepEqual(leesMetaRijen([]), [])
  assert.deepEqual(leesMetaRijen([KOPPEN]), [])
  const leads = leesMetaRijen([KOPPEN,
    rij({ id: '', full_name: 'Geen id' }),
    rij({ id: '1' }),
    rij({ id: '2', email: 'a@b.be' }),
    rij({ id: '2', email: 'a@b.be' }),
    rij({ id: '3', email: 'geen-mail', phone_number: '0470 12 34 56' }),
  ])
  assert.deepEqual(leads.map((l) => l.id), ['2', '3'])
  assert.equal(leads[1].email, '', 'ongeldig e-mailadres = leeg')
})

test('testleads van Meta worden herkend', () => {
  const [l] = leesMetaRijen([KOPPEN, rij({ id: '9', full_name: '<test lead: dummy data for full_name>', email: 'test@meta.com' })])
  assert.equal(l.test, true)
})

test('kolommen in een andere volgorde en hoofdletters werken ook', () => {
  const [l] = leesMetaRijen([['Full_Name', 'EMAIL', 'ID', 'Company_Name', 'Welk budget?'], ['Sara Jansens', 'sara@firma.be', '77', 'Firma BV', '1000-2000']])
  assert.equal(l.id, '77')
  assert.equal(klantNaam(l), 'Firma BV', 'bedrijf gaat voor als Meta het vroeg')
  assert.ok(contactRegels(l).includes('Bedrijf: Firma BV'))
  assert.deepEqual(l.antwoorden, [{ vraag: 'Welk budget?', antwoord: '1000-2000' }])
})

test('startdatum: oudere leads blijven liggen, zonder tijd altijd mee', () => {
  assert.equal(nieuwGenoeg({ aangemaakt: '2026-11-20T10:00:00.000Z' }, '2026-11-30T23:00:00.000Z'), false)
  assert.equal(nieuwGenoeg({ aangemaakt: '2026-12-08T10:00:00.000Z' }, '2026-11-30T23:00:00.000Z'), true)
  assert.equal(nieuwGenoeg({ aangemaakt: null }, '2026-11-30T23:00:00.000Z'), true)
  assert.equal(nieuwGenoeg({ aangemaakt: '2020-01-01T00:00:00.000Z' }, null), true)
})

test('telefoonnummers vergelijken los van schrijfwijze', () => {
  assert.equal(telSleutel('+32 470 12 34 56'), telSleutel('0470/12.34.56'))
  assert.equal(telSleutel('Telefoon: +32470123456'), '470123456')
  assert.equal(telSleutel('12'), '')
})

test('titel zonder kort antwoord = het formulier, anders een vaste tekst', () => {
  assert.equal(kaartTitel({ antwoorden: [{ vraag: 'X', antwoord: 'a'.repeat(120) }], formulier: 'Formulier A' }), 'Formulier A')
  assert.equal(kaartTitel({ antwoorden: [], formulier: '' }), 'Lead uit Meta-advertentie')
})

test('notitie bij een tweede aanvraag noemt ook het contact', () => {
  const [l] = leesMetaRijen([KOPPEN, rij({ id: '5', full_name: 'Jan', email: 'jan@x.be', platform: 'fb' })])
  const n = leadNotitie(l, true)
  assert.match(n, /^Nieuwe aanvraag uit een Meta-advertentie via Facebook/)
  assert.match(n, /E-mail: jan@x\.be/)
})

test('kleine hulpjes', () => {
  assert.equal(zonderVoorvoegsel('ag:123'), '123')
  assert.equal(zonderVoorvoegsel('+32470'), '+32470')
  assert.equal(vraagLabel('welk_budget_heb_je?'), 'Welk budget heb je?')
  assert.equal(antwoordLabel('ja,_graag'), 'Ja, graag')
  assert.equal(antwoordLabel('Gewoon een zin_met underscore'), 'Gewoon een zin_met underscore')
  assert.equal(leesTijd('geen datum'), null)
})

test('link van het blad lezen', () => {
  const link = 'https://docs.google.com/spreadsheets/d/14Lz3vYtAxYjggDDKfyNBN3BvPYHWurSMRZkOgbjbc7Q/edit?pli=1&gid=0#gid=0'
  assert.equal(sheetIdUit(link), '14Lz3vYtAxYjggDDKfyNBN3BvPYHWurSMRZkOgbjbc7Q')
  assert.equal(gidUit(link), 0)
  assert.equal(gidUit('https://docs.google.com/spreadsheets/d/abc/edit#gid=123456'), 123456)
  assert.equal(sheetIdUit('geen link'), null)
})

test('fouten van Google in mensentaal, met de link om de API aan te zetten', () => {
  const t = googleFoutTekst(403, 'Google Sheets API has not been used in project 123 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/sheets.googleapis.com/overview?project=123 then retry.')
  assert.match(t, /Google Sheets API staat nog niet aan/)
  assert.match(t, /https:\/\/console\.developers\.google\.com\/apis\/api\/sheets\.googleapis\.com\/overview\?project=123/)
  assert.match(googleFoutTekst(400, 'invalid_grant Token has been expired or revoked.'), /opnieuw/)
  assert.match(googleFoutTekst(403, 'The caller does not have permission'), /eigenaar/)
  assert.match(googleFoutTekst(404, ''), /bestaat niet/)
})
