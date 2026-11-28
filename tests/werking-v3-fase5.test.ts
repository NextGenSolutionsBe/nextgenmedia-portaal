// Werking versie 3, fase 5 (verkoop, 28 nov 2026).
//   npx tsx --test tests/werking-v3-fase5.test.ts
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  controleerBeslisser, beslisserBeantwoord, beslisserTekst, waaromNietNaarFase, controleerBuitenApp, controleerKeuze, gekozenTotaal, rapportStand, rapportMail,
} from '../lib/ngs/verkoop-v3'
import { klantWorkflow, type Workflow, type Proces } from '../lib/ngs/audit'
import { STANDAARD_WERKING, leesWerking } from '../lib/werking/instellingen'
import { leesKlantcontact, STANDAARD_KLANTCONTACT } from '../lib/werking/verkoop-v3'
import { smsTekst, smsLink } from '../lib/sales/sms'
import { UITKOMSTEN, uitkomstLabel, controleerNotitie } from '../lib/abm'
import { lopendContract, klantenVoorCall, callTegen, callNodig, gebeldIn, aandeelGebeld, controleerCall, teltAlsGebeld } from '../lib/klantcall'
import { controleerDoorverwijzing, cadeauTaak, cadeauDeadline, isDoorverwezen } from '../lib/sales/doorverwijzing'
import { doelCalculator, trechterSolutions } from '../lib/ritme/doelen'
import { CIJFERS, STANDAARD_SCORECARD, EIGENAAR_DOMEIN, leesScorecard } from '../lib/ritme/model'
import { PROJECT_FASES, leesProjectFase, KLANT_STORIES_AAN, klantZietStories, magKlantGoedkeuren, briefingUitRapport, vulLegeBriefing, LEGE_BRIEFING, waaromNietNaar } from '../lib/ngs/levering'

let n = 0
const test = (naam: string, f: () => void) => { f(); n++; console.log(`  ✓ ${naam}`) }

// ── Wie beslist ─────────────────────────────────────────────────────────────

test('wie beslist: ja, of nee met naam en functie', () => {
  assert.equal(controleerBeslisser({}).ok, false)
  assert.deepEqual(controleerBeslisser({ beslist_alleen: true, beslisser_naam: 'X' }), { ok: true, waarde: { beslist_alleen: true, beslisser_naam: null, beslisser_functie: null } })
  assert.equal(controleerBeslisser({ beslist_alleen: false, beslisser_naam: 'An' }).ok, false)
  const nee = controleerBeslisser({ beslist_alleen: false, beslisser_naam: ' An  Peeters ', beslisser_functie: 'CFO' })
  assert.ok(nee.ok && nee.waarde.beslisser_naam === 'An Peeters' && nee.waarde.beslisser_functie === 'CFO')
  assert.equal(beslisserBeantwoord({}), false)
  assert.equal(beslisserBeantwoord({ beslist_alleen: false, beslisser_naam: 'An', beslisser_functie: '' }), false)
  assert.equal(beslisserBeantwoord({ beslist_alleen: true }), true)
  assert.equal(beslisserTekst({ beslist_alleen: false, beslisser_naam: 'An', beslisser_functie: 'CFO' }), 'Beslist mee: An (CFO)')
})

test('zonder antwoord op "wie beslist" niet naar Voorstel (ook niet overslaan)', () => {
  assert.ok(waaromNietNaarFase({ fase: 'afspraak' }, 'voorstel')?.includes('Beslist'))
  assert.ok(waaromNietNaarFase({ fase: 'afspraak' }, 'audit')?.includes('Beslist'))
  assert.equal(waaromNietNaarFase({ fase: 'afspraak', beslist_alleen: true }, 'voorstel'), null)
  // Deals die al verder staan (van vóór versie 3) blijven niet vastzitten.
  assert.equal(waaromNietNaarFase({ fase: 'opvolgen' }, 'audit'), null)
  assert.equal(waaromNietNaarFase({ fase: 'afspraak' }, 'lost'), null)
})

// ── Het auditrapport tekenen ────────────────────────────────────────────────

