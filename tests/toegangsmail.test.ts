// De toegangsmail voor een nieuw subaccount: vertrekt ze niet, dan komt de reden terug en blijft het venster
// met het wachtwoord open. Opnieuw sturen gebruikt dezelfde sleutel (review 25 dec 2026).
// Uitvoeren: npx tsx --test tests/toegangsmail.test.ts
import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { stuurToegangsmail } from '../app/admin/clients/[id]/toegangsmail'

const echt = globalThis.fetch
let verzoeken: { url: string; body: Record<string, unknown> }[] = []
let antwoord: () => Response = () => Response.json({ ok: true })
beforeEach(() => {
  verzoeken = []
  globalThis.fetch = (async (url: string, opties: { body: string }) => { verzoeken.push({ url, body: JSON.parse(opties.body) }); return antwoord() }) as unknown as typeof fetch
})
afterEach(() => { globalThis.fetch = echt })

const EMAIL = ['ann', 'voorbeeld.test'].join('@')
const mail = { naam: 'Ann', email: EMAIL, wachtwoord: 'tijdelijk-123', clientId: 'k1', klant: 'Bakkerij Test', loginLink: 'https://app.test/login', sleutel: 'sleutel-1' }

test('vertrokken: geen reden, en de mail is dezelfde als vroeger', async () => {
  antwoord = () => Response.json({ ok: true })
  assert.equal(await stuurToegangsmail(mail), null)
  assert.equal(verzoeken[0].url, '/api/admin/email/send')
  assert.deepEqual(verzoeken[0].body, {
    to_email: EMAIL, to_client_id: 'k1', subject: 'Toegang tot NextGenMedia portaal', cta_text: 'Inloggen', cta_link: 'https://app.test/login', kind: 'generic', verzend_sleutel: 'sleutel-1',
    body: `Beste Ann,\n\nJe hebt toegang gekregen tot het NextGenMedia klantenportaal van Bakkerij Test.\n\nLogin: ${EMAIL}\nTijdelijk wachtwoord: tijdelijk-123\n\nLog in via de knop hieronder en wijzig daarna je wachtwoord.\n\nMet vriendelijke groet,\nNextGenMedia`,
  })
  await stuurToegangsmail({ ...mail, naam: '' })
  assert.match(String(verzoeken[1].body.body), new RegExp(`^Beste ${EMAIL},`))
})

test('geweigerd of geen verbinding: de reden, en opnieuw proberen met dezelfde sleutel', async () => {
  antwoord = () => Response.json({ error: 'Te veel mails vandaag.' }, { status: 429 })
  assert.equal(await stuurToegangsmail(mail), 'Te veel mails vandaag.')
  antwoord = () => new Response('<html>', { status: 502 })
  assert.equal(await stuurToegangsmail(mail), 'Verzenden mislukt.')
  antwoord = () => { throw new TypeError('fetch failed') }
  assert.equal(await stuurToegangsmail(mail), 'Geen verbinding met de server.')
  antwoord = () => Response.json({ ok: true })
  assert.equal(await stuurToegangsmail(mail), null)
  assert.deepEqual(new Set(verzoeken.map((v) => v.body.verzend_sleutel)), new Set(['sleutel-1']))
})

test('de vorige poging loopt nog: wachten en opnieuw klikken, niet vernieuwen (dan is het wachtwoord weg)', async () => {
  antwoord = () => Response.json({ error: 'Deze mail wordt al verstuurd. Wacht even en vernieuw de pagina.' }, { status: 409 })
  const reden = await stuurToegangsmail(mail)
  assert.match(reden ?? '', /Wacht een minuut en klik dan nog eens op Mail opnieuw versturen/)
  assert.doesNotMatch(reden ?? '', /vernieuw/)
  // Intussen vertrokken: de tweede klik meldt dat het gelukt is, met dezelfde sleutel.
  antwoord = () => Response.json({ ok: true, al_verstuurd: true })
  assert.equal(await stuurToegangsmail(mail), null)
  assert.deepEqual(verzoeken.map((v) => v.body.verzend_sleutel), ['sleutel-1', 'sleutel-1'])
})
