// Wat je typt blijft staan (projectkaart, link, map, klantfiche), en een bedrag dat we niet kunnen lezen wist nooit
// stil wat er stond.
// Draaien: npx tsx --test tests/projectkaart-en-bedragen.test.ts
import { open, server, vragen, meldingen, nep } from './hulp-scherm'
import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

const leeg = () => null
nep['./tijd-blok'] = { TijdBlok: leeg, RendabiliteitOverzicht: leeg }
nep['next/image'] = { __esModule: true, default: leeg }
beforeEach(() => { vragen.length = 0; meldingen.length = 0; server.antwoord = () => ({}) })

// ── Projectkaart ────────────────────────────────────────────────────────────
const DOEL = 'In een paar zinnen: het doel en de volgende stap.', NOTITIE = 'Wat gebeurde er, wat is de volgende stap?'
async function projectkaart() {
  const kaart = { id: 'k1', opdracht_id: null, bedrijf: 'nextgenmedia', soort: 'algemeen', fase: 'start', titel: 'Website', klant_naam: 'Proefklant', wie: [], deadline: null as string | null, omschrijving: 'Oud doel', fase_sinds: '2026-12-01T10:00:00Z', gearchiveerd_op: null }
  let los: (() => void) | null = null
  const stand = { wacht: false, stuk: false }
  server.antwoord = async (v) => {
    if (v.url.includes('kaart=k1') && !v.url.includes('tijd')) return stand.stuk ? new Error('De databank reageert even niet.') : { kaart: { ...kaart }, notities: [], contract: null, bijlagen: [], taken: [], briefing: null, briefing_json: null }
    if (v.body?.actie === 'wijzig') {
      const { actie, id, ...velden } = v.body
      void actie; void id
      if (stand.wacht) await new Promise<void>((r) => { los = r })
      Object.assign(kaart, velden)
      return { ok: true }
    }
    return v.url.includes('bedrijf=') ? { klaar: true, kaarten: [{ ...kaart, notities: 0 }], soorten: [{ key: 'algemeen', label: 'Algemeen', fases: [{ key: 'start', label: 'Start' }, { key: 'bezig', label: 'Bezig' }] }], lopend: [], team: ['Marco'], ik: 'Marco', zaakvoerder: false } : {}
  }
  const { ProjectenBord } = await import('@/app/admin/projecten/projecten-bord')
  const scherm = await open(React.createElement(ProjectenBord as never, { bedrijf: 'nextgenmedia' } as never))
  await scherm.klik(String(scherm.knoppen().find((k) => String(k).includes('Proefklant'))))
  return { scherm, kaart, stand, laatLos: async () => { los?.(); los = null; await scherm.rust() } }
}

test('projectkaart: een deadline kiezen en meteen verder typen, dan blijft staan wat je typte', async () => {
  const { scherm, kaart, stand, laatLos } = await projectkaart()
  const veld = (type: string, extra: (p: Record<string, unknown>) => boolean) => scherm.velden().find((x) => x.type === type && extra(x.props))!
  stand.wacht = true
  await veld('input', (p) => p.type === 'date').props.onFocus?.({})
  await veld('input', (p) => p.type === 'date').props.onChange({ target: { value: '2027-01-15' } })
  await scherm.rust()
  veld('input', (p) => p.type === 'date').props.onBlur?.({ target: { value: '2027-01-15' } })
  await scherm.rust()
  await veld('textarea', (p) => p.placeholder === DOEL).props.onChange({ target: { value: 'Oud doel en de homepagina eerst' } })
  await scherm.rust()
  await laatLos()
  assert.equal(kaart.deadline, '2027-01-15')
  assert.equal(scherm.waarde(DOEL), 'Oud doel en de homepagina eerst')
})

test('projectkaart: wat een collega intussen aanpaste, komt er wel in zolang je er zelf niet aan zat', async () => {
  const { scherm, kaart } = await projectkaart()
  kaart.omschrijving = 'Van een collega'
  await scherm.klik('2. Bezig')
  assert.equal(scherm.waarde(DOEL), 'Van een collega')
})

test('projectkaart: verversen mislukt na een gelukte bewaring, dan blijft de kaart open met je notitie', async () => {
  const { scherm, kaart, stand } = await projectkaart()
  await scherm.typ(NOTITIE, 'Klant belde, shoot naar februari')
  stand.stuk = true
  await scherm.klik('2. Bezig')
  assert.equal(kaart.fase, 'bezig')
  assert.equal(scherm.waarde(NOTITIE), 'Klant belde, shoot naar februari')
  assert.deepEqual(meldingen, ['fout: De databank reageert even niet.'])
})

// ── Bedragen ────────────────────────────────────────────────────────────────
const opdracht = { id: 'a1', title: 'Montage reels', description: null, service_slug: null, roles: ['editor'], status: 'in_progress', budget: 1250, payout: 1250, client_id: null, freelancer_id: 'f1', deadline: null, created_at: '2026-12-01T10:00:00Z', origin: 'admin', freelancers: null, clients: null }