test('een deal zonder getekend rapport kan niet naar Closed Won', () => {
  const d = { fase: 'opvolgen_rapport', beslist_alleen: true }
  assert.ok(waaromNietNaarFase(d, 'won')?.includes('auditrapport'))
  assert.equal(waaromNietNaarFase({ ...d, rapport_getekend_op: '2026-11-28T10:00:00Z', rapport_getekend_via: 'app' }, 'won'), null)
  assert.equal(waaromNietNaarFase({ ...d, rapport_getekend_op: '2026-11-28T10:00:00Z', rapport_getekend_via: 'bestelbon' }, 'won'), null)
  // Een deal die al won is (bv. de datum aanpassen), blijft kunnen.
  assert.equal(waaromNietNaarFase({ fase: 'won' }, 'won'), null)
})

test('getekend buiten de app: hoe, het bestelbonnummer en de gekozen workflows', () => {
  assert.equal(controleerBuitenApp({}, []).ok, false)
  assert.equal(controleerBuitenApp({ via: 'app' }, []).ok, false)
  assert.equal(controleerBuitenApp({ via: 'bestelbon' }, []).ok, false)
  const b = controleerBuitenApp({ via: 'bestelbon', bestelbon: ' PO-12 ', workflows: ['a'] }, ['a', 'b'])
  assert.ok(b.ok && b.waarde.bestelbon === 'PO-12' && b.waarde.workflows.length === 1)
  assert.equal(controleerBuitenApp({ via: 'mail', workflows: [] }, ['a']).ok, false, 'minstens één workflow')
  const m = controleerBuitenApp({ via: 'mail', bestelbon: 'x' }, [])
  assert.ok(m.ok && m.waarde.bestelbon === null, 'zonder rapportworkflows (oude deal) mag de lijst leeg zijn')
})

test('de klant kiest enkel workflows uit het rapport', () => {
  assert.deepEqual(controleerKeuze(['a', 'x', 'a'], ['a', 'b']), { ok: true, workflows: ['a'] })
  assert.equal(controleerKeuze([], ['a']).ok, false)
  assert.equal(gekozenTotaal([{ prijs: 4200 }, { prijs: null }, { prijs: 2500.5 }]), 6700.5)
})

test('waar het rapport staat bij de klant', () => {
  assert.equal(rapportStand({}, false), 'niet_afgerond')
  assert.equal(rapportStand({ rapport_afgerond_op: 'x' }, false), 'klaar_om_te_sturen')
  assert.equal(rapportStand({ rapport_afgerond_op: 'x' }, true), 'verstuurd')
  assert.equal(rapportStand({ rapport_afgerond_op: 'x', rapport_geopend_op: 'y' }, true), 'geopend')
  assert.equal(rapportStand({ rapport_getekend_op: 'z' }, true), 'getekend')
})

test('de mail met de link is een voorstel, met de geldigheid uit de instellingen', () => {
  const m = rapportMail({ contact: 'Jan Peeters', bedrijf: 'Kilowot', workflows: 3, afzender: 'Marco', dagen: 30 })
  assert.match(m.tekst, /^Hallo Jan,/)
  assert.match(m.tekst, /30 dagen/)
  assert.doesNotMatch(m.tekst, /—|–/, 'geen gedachtestreepjes')
  assert.match(m.tekst, /NextGenSolutions/)
})

test('wat de klant ziet: nooit de formule, de uurwaarde of de uurprijs', () => {
  const p = STANDAARD_WERKING.prijzen
  const w: Workflow = { id: 'w', naam: 'Offertes', oplossing: 'Bot', soort: 'tijd', geschatte_uren: null, marktcheck: 'intern', interface_of_logboek: true, maat: 'middel', prijs: 6000, prijs_reden: 'intern', volgorde: 1 }
  const pr: Proces[] = [{ id: 'p', naam: 'Offertes', betrokkenen: [{ naam: 'An', uren: 6 }], uren_per_week: 6, notitie: 'intern', workflow_id: 'w', volgorde: 1 }]
  const k = klantWorkflow(w, pr, p)
  const tekst = JSON.stringify(k)
  assert.doesNotMatch(tekst, /uurwaarde|uurprijs|weken|formule|intern|marktcheck|prijs_reden/)
})

