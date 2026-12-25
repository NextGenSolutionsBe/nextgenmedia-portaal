// Een klantgebruiker zonder aangevinkte rechten krijgt niet ineens alles (security review, 25 dec 2026).
// Uitvoeren: npx tsx --test tests/portaal-rechten-leeg.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { can, metStandaard, sanitizePermissions, PORTAL_MODULES, STANDAARD_AAN } from '../lib/portal-permissions'
import { ontvangersVan } from '../lib/opleveringen-ontvangers'

test('lege rechten = enkel wat standaard aan staat', () => {
  for (const leeg of [{}, null, sanitizePermissions({}), sanitizePermissions({ onbekend: { view: true } })]) {
    for (const m of PORTAL_MODULES) assert.equal(can(metStandaard(leeg), m, 'view'), STANDAARD_AAN.includes(m), m)
  }
})

test('mailen over een oplevering: wie geen rechten heeft, staat er niet als ontvanger bij', () => {
  const mail = (n: string) => [n, 'voorbeeld.test'].join('@')
  const uit = ontvangersVan({ klantEmail: null, eigenaar: null, gebruikers: [
    { email: mail('leeg'), name: 'Leeg', active: true, permissions: {} },
    { email: mail('wel'), name: 'Wel', active: true, permissions: { opleveringen: { view: true } } },
  ] })
  const standaard = STANDAARD_AAN.includes('opleveringen')
  assert.equal(uit.find((o) => o.email === mail('leeg'))!.kan, standaard)
  assert.equal(uit.find((o) => o.email === mail('wel'))!.kan, true)
})
