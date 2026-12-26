// Overzichten, tellers en lijsten die vroeger leeg terugkwamen als de databank even niet antwoordde: "niets gebruikt
// deze maand", "geen open taken", "nog niet gebeld", een winst zonder kosten. Nu is niet gelezen een fout, nooit een
// leeg antwoord. Een tabel die nog niet bestaat (vóór een migratie) telt wel nog altijd als leeg.
// Uitvoeren: npx tsx --test tests/niet-gelezen-nooit-niets.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'
import { STANDAARD_WERKING } from '../lib/werking/instellingen'

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [IK, KLANT, KAART, MEETING] = [1, 20, 30, 40].map(U)
const nu = new Date().toISOString(), dag = nu.slice(0, 10), straks = new Date(Date.now() + 5 * 86_400_000).toISOString()

const M = Module as unknown as { _load: (req: string, ...rest: unknown[]) => unknown }, origineel = M._load
M._load = function (req: string, ...rest: unknown[]) {
  if (req === 'server-only') return {}
  if (req === 'react') return { ...(origineel.call(this, req, ...rest) as object), cache: (f: unknown) => f }
  if (req === 'next/cache') return { revalidatePath: () => undefined }
  if (req === '@vercel/functions') return { waitUntil: () => undefined }
  if (req === '@/lib/supabase/server') return { createAdminSupabaseClient: () => nep({}, null), getSessionUser: async () => null }
  if (req === '@/lib/instellingen/laden') return { leesInstellingen: async () => ({ werking: STANDAARD_WERKING }), leesPersoon: async () => null, magIk: async () => null }
  return origineel.call(this, req, ...rest)
}

/** Elke tabel geeft haar rijen, zonder te filteren; `stuk` antwoordt met een fout. */
function nep(rijen: Record<string, any[]>, stuk: string | null, melding = 'canceling statement due to statement timeout') {
  return {
    from(tabel: string) {
      let enkel = false
      const q: any = new Proxy({}, {
        get(_doel, k: string) {
          if (k === 'then') {
            const lijst = rijen[tabel] ?? []
            const uit = tabel === stuk ? { data: null, error: { message: melding }, count: null } : { data: enkel ? lijst[0] ?? null : lijst, error: null, count: lijst.length }
            return (ok: any, nok: any) => Promise.resolve(uit).then(ok, nok)
          }
          if (k === 'maybeSingle' || k === 'single') return () => { enkel = true; return q }
          return () => q
        },
      })
      return q
    },
    storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }) }) },
    auth: { admin: { getUserById: async () => ({ data: { user: null }, error: null }) } },
  } as any
}