test('nergens nog "tijdscan" of "uurtarief" in de flow van Solutions', () => {
  const mappen = ['lib/ngs', 'app/admin/nextgensolutions', 'app/portal/solutions', 'app/rapport', 'app/api/admin/nextgensolutions', 'app/api/portal/solutions', 'app/api/rapport']
  const bestanden: string[] = []
  const loop = (d: string) => { for (const x of readdirSync(d)) { const f = join(d, x); if (statSync(f).isDirectory()) loop(f); else if (/\.tsx?$/.test(f)) bestanden.push(f) } }
  for (const m of mappen) loop(join(__dirname, '..', m))
  assert.ok(bestanden.length > 20)
  const fout = bestanden.filter((f) => /tijdscan|uurtarief/i.test(readFileSync(f, 'utf8')))
  assert.deepEqual(fout, [])
})

// ── Levering: geen plan met uren, geen Wacht op akkoord, briefing uit het rapport ──

test('levering: geen Wacht op akkoord meer, oude projecten staan bij de volgende fase', () => {
  assert.ok(!PROJECT_FASES.some((f) => (f.key as string) === 'akkoord'))
  assert.equal(leesProjectFase('akkoord'), 'bouw')
  assert.equal(leesProjectFase('bouw'), 'bouw')
  assert.equal(leesProjectFase('iets'), 'briefing')
  assert.equal(waaromNietNaar({ fase: 'user_stories', briefing_bevestigd_op: 'x' }, 'bouw', [{ status: 'goedgekeurd', dod: [], acceptatiecriteria: ['a'] }]), null)
})

test('klantapp: geen stories goedkeuren en geen vaste prijs van een plan (achter een vlag)', () => {
  assert.equal(KLANT_STORIES_AAN, false)
  for (const f of PROJECT_FASES) {
    assert.equal(klantZietStories(f.key), false)
    assert.equal(magKlantGoedkeuren(f.key, { klant_akkoord_op: null }), false)
  }
})

test('de briefing komt uit het auditrapport (enkel lege velden aanvullen)', () => {
  const b = briefingUitRapport(
    [{ naam: 'Offertes', betrokkenen: [{ naam: 'An', uren: 4 }, { naam: 'Tom', uren: 2.5 }], uren_per_week: 6.5 }],
    [{ naam: 'Offertebot', oplossing: 'Leest de mail en maakt een concept.' }],
  )
  assert.match(b.huidige_situatie, /Offertes: An 4 u\/week, Tom 2,5 u\/week/)
  assert.match(b.gewenste_situatie, /Offertebot: Leest de mail/)
  assert.equal(b.betrokkenen, 'An, Tom')
  assert.match(b.doel, /6,5 uur per week/)
  const v = vulLegeBriefing({ ...LEGE_BRIEFING, doel: 'Eigen doel' }, b)
  assert.equal(v.briefing.doel, 'Eigen doel')
  assert.equal(v.aantal, 4)
  assert.equal(briefingUitRapport([], []).doel, '')
})

// ── Geen voicemail, wel een sms ─────────────────────────────────────────────

test('geen voicemail voor nieuwe belnotities; oude blijven leesbaar', () => {
  assert.ok(!UITKOMSTEN.some((u) => u.key === 'voicemail'))
  assert.equal(uitkomstLabel('voicemail'), 'Voicemail ingesproken')
  assert.equal(controleerNotitie({ uitkomst: 'voicemail' }).ok, false)
  assert.ok(UITKOMSTEN.some((u) => u.key === 'niet_opgenomen'))
})

test('sms: voorgestelde tekst, op de gsm een sms-link; er vertrekt niets vanzelf', () => {
  assert.equal(smsTekst(null, { voornaam: 'Jan Peeters', afzender: 'Marco Castermans', bedrijf: 'NextGenSolutions' }), 'Hallo Jan, ik probeerde je net te bellen. Wanneer past het om even te praten? Groeten, Marco van NextGenSolutions')
  assert.equal(smsTekst('', { voornaam: null, afzender: null, bedrijf: null }), 'Hallo, ik probeerde je net te bellen. Wanneer past het om even te praten? Groeten')
  assert.equal(smsTekst('Dag [voornaam], bel je terug? [afzender]', { voornaam: 'An', afzender: 'Bram' }), 'Dag An, bel je terug? Bram')
  assert.equal(smsLink('+32 470 83 12 82', 'Hallo Jan'), 'sms:+32470831282?&body=Hallo%20Jan')
})

// ── Instellingen ────────────────────────────────────────────────────────────

