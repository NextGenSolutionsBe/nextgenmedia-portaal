// Wat het mailvenster doorstuurt wordt nagekeken vóór er iets vertrekt (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/mail-verzoek.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { geldigeKnopLink, geldigeOntvanger, mailSleutel } from '../lib/email-verzoek'
import { buildEmailHtml } from '../lib/email-html'
import { vorigePoging } from '../lib/nieuwsbrieven'
import { naamMetExtensie, valideerAntwoorden, type Veld } from '../lib/formulieren/model'

const adres = (n: string) => [n, 'voorbeeld.test'].join('@')

test('ontvanger: één adres, eventueel met een naam ervoor', () => {
  assert.equal(geldigeOntvanger(adres('jan')), true)
  assert.equal(geldigeOntvanger(`Jan <${adres('jan')}>`), true)
  for (const f of ['jan', `${adres('jan')}, ${adres('piet')}`, `${adres('jan')};${adres('piet')}`, '<jan>', `Jan <${adres('jan')}> x`]) assert.equal(geldigeOntvanger(f), false, f)
})

test('knop: webadres, mail of telefoon, nooit een script of een losse aanhaling', () => {
  for (const l of ['https://app.test/sign/abc?x=1&y=2', 'http://klant.test', 'mailto:' + adres('info'), 'tel:+3211223344']) assert.equal(geldigeKnopLink(l), true, l)
  for (const l of ['javascript:alert(1)', 'klant.test', '{{contract_link}}', 'https://x.test/" onclick="x', 'https://x.test/a b']) assert.equal(geldigeKnopLink(l), false, l)
})

test('een aanhalingsteken in een link breekt nooit uit het attribuut, in elke huisstijl', () => {
  for (const merk of ['nextgenmedia', 'nextgensolutions'] as const) {
    const html = buildEmailHtml({ bodyText: 'Dag', ctaText: 'Open', ctaLink: 'https://x.test/" style="x', cta2Text: 'Meer', cta2Link: 'https://y.test/" style="y', merk })
    assert.ok(!html.includes('x.test/" style') && !html.includes('y.test/" style'))
    assert.ok(html.includes('x.test/&quot;') && html.includes('y.test/&quot;'))
  }
})

test('sleutel bij de provider: dezelfde mail zelfde sleutel, een aangepaste mail een andere', () => {
  const a = mailSleutel('poging-123', ['a', 'b', null])
  assert.equal(a, mailSleutel('poging-123', ['a', 'b', null]))
  assert.notEqual(a, mailSleutel('poging-123', ['a', 'c', null]))
  assert.notEqual(a, mailSleutel('poging-124', ['a', 'b', null]))
  assert.equal(mailSleutel(null, ['a']), null)
  assert.ok(mailSleutel('x'.repeat(64), ['a'])!.length < 200)
})

test('nieuwsbrief: een afgebroken poging mag opnieuw, een lopende niet, na een dag is het onzeker', () => {
  const nu = new Date('2026-12-25T12:00:00Z')
  const min = (n: number) => new Date(nu.getTime() - n * 60_000).toISOString()
  assert.equal(vorigePoging({ status: 'mislukt', created_at: min(1) }, nu), 'opnieuw')
  assert.equal(vorigePoging({ status: 'bezig', created_at: min(2) }, nu), 'overslaan')
  assert.equal(vorigePoging({ status: 'bezig', created_at: min(11) }, nu), 'opnieuw')
  assert.equal(vorigePoging({ status: 'bezig', created_at: min(24 * 60) }, nu), 'onzeker')
  assert.equal(vorigePoging({ status: 'verstuurd', created_at: min(60) }, nu), 'overslaan')
})

test('formulier: de naam krijgt de extensie die de server aanvaardde', () => {
  assert.equal(naamMetExtensie('briefing.exe', 'a/b/c.pdf'), 'briefing.pdf')
  assert.equal(naamMetExtensie('briefing', 'a/b/c.pdf'), 'briefing.pdf')
  assert.equal(naamMetExtensie('briefing.pdf.html', 'a/b/c.pdf'), 'briefing.pdf.pdf')
  for (const [n, p] of [['LOGO.PDF', 'x/c.pdf'], ['foto.jpeg', 'x/c.jpeg'], ['Plan v2.0 (def).zip', 'x/c.zip']]) assert.equal(naamMetExtensie(n, p), n)
  const veld = { id: 'b', type: 'bestand', label: 'Bestand', verplicht: true } as Veld
  const r = valideerAntwoorden([veld], { b: [{ pad: 'f/l/u.pdf', naam: 'factuur.exe', grootte: 10 }] }, { padPrefix: 'f/l/' })
  assert.equal((r.schoon.b as { naam: string }[])[0].naam, 'factuur.pdf')
})
