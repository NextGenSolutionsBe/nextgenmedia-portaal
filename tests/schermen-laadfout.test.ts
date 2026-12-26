// Kan een scherm zijn gegevens even niet laden, dan zegt het dat, met een knop om het opnieuw te proberen. Nooit "Nog geen …",
// een lege lijst, een wieltje dat blijft draaien of de cijfers van een andere keuze. Per scherm: eerst een storing, dan lukt het.
// Uitvoeren: npx tsx --test tests/schermen-laadfout.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { meldingen, nep, open, server, vragen } from './hulp-scherm'
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

const leeg = () => null, el = React.createElement
Object.assign(nep, {
  sonner: { toast: Object.assign((t: string) => meldingen.push(t), { success: (t: string) => meldingen.push(t), error: (t: string) => meldingen.push(`fout: ${t}`), warning: (t: string) => meldingen.push(t), info: (t: string) => meldingen.push(t) }) },
  'next/dynamic': { __esModule: true, default: () => leeg }, 'react-dom': { createPortal: (kind: unknown) => kind },
  '@/components/admin/persoon-foto': { PersoonFoto: leeg, PersoonKnop: leeg },
  '@/app/admin/materiaal/dialogen': { Modal: (p: any) => el('div', null, p.children, p.voet) },
  '@/app/admin/instellingen/ui': { Dialoog: (p: any) => el('div', null, p.children), Bevestig: leeg, INP: '', Kop: leeg, datumTijd: String }, './ui': { Kop: leeg, INP: '', datumTijd: String },
  '@/components/admin/handtekening-vak': { HandtekeningVak: leeg },
  './week-kalender': { WeekKalender: leeg }, './bestanden': {}, './item-venster': {},
})
const niets = { addEventListener() {}, removeEventListener() {} }
Object.assign(globalThis, {
  setInterval: () => 0, requestAnimationFrame: () => 0,
  window: { ...niets, innerWidth: 1400, location: { search: '', pathname: '/admin', href: '' }, history: { replaceState() {} }, matchMedia: () => ({ matches: false, ...niets }) },
  document: { ...niets, body: { style: {} }, visibilityState: 'visible' }, localStorage: { getItem: () => null, setItem() {} }, sessionStorage: { getItem: () => null, setItem() {} },
})
const van = (pad: string) => require(`../${pad}`) as any
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const STORING = 'Er ging iets mis. Probeer het opnieuw of neem contact op als het blijft gebeuren.', OPNIEUW = 'Opnieuw proberen'
const boom = { ik: 'p', isAdmin: true, spaces: [], mappen: [], lijsten: [], docs: [], bestanden: [], leden: {}, personen: [{ id: 'p', naam: 'Ann', actief: true, user_id: 'u' }], zaakvoerders: ['p'], labels: [], klanten: [], klantKleuren: {}, klantBedrijf: {}, rechten: { toevoegen: true, aanpassen: true }, pipeline: { nieuw: true } }
const nu = '2026-12-10T10:00:00Z', notitie = { id: 'n', tekst: 'Gebeld', soort: 'notitie', auteur: 'Ann', auteur_naam: 'Ann', created_at: nu }
const stand = { stand: 'getekend', op: nu }, akkoord = { tekst: 'cijfers', wijzigingen: [], stand: { getekend: 3, volledig: true, laatsteVolledig: null, per: { marco: stand, bram: stand, chiara: stand } } }