test('klantcontact: beginwaarden en grenzen (alles een instelling)', () => {
  assert.deepEqual(STANDAARD_WERKING.klantcontact, STANDAARD_KLANTCONTACT)
  assert.deepEqual(leesKlantcontact(null), { call_vanaf_dag: 20, rapport_link_dagen: 30, cadeau_dagen: 7, sms_tekst: '' })
  assert.equal(leesKlantcontact({ call_vanaf_dag: 31 }).call_vanaf_dag, 20)
  assert.equal(leesKlantcontact({ call_vanaf_dag: '15' }).call_vanaf_dag, 15)
  assert.equal(leesWerking({ klantcontact: { rapport_link_dagen: 14 } }).klantcontact.rapport_link_dagen, 14)
})

test('aannames: schatting tot er echte cijfers zijn, bewust leeg blijft leeg', () => {
  const a = STANDAARD_WERKING.doelen.aannames
  assert.deepEqual([a.voorstel_audit, a.voorstel_audit_goed, a.audit_implementatie, a.omzet_per_klant], [15, 35, 70, 7500])
  assert.equal(a.workflows_per_klant, null)
  const leeg = leesWerking({ doelen: { aannames: { voorstel_audit: null, omzet_per_klant: '' } } }).doelen.aannames
  assert.equal(leeg.voorstel_audit, null)
  assert.equal(leeg.omzet_per_klant, null)
  assert.equal(leeg.audit_implementatie, 70, 'niet ingevuld = de schatting')
})

test('doelcalculator: twee scenario\'s naast elkaar, met de omzet per klant zolang workflows en prijs leeg zijn', () => {
  const D = STANDAARD_WERKING.doelen
  const t = trechterSolutions(0, [], [], D.trechter_doel)
  const a = { jaar: 2027, jaardoel: 1_000_000, terugkerendPerJaar: 220_000, trechter: t, belletjesPerWeek: 0, doelBelletjes: 150, inst: D }
  const voorzichtig = doelCalculator({ ...a, scenario: 'voorzichtig' })
  const goed = doelCalculator({ ...a, scenario: 'goed' })
  assert.deepEqual(voorzichtig.ontbreekt, [])
  assert.equal(voorzichtig.omzetPerKlant?.waarde, 7500)
  assert.equal(voorzichtig.omzetPerKlant?.bron, 'aanname')
  assert.equal(voorzichtig.conversies.voorstel_audit?.waarde, 15)
  assert.equal(goed.conversies.voorstel_audit?.waarde, 35)
  assert.equal(voorzichtig.conversies.audit_implementatie?.waarde, 70)
  // 780 000 / 7 500 = 104 klanten per jaar = 2 per week.
  assert.equal(voorzichtig.nodig!.klanten, 2)
  assert.equal(voorzichtig.nodig!.workflows, null, 'zonder workflows per klant geen aantal workflows')
  assert.ok(goed.nodig!.belletjes < voorzichtig.nodig!.belletjes)
  // Met workflows per klant en prijs per workflow gaan die voor op de omzet per klant.
  const met = doelCalculator({ ...a, inst: { ...D, aannames: { ...D.aannames, workflows_per_klant: 2, prijs_per_workflow: 5000 } } })
  assert.equal(met.omzetPerKlant?.waarde, 10_000)
})

// ── Scorecard ───────────────────────────────────────────────────────────────

test('scorecard: belletjes en afspraken Media, en wie de afspraken zette als aparte lijn', () => {
  const keys = CIJFERS.map((c) => c.key)
  for (const k of ['belletjes_media', 'afspraken_media', 'afspraken_gezet_door'] as const) assert.ok(keys.includes(k))
  assert.equal(STANDAARD_SCORECARD.belletjes_media?.doel, 150)
  assert.equal(STANDAARD_SCORECARD.afspraken_media?.doel, 10)
  assert.equal(STANDAARD_SCORECARD.belletjes_media?.eigenaar, undefined, 'geen vaste naam')
  assert.equal(EIGENAAR_DOMEIN.belletjes_media, 'media')
  const s = leesScorecard(null)
  assert.deepEqual(s.belletjes_media, { eigenaar: null, doel: 150, aan: true })
  assert.ok(!/Bram|Marco|Chiara/.test(CIJFERS.filter((c) => EIGENAAR_DOMEIN[c.key]).map((c) => `${c.label} ${c.uitleg}`).join(' ')))
})

// ── Maandelijkse klantcall ──────────────────────────────────────────────────

