// Controle dat ClickUp echt uit staat (versie 3, 28 nov 2026: de app gebruikt
// enkel nog haar eigen Agenda). Ook met een sleutel in de omgeving mag er geen
// enkel verzoek naar api.clickup.com vertrekken. Geen schrijfacties.
// Uitvoeren: npx tsx --env-file=.env.local tests/clickup-controle.ts
import { CLICKUP_UIT, clickupConfigured, clickupTest, lijstToegang, findMemberId, isTaskGone } from '../lib/clickup'

let verzoeken = 0
const echteFetch = globalThis.fetch
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  if (String(typeof input === 'string' || input instanceof URL ? input : input.url).includes('api.clickup.com')) verzoeken++
  return echteFetch(input, init)
}) as typeof fetch

async function main() {
  console.log('ClickUp uit     ', CLICKUP_UIT, '(verwacht: true)')
  console.log('geconfigureerd  ', clickupConfigured(), `(verwacht: false, ook met sleutel: ${process.env.CLICKUP_API_KEY ? 'sleutel aanwezig' : 'geen sleutel'})`)
  console.log('verbinding      ', await clickupTest().then(() => 'antwoord (fout!)', (e) => `geweigerd: ${e instanceof Error ? e.message : e}`), '(verwacht: geweigerd)')
  console.log('lijst           ', await lijstToegang('901515744532'), '(verwacht: geen "ok")')
  console.log('lid Bram        ', await findMemberId('Bram Reinquin'), '(verwacht: null)')
  console.log('taak weg regex  ', isTaskGone(new Error('ClickUp GET /task/x → 401: {"err":"Team not authorized","ECODE":"OAUTH_027"}')), '(verwacht: true)')
  console.log('verzoeken       ', verzoeken, '(verwacht: 0)')
  if (verzoeken !== 0 || clickupConfigured()) process.exit(1)
}
main().catch((e) => { console.error(e); process.exit(1) })