/** Per scherm: hoe het opent, wat er bij een storing NIET mag staan, het goede antwoord en wat er dan wel staat. */
const SCHERMEN: { naam: string; scherm: () => React.ReactElement; nooit: RegExp; goed: (url: string) => unknown; dan: RegExp }[] = [
  { naam: 'agenda: Completed', scherm: () => el(van('app/admin/agenda/extra').AfgevinktPaneel, { boom, onSluit() {}, onOpen() {}, onVernieuw() {} }), nooit: /Nog niets completed/, goed: () => ({ items: [], volgende: null }), dan: /Nog niets completed/ },
  { naam: 'agenda: een bestaande kaart kiezen', scherm: () => el(van('app/admin/agenda/pipeline-keuze').PipelineVelden, { boom, titel: 'x', lijstId: null, enkelBestaand: true, toonFout: false, onStand() {} }), nooit: /Geen lopende kaart gevonden/, goed: () => ({ kaarten: [{ id: 'k', naam: 'Atelier (website)', fase: 'Afspraak' }] }), dan: /Atelier/ },
  { naam: 'taken bij een kaart', scherm: () => el(van('components/admin/clickup-taken').ClickupTaken, { api: '/api/admin/opdrachten/k/taken', waarbij: 'opdracht', standaardMerk: null }), nooit: /Nog geen taken/, goed: () => ({ taken: [], statusFout: null }), dan: /Nog geen taken/ },
  { naam: 'kaartvenster: Taken en Activiteit', scherm: () => el(Kaart), nooit: /Geen open taken|Nog niets gebeurd|Nog geen notities/, goed: (u) => (u.endsWith('/taken') ? { taken: [], statusFout: null } : { notities: [notitie] }), dan: /Geen open taken[\s\S]*Gebeld/ },
  { naam: 'contracttypes', scherm: () => el(van('app/admin/contracts/contracttypes-beheer').ContracttypesBeheer, { onSluit() {}, onHernoemd() {}, onGewijzigd() {} }), nooit: /Geen contracttypes/, goed: () => ({ types: [{ id: 'a', naam: 'Websitecontract', actief: true, aantal: 2 }] }), dan: /Websitecontract/ },
  { naam: 'logboek', scherm: () => el(van('app/admin/instellingen/sectie-logboek').SectieLogboek), nooit: /Geen activiteit/, goed: () => ({ rijen: [], totaal: 0, perPagina: 50, groepen: [] }), dan: /Geen activiteit/ },
  { naam: 'instellingen per bedrijf', scherm: () => el(van('components/admin/projecten/instellingen-per-bedrijf').ReminderSettings, { onClose() {} }), nooit: /NextGenMedia/, goed: () => ({ pipelines: [{ id: 'p1', key: 'nextgenmedia', name: 'NextGenMedia', reminder_enabled: false }] }), dan: /NextGenMedia/ },
  { naam: 'verkoopstatistieken', scherm: () => el(van('app/admin/verkoopstatistieken/statistieken-client').StatistiekenClient), nooit: /Cold calls/, goed: () => STATS, dan: /Cold calls/ },
  { naam: 'Shoot planner', scherm: () => el(van('app/admin/shoots/shoot-planner').ShootPlanner, { magToevoegen: true }), nooit: /Nog geen shoots ingepland|Laden…/, goed: () => ({ shoots: [] }), dan: /Nog geen shoots ingepland/ },
  { naam: 'contracten naar het archiefadres', scherm: () => el(van('app/admin/contracts/legal-verzending/verzending-client').VerzendingClient), nooit: /Alles is verstuurd/, goed: () => ({ items: [], samenvatting: { totaal: 3, verstuurd: 3, mislukt: 0, nogTeDoen: 0, zonderCertificaat: [], mislukteContracten: [] } }), dan: /Alles is verstuurd/ },
  {
    naam: 'vesting: de handtekeningen', scherm: () => el(van('app/admin/vesting/overzicht/delen').Akkoord, { onderwerp: 'contract', id: U(1), akkoord, vennoten: { marco: 'Marco', bram: 'Bram', chiara: 'Chiara' }, ik: null, laatste: null, onLaatste() {}, onGetekend() {}, uitleg: '' }),
    nooit: /Nog niet getekend/, goed: () => ({ handtekeningen: [{ id: 'h', vennoot: 'bram', inhoud_tekst: 'vorige cijfers', beschrijving: 'Contract', getekend_op: nu, handtekening: 'x' }] }), dan: /Toon eerdere versies \(1\)/,
  },
]
const STATS = {
  jaar: 2027, maand: 0, jaren: [2027], maanden: [], periode: '2027', personen: [], perPersoon: [], ranglijst: [], geclosed: [], omzet: null, waardePerPersoon: null, waardeTotaal: null, uitkomstLabel: {},
  totaal: { seconden: 0, belletjes: 0, terugbellen: 0, nietOpgenomen: 0, geenInteresse: 0, afspraken: 0, geenHit: 0, geclosed: 0, closingRate: null, afspraakPerBelletje: null },
}
/** Taken en Activiteit samen, zoals in het kaartvenster. */
function Kaart() {
  const { useKaartTaken, KaartTaken, KaartActiviteit } = van('app/admin/opdrachten/kaart-activiteit')
  const { taken, setTaken, statusFout, mislukt, laad } = useKaartTaken('k')
  const deel = { opdrachtId: 'k', merk: 'nextgenmedia', klant: 'Atelier', context: null, taken }
  return el('div', null, el(KaartTaken, { ...deel, setTaken, statusFout, mislukt, laad }), el(KaartActiviteit, { ...deel, ik: null, gebeurtenissen: [] }))
}