const alles: Record<string, any[]> = {
  user_roles: [{ user_id: IK, role: 'admin' }], ag_personen: [{ id: IK, user_id: IK, naam: 'Bram Test', email: null, actief: true, bedrijf: null }],
  personeel: [{ id: IK, voornaam: 'Bram', auth_user_id: IK, actief: true, created_at: nu, een_op_een_reeks_id: U(9), klantapp_bedrijven: ['nextgenmedia'], meeting_zichtbaar: true }],
  clients: [{ id: KLANT, company_name: 'Atelier', maintenance_included: true, onderhoud_pakket: 'plus', metricool_blog_id: '7', sales_verantwoordelijke: 'Bram' }],
  klant_meetings: [{ id: MEETING, client_id: KLANT, title: 'Sparren', starts_at: nu, ends_at: nu, status: 'ingepland', soort: 'sparren', bedrijf: 'nextgenmedia' }],
  ag_reeksen: [{ id: U(9), titel: 'Overleg', soort: 'blok', blok_type: 'overleg', personen: [IK], dagen: [1, 2, 3, 4, 5, 6, 7], interval_weken: 1, van: '09:00', tot: '10:00', start_datum: '2026-01-01', eind_datum: null, uitzonderingen: [], prive: false, lijst_id: null }],
  uitvoering_kaarten: [{ id: KAART, titel: 'Site', bedrijf: 'nextgensolutions', soort: 'implementatie', wie: ['Bram'], facturatie_soort: 'uren', uurtarief: 80, projectwaarde: null, client_id: KLANT, opdracht_id: KAART, contract_id: U(41), gearchiveerd_op: null }],
  opdrachten: [{ id: KAART, client_id: KLANT, contract_id: U(41), ngs_deal_id: U(42), ngs_waarde: null, bedrag_excl: 1000, bedrijf: 'nextgenmedia' }],
  project_uren: [{ id: U(50), kaart_id: KAART, user_id: IK, personeel_id: IK, wie_naam: 'Bram', datum: dag, start_op: nu, eind_op: nu, minuten: 60, notitie: null, factureerbaar: true, bron: 'hand', factuur_id: U(51), created_at: nu }],
  invoices: [{ id: U(51), description: 'Uren', status: 'te_versturen', amount_excl: 80, invoice_date: dag, voorstel_sleutel: `uren:${KAART}:${dag.slice(0, 7)}`, cancelled_at: null, gebundeld_in: null, contract_id: U(41) }],
  shoot_briefings: [{ id: U(60), client_id: KLANT, titel: 'Shoot', shoot_date: straks.slice(0, 10), status: 'gepland', betrokkenen: [{ naam: 'Jan', email: ['jan', 'voorbeeld.test'].join('@') }], created_at: nu }],
  ngs_projecten: [{ id: U(70), client_id: KLANT, titel: 'Project', fase: 'in_bouw', briefing: {}, created_at: nu }], ngs_care: [{ id: U(71), client_id: KLANT, naam: 'Care', status: 'loopt', systemen: [] }],
  nakijk_aanvragen: [{ id: U(80), soort: 'content', ref: 'x', titel: 'Post', status: 'wacht', aanvrager_user_id: U(2), created_at: nu }],
  personeel_afwezigheid: [{ id: U(81), personeel_id: IK, soort: 'verlof', status: 'aangevraagd', van: dag, tot: dag }],
}
const lib = (p: string) => require(`../lib/${p}`)
const ik = { userId: IK, email: null, naam: 'Bram Test', isAdmin: true, zaakvoerder: true, persoonId: IK }
const zicht = { persoonId: IK, spaces: [], mappen: [], lijsten: [], leden: new Map(), gedeeldMet: new Set(), zichtbaar: { spaces: new Set(), mappen: new Set(), lijsten: new Set() } }