test('klantcall: enkel klanten met een lopend contract tellen', () => {
  const v = '2026-11-20'
  assert.equal(lopendContract({ client_id: 'a', status: 'signed', end_date: '2027-01-01' }, v), true)
  assert.equal(lopendContract({ client_id: 'a', status: 'signed', end_date: '2026-11-19' }, v), false)
  assert.equal(lopendContract({ client_id: 'a', status: 'signed', looptijd_status: 'stopgezet' }, v), false)
  assert.equal(lopendContract({ client_id: 'a', status: 'sent' }, v), false)
  const k = klantenVoorCall([{ id: 'a', company_name: 'A' }, { id: 'b', company_name: 'B' }, { id: 't', company_name: 'test' }], [{ client_id: 'a', status: 'signed' }, { client_id: 't', status: 'signed' }], v)
  assert.deepEqual(k.map((x) => x.id), ['a'])
})

test('klantcall: vanaf de 20e in Op te volgen als er deze maand nog niet gebeld werd', () => {
  assert.equal(callTegen('2026-11-05', 20), '2026-11-20')
  assert.equal(callTegen('2027-02-03', 30), '2027-02-28')
  assert.equal(callNodig('2026-11-19', 20, false), false)
  assert.equal(callNodig('2026-11-20', 20, false), true)
  assert.equal(callNodig('2026-11-25', 20, true), false)
  const calls = [
    { client_id: 'a', maand: '2026-11', gebeld_op: '2026-11-04T10:00:00Z', uitkomst: 'gesproken' },
    { client_id: 'b', maand: '2026-11', gebeld_op: '2026-11-06T10:00:00Z', uitkomst: 'niet_bereikt' },
    { client_id: 'c', maand: '2026-10', gebeld_op: '2026-10-06T10:00:00Z', uitkomst: 'gesproken' },
  ]
  assert.deepEqual([...gebeldIn(calls, '2026-11')], ['a'])
  assert.equal(teltAlsGebeld('niet_bereikt'), false)
  assert.equal(controleerCall({ uitkomst: 'kans', doorverwijzing_gevraagd: true }).ok, true)
  assert.equal(controleerCall({ uitkomst: 'voicemail' }).ok, false)
})

test('klantcall: per verantwoordelijke het aandeel van zijn klanten dat deze maand gebeld is', () => {
  const klanten = [{ id: 'a', verantwoordelijke: 'Bram' }, { id: 'b', verantwoordelijke: 'Bram' }, { id: 'c', verantwoordelijke: 'Marco' }, { id: 'd', verantwoordelijke: null }]
  const calls = [{ client_id: 'a', maand: '2026-11', gebeld_op: '2026-11-04T10:00:00Z', uitkomst: 'gesproken' }]
  assert.deepEqual(aandeelGebeld(klanten, calls, '2026-11'), [{ naam: 'Bram', klanten: 2, gebeld: 1, pct: 50 }, { naam: 'Marco', klanten: 1, gebeld: 0, pct: 0 }])
  assert.equal(aandeelGebeld(klanten, calls, '2026-11', '2026-11-03')[0].gebeld, 0, 'tot het einde van de week')
})

// ── Doorverwijzingen ────────────────────────────────────────────────────────

test('doorverwijzing: een klant of een vrije naam, en een persoonlijk cadeau (nooit een korting)', () => {
  assert.equal(isDoorverwezen('doorverwezen'), true)
  assert.equal(isDoorverwezen('doorverwijzing'), true)
  assert.equal(isDoorverwezen('outbound'), false)
  assert.equal(controleerDoorverwijzing({}).ok, false)
  assert.deepEqual(controleerDoorverwijzing({ door_naam: ' Kristof ' }), { ok: true, waarde: { door_client_id: null, door_naam: 'Kristof' } })
  const id = '6f640493-051c-5878-ba46-f7746abd5398'
  assert.deepEqual(controleerDoorverwijzing({ door_client_id: id, door_naam: 'x' }), { ok: true, waarde: { door_client_id: id, door_naam: null } })
  const t = cadeauTaak({ door: 'Kristof', nieuweKlant: 'Kilowot', getekendOp: '2026-11-28T10:00:00Z' })
  assert.equal(t.titel, 'Persoonlijk cadeau voor Kristof')
  assert.match(t.beschrijving, /Nooit met een korting/)
  assert.equal(cadeauDeadline('2026-11-28', 7), '2026-12-05')
})

console.log(`\n${n} tests geslaagd\n`)