beforeEach(() => { vragen.length = 0; meldingen.length = 0 })
const telt = (s: { knoppen: () => unknown[] }) => s.knoppen().filter((k) => k === OPNIEUW).length
const wacht = async (s: { rust: () => Promise<void> }) => { await new Promise((r) => setTimeout(r, 20)); await s.rust() }

for (const x of SCHERMEN) {
  test(`${x.naam}: niet te laden = dat staat er, en opnieuw proberen toont wat er is`, async () => {
    server.antwoord = () => new Error(STORING)
    const s = await open(x.scherm())
    await wacht(s)
    assert.ok(telt(s) >= 1, `geen knop: ${s.tekst().slice(0, 200)}`)
    assert.doesNotMatch(s.tekst(), x.nooit)
    server.antwoord = (v) => x.goed(v.url)
    while (telt(s)) { const n = telt(s); await s.klik(OPNIEUW); await wacht(s); assert.ok(telt(s) < n, 'de knop bleef staan') }
    assert.match(s.tekst(), x.dan)
  })
}

test('logboek: opnieuw proberen na een andere filter vraagt pagina 1, niet de pagina waar je stond', async () => {
  const rij = (n: number) => ({ id: `r${n}`, created_at: nu, actor_email: 'ann', actor_role: null, action: 'login', summary: `Regel ${n}`, entity_type: null, entity_id: null, ip: null, metadata: {} })
  let stuk = false
  server.antwoord = (v) => {
    if (stuk) return new Error(STORING)
    const q = new URL(v.url, 'http://x').searchParams, login = q.get('actie') === 'login', p = Number(q.get('pagina'))
    return { rijen: login ? (p === 1 ? [rij(1)] : []) : [rij(p * 100)], totaal: login ? 1 : 120, perPagina: 50, groepen: ['login'] }
  }
  const s = await open(el(van('app/admin/instellingen/sectie-logboek').SectieLogboek))
  await wacht(s)
  for (const p of [2, 3]) { s.velden().filter((x) => x.type === 'button' && x.props.className?.includes('h-7 w-7'))[1].props.onClick({}); await wacht(s); assert.match(s.tekst(), new RegExp(`pagina ${p} van 3`)) }
  stuk = true
  s.velden().find((x) => x.type === 'select')!.props.onChange({ target: { value: 'login' } }); await wacht(s)
  assert.equal(telt(s), 1)
  // De pijlen tellen verder vanaf de pagina van de vorige filter: zolang er niets geladen is, staan ze er niet.
  assert.equal(s.velden().filter((x) => x.type === 'button' && x.props.className?.includes('h-7 w-7')).length, 0)
  assert.doesNotMatch(s.tekst(), /pagina \d van/)
  stuk = false
  await s.klik(OPNIEUW); await wacht(s)
  assert.match(vragen[vragen.length - 1].url, /pagina=1&actie=login/)
  assert.match(s.tekst(), /Regel 1/)
})

test('Projecten: is het archief niet te laden, dan staat het gewone bord er niet als archief', async () => {
  const { ProjectenBord } = van('app/admin/projecten/projecten-bord')
  const kaart = { id: 'k1', titel: 'Website', klant_naam: 'Atelier', soort: 'webdesign', fase: 'intake', bedrijf: 'nextgenmedia', wie: [], deadline: null, notities: 0, taken_open: 0, fase_sinds: nu, created_at: nu, gearchiveerd_op: null }
  const bord = (kaarten: object[]) => ({ klaar: true, kaarten, soorten: [{ key: 'webdesign', label: 'Webdesign', fases: [{ key: 'intake', label: 'Intakegesprek' }] }], team: [], zaakvoerder: false, ik: null, lopend: [] })
  let stuk = false
  server.antwoord = (v) => (v.url.includes('archief=1') ? (stuk ? new Error(STORING) : bord([{ ...kaart, klant_naam: 'Oude klant', gearchiveerd_op: nu }])) : bord([kaart]))
  const s = await open(el(ProjectenBord, { bedrijf: 'nextgenmedia' }))
  await wacht(s)
  assert.match(s.tekst(), /Atelier/)
  stuk = true
  await s.klik('Archief'); await wacht(s)
  assert.doesNotMatch(s.tekst(), /Atelier/)
  assert.equal(telt(s), 1)
  stuk = false
  await s.klik(OPNIEUW); await wacht(s)
  assert.match(s.tekst(), /Oude klant/)
  assert.equal(telt(s), 0)
})