const LEZINGEN: [wat: string, tabellen: string[], doe: (a: any) => Promise<unknown>][] = [
  ['agenda: vaste blokken en herhalende taken', ['ag_reeksen', 'ag_items'], (a) => lib('agenda/team-server').reeksenInBereik(a, zicht, nu, straks)],
  ['agenda: bestanden in de mappen', ['ag_bestanden'], (a) => lib('agenda/server').boomVoor(a, zicht)],
  ['te classificeren', ['te_classificeren'], (a) => lib('bedrijven/server').klassificatieLijst(a)],
  ['afgesproken aantallen per dienst', ['diensten_catalogus'], (a) => lib('bedrijven/server').laadDeliverables(a)],
  ['onderhoudsuren van deze maand', ['clients', 'webdesign_change_requests'], (a) => lib('website-onderhoud-server').standenVanKlanten(a)],
  ['fiscale herinneringen', ['fiscale_taken'], (a) => lib('fiscaal/opvolging-server').fiscaleHerinneringen(a)],
  ['contracten van een klant uit de bibliotheek', ['algemene_contracten', 'algemene_contract_mappen'], (a) => lib('algemene-contracten/server').contractenVanKlant(a, KLANT)],
  ['onboarding per medewerker', ['onboarding_stappen'], (a) => lib('team/rollen-server').onboardingOverzicht(a)],
  ['projecten in levering', ['ngs_projecten'], (a) => lib('ngs/levering-server').laadLevering(a)],
  ['uren per project', ['project_uren'], (a) => lib('uitvoering/tijd-server').minutenPerKaart(a, [KAART])],
  ['per uur of vaste prijs', ['uitvoering_kaarten'], (a) => lib('uitvoering/tijd-server').facturatiePerKaart(a, [KAART])],
  ['facturen met uren', ['invoices', 'project_uren'], (a) => lib('uitvoering/tijd-server').urenFacturenVan(a, { clientId: KLANT })],
  ['uren van een project', ['uitvoering_kaarten', 'project_uren'], (a) => lib('uitvoering/tijd-server').laadTijd(a, KAART, ik)],
  // De bedragen niet te lezen: de uren blijven staan, en het scherm zegt dat de bedragen ontbreken (geld = null), nooit een winst zonder kosten.
  ['rendabiliteit van een project', ['project_uren', 'opdrachten', 'invoices', 'project_facturen', 'ngs_deals', 'ngs_workflows', 'personeel_tarieven', 'cost_entries', 'purchases'], async (a) => {
    const t = await lib('uitvoering/tijd-server').laadTijd(a, KAART, ik)
    if (!t.geld) throw new Error('Dit lukt nu niet: de bedragen ontbreken.')
    return t
  }],
  ['bestanden en taken op een project', ['werk_bijlagen', 'ag_items'], (a) => lib('uitvoering/werk-server').werkVan(a, { soort: 'kaart', id: KAART })],
  ['shootplannen die nog moeten vertrekken', ['shoot_briefings', 'shoot_links'], (a) => lib('shoots/server').shootsNietVerstuurd(a, dag)],
  ['opgenomen scripts', ['shoot_script_opnames'], (a) => lib('shoots/server').laadOpnames(a, U(60))],
  ['nieuwe projecten uit de mail', ['mail_projecten'], (a) => lib('mail-opvolging/projecten-server').mailProjectenLijst(a)],
  ['gestopte klanten', ['klant_stops'], (a) => lib('klanten/v3-server').stops(a, KLANT)],
  ['sparsessies en sparrapporten', ['klant_meetings'], (a) => lib('sparrapport/server').sparsessiesVanKlant(a, KLANT)],
  ['klantapp: sparrapporten', ['sparrapporten'], (a) => lib('sparrapport/server').portaalRapporten(a, KLANT)],
  ['maandelijkse klantcall', ['klant_calls'], (a) => lib('klantcall-server').klantcallStand(a, KLANT)],
  ['statistieken van Metricool', ['metricool_statistieken', 'metricool_posts', 'metricool_sync'], (a) => lib('metricool-stats-server').laadStatistieken(a, '7')],
  ['met wie een klant kan boeken', ['opdrachten', 'contracts', 'offertes'], (a) => lib('meetings/klantboeking-server').meetingTeam(a, KLANT)],
  ['het gekozen teamlid nakijken', ['personeel', 'opdrachten'], (a) => lib('meetings/klantboeking-server').controleerTeamlidKeuze(a, KLANT, IK)],
  ['aangevraagde afspraken', ['bel_afspraak_aanvragen'], (a) => lib('bellijsten/afspraak-server').openAanvragen(a, null)],
  ['verkoopcijfers: geplande salesuren', ['ag_reeksen'], (a) => lib('sales/verkoopcijfers-server').laadVerkoopcijfers(a, '2026-01-01', dag)],
  ['te beslissen over medewerkers', ['personeel_afwezigheid', 'nakijk_aanvragen', 'gebroken_afspraken', 'user_roles', 'ag_items', 'personeel'], (a) => lib('team/medewerkers-server').teBeslissen(a, ik)],
  ['mijn werk en afspraken', ['nakijk_aanvragen', 'gebroken_afspraken', 'personeel'], (a) => lib('team/medewerkers-server').mijnWerking(a, { ...ik, isAdmin: false })],
  ['mijn verlof', ['personeel_afwezigheid', 'personeel', 'user_roles'], (a) => lib('team/medewerkers-server').mijnVerlof(a, { id: IK })],
  ['klantapp: workflows en Care', ['ngs_projecten', 'ngs_care', 'ngs_workflows', 'ngs_care_uren'], (a) => lib('ngs/levering-server').portaalSolutions(a, KLANT)],
  ['dossier: groei en afspraken', ['personeel_afwezigheid', 'een_op_een', 'een_op_een_punten', 'staff_members', 'ag_reeksen', 'gebroken_afspraken'], (a) => lib('team/medewerkers-server').dossierWerking(a, ik, IK)],
]
for (const [wat, tabellen, doe] of LEZINGEN) {
  test(`${wat}: niet gelezen is een fout, nooit "er is niets"`, async () => {
    await doe(nep(alles, null))
    for (const t of tabellen) await assert.rejects(async () => doe(nep(alles, t)), /timeout|lukt nu niet/, t)
  })
}

test('een tabel die nog niet bestaat, telt als leeg', async () => {
  const weg = (t: string) => nep(alles, t, `relation "public.${t}" does not exist`)
  assert.deepEqual(await lib('klanten/v3-server').stops(weg('klant_stops'), KLANT), [])
  assert.deepEqual(await lib('shoots/server').laadOpnames(weg('shoot_script_opnames'), U(60)), {})
  assert.deepEqual(await lib('bedrijven/server').laadDeliverables(weg('diensten_catalogus')), {})
})