for (const [getypt, verwacht] of [['1.300,-', 1300], ['1300 euro', null], ['€ 1.300 excl.', null], ['-1300', null], ['1.300,50', 1300.5]] as const) {
  test(`opdracht bewerken met "${getypt}": ${verwacht === null ? 'een melding, niets verstuurd' : verwacht}`, async () => {
    server.antwoord = () => ({ ok: true })
    const { AssignmentsClient } = await import('@/app/admin/assignments/assignments-client')
    const scherm = await open(React.createElement(AssignmentsClient as never, { initialAssignments: [structuredClone(opdracht)], partners: [{ id: 'f1', name: 'Proefpartner' }], clients: [], roleLabels: {} } as never))
    scherm.velden().find((x) => x.type === 'button' && x.props.title === 'Bewerken')!.props.onClick({})
    await scherm.rust()
    await scherm.typ('Bedrag (€)', getypt)
    await scherm.klik('Opslaan')
    const b = vragen.find((v) => v.body?.id === 'a1')?.body
    if (verwacht === null) {
      assert.equal(b, undefined)
      assert.match(scherm.tekst(), /Geef een geldig bedrag/)
      assert.equal(scherm.waarde('Bedrag (€)'), getypt)
    } else assert.deepEqual([b?.budget, b?.payout], [verwacht, verwacht])
  })
}

test('partner geeft werk door met een onleesbaar bedrag: een melding, het venster blijft open', async () => {
  server.antwoord = () => ({ id: 'n1' })
  const { PartnerAssignmentsClient } = await import('@/app/partner/assignments/assignments-client')
  const scherm = await open(React.createElement(PartnerAssignmentsClient as never, { assignments: [], initialAssignments: [], hourlyRate: 75, partner: { id: 'p', hourly_rate: 75 }, partnerId: 'p' } as never))
  scherm.velden().find((x) => x.type === 'button' && /btn-primary/.test(x.props.className ?? ''))!.props.onClick({})
  await scherm.rust()
  await scherm.klik('Wij doen werk voor jou')
  await scherm.typ('Bijv. Fotoshoot productlijn december', 'Drone-opname')
  const stuur = async () => { await scherm.velden().find((x) => x.type === 'form')!.props.onSubmit({ preventDefault() {} }); await scherm.rust() }
  await scherm.typ('500', '750 excl.')
  await stuur()
  assert.equal(vragen.some((v) => v.body), false)
  assert.match(scherm.tekst(), /Geef een geldig bedrag/)
  await scherm.typ('500', '750,-')
  await stuur()
  assert.equal(vragen.find((v) => v.body)?.body.proposed_budget, 750)
})

test('klantfiche: na Opslaan meteen opnieuw openen toont wat je net bewaarde', async () => {
  const klant = { id: 'k1', company_name: 'Bakkerij Voorbeeld', contact_name: 'Jan', niche: null, website_url: null }
  const { ClientEditForm } = await import('@/app/admin/clients/[id]/client-edit-form')
  const scherm = await open(React.createElement(ClientEditForm as never, { client: klant, services: ['ads'], serviceContracts: { ads: { start_month: '2026-01', contract_months: 12 } }, socialConfig: {}, adsConfig: { budget: 1500 }, webdesignConfig: {} } as never))
  await scherm.klik('Klant & diensten bewerken')
  await scherm.typ('Straat en nummer', 'Kerkstraat 1')
  await scherm.typ('500', '1500 per maand')
  await scherm.klik(scherm.knoppen().find((k) => /Opslaan|Bewaren/.test(String(k)))!)
  assert.match(scherm.tekst(), /Geef een geldig bedrag/)
  assert.equal(vragen.length, 0)
  await scherm.typ('500', '1.600,-')
  await scherm.klik(scherm.knoppen().find((k) => /Opslaan|Bewaren/.test(String(k)))!)
  assert.equal(vragen[0].body.ads_budget, 1600)
  await scherm.klik('Klant & diensten bewerken')
  assert.equal(scherm.waarde('Straat en nummer'), 'Kerkstraat 1')
})

// ── Link en map ─────────────────────────────────────────────────────────────
test('een link die niet bewaard raakte, staat er nog met zijn naam', async () => {
  const { WerkBijlagen } = await import('@/app/admin/projecten/werk-blok')
  let stuk = true
  const post = async () => { if (stuk) throw new Error('De databank reageert even niet.') }
  const scherm = await open(React.createElement(WerkBijlagen as never, { bijlagen: [], post, open: (x: string) => x, onVernieuw() {} } as never))
  await scherm.klik('Link')
  await scherm.typ('Link', 'https://proef.test/map')
  await scherm.typ('Naam van de link', 'Ruwe beelden')
  await scherm.klik('Link toevoegen')
  assert.deepEqual([scherm.waarde('Link'), scherm.waarde('Naam van de link')], ['https://proef.test/map', 'Ruwe beelden'])
  stuk = false
  await scherm.klik('Link toevoegen')
  assert.ok(!scherm.velden().some((x) => x.props['aria-label'] === 'Naam van de link'), 'bewaard: het veld is dicht')
})

test('klantapp, nieuwe map: valt het netwerk weg, dan een melding en alles blijft staan', async () => {
  const { MappenOverzicht } = await import('@/app/portal/bestanden/mappen-overzicht')
  const scherm = await open(React.createElement(MappenOverzicht as never, { mappen: [], losAantal: 0, losVoorbeeld: null, magBeheren: true } as never))
  await scherm.klik('Nieuwe map')
  const veld = 'Naam van de map, bv. “Toonzaal maart”'
  await scherm.typ(veld, 'Toonzaal maart')
  const echt = globalThis.fetch
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
  try { await scherm.klik('Map maken') } finally { globalThis.fetch = echt }
  assert.match(scherm.tekst(), /De map kon niet gemaakt worden/)
  assert.equal(scherm.waarde(veld), 'Toonzaal maart')
  assert.equal(scherm.velden().find((x) => x.type === 'button' && x.tekst === 'Map maken')?.props.disabled, false)
})
