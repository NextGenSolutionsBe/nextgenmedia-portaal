// Aankoopfacturen: tijd per ronde en voortgang binnen een mail (21 dec 2026).
// Van 19 tot 21 dec 2026 liep elke ronde van de planner over de 120 s: één mail
// duurde langer dan een ronde en de bladwijzer werd nooit bewaard.
import assert from 'node:assert/strict'
import {
  AI_MAX_MS, AI_MIN_MS, NIEUW_MARGE_MS, OVERSLAAN_NA, POGING_TELT_MS, RONDE_KNOP_MS, RONDE_PLANNER_MS, ZONDER_AI_NA,
  TijdOp, aiLimiet, beslisTeZwaar, leesHalverwege, mappenVolgorde, naBijlage, pogingModus, pogingTerug, rondeTijden, startPoging, teltAlsPoging,
} from '../lib/aankoopfacturen/model'

// ── Grenzen van een ronde ──
{
  const t = rondeTijden(1_000_000, RONDE_PLANNER_MS)
  assert.equal(t.hardTot - t.start, RONDE_PLANNER_MS)
  assert.equal(t.nieuwTot - t.start, RONDE_PLANNER_MS - NIEUW_MARGE_MS, 'geen nieuwe mail in de laatste 25 s')
  // De route heeft 120 s en pg_net wacht 115 s: werk + opruimen (hoogstens 8 + 12 + 4 s, zie haalFacturenOp) blijft daar ruim onder.
  assert.ok(RONDE_PLANNER_MS + 8_000 + 4_000 + 4_000 <= 100_000, 'de planner antwoordt binnen 100 s')
  assert.ok(RONDE_KNOP_MS + 16_000 <= 90_000, 'Nu lezen antwoordt ruim binnen de 120 s')
  const kort = rondeTijden(0, 3_000)
  assert.equal(kort.hardTot, 10_000, 'nooit korter dan 10 s')
  assert.ok(kort.nieuwTot > 0 && kort.nieuwTot <= kort.hardTot)
  assert.equal(rondeTijden(0, Number.NaN).hardTot, RONDE_PLANNER_MS, 'onzin = het budget van de planner')
}

// ── Een AI-lezing past enkel als er tijd over is ──
assert.equal(aiLimiet(0, 80_000), AI_MAX_MS, 'vroeg in de ronde: de volle minuut')
assert.equal(aiLimiet(50_000, 80_000), 28_000, 'later: wat er over is, min een marge van 2 s')
assert.equal(aiLimiet(80_000 - AI_MIN_MS - 2_000, 80_000), AI_MIN_MS, 'net genoeg')
assert.equal(aiLimiet(80_000 - AI_MIN_MS - 1_999, 80_000), null, 'te weinig: niet meer beginnen')
assert.equal(aiLimiet(90_000, 80_000), null, 'na het einde nooit')

// ── Wanneer telt een poging ──
assert.equal(teltAlsPoging(10_000, 80_000), true, 'begonnen met 70 s over: de mail was te zwaar')
assert.equal(teltAlsPoging(80_000 - POGING_TELT_MS, 80_000), true)
assert.equal(teltAlsPoging(80_000 - POGING_TELT_MS + 1, 80_000), false, 'laat in de ronde begonnen: telt niet')
assert.equal(new TijdOp().zwaar, false)
assert.equal(new TijdOp(true).zwaar, true)
assert.ok(new TijdOp() instanceof Error)

// ── Voortgang binnen een mail ──
assert.equal(leesHalverwege(null), null)
assert.equal(leesHalverwege({}), null)
assert.equal(leesHalverwege({ sleutel: '', klaar: 0, pogingen: 0 }), null)
assert.equal(leesHalverwege({ sleutel: 'a', klaar: -1, pogingen: 0 }), null)
assert.equal(leesHalverwege({ sleutel: 'a', klaar: 1.5, pogingen: 0 }), null)
assert.deepEqual(leesHalverwege({ sleutel: 77, klaar: '2', pogingen: 1 }), { sleutel: '77', klaar: 2, pogingen: 1 }, 'getallen als tekst mogen')
{
  let h = startPoging(null, '1:500')
  assert.deepEqual(h, { sleutel: '1:500', klaar: 0, pogingen: 1 }, 'eerste poging')
  h = naBijlage('1:500', 1)
  assert.deepEqual(h, { sleutel: '1:500', klaar: 1, pogingen: 0 }, 'eerste pdf af: de volgende zonder pogingen')
  h = startPoging(h, '1:500')
  assert.deepEqual(h, { sleutel: '1:500', klaar: 1, pogingen: 1 }, 'volgende ronde: zelfde mail, verder bij pdf 2')
  assert.deepEqual(startPoging(h, '1:501'), { sleutel: '1:501', klaar: 0, pogingen: 1 }, 'andere mail: van voor af aan')
  assert.deepEqual(pogingTerug(h), { sleutel: '1:500', klaar: 1, pogingen: 0 }, 'poging telde niet: terug')
  assert.equal(pogingTerug({ sleutel: 'x', klaar: 0, pogingen: 0 }).pogingen, 0, 'nooit onder nul')
}

// ── Nooit eeuwig vast op één pdf of één mail ──
{
  let h = startPoging(null, 'm')
  const modi: string[] = [pogingModus(h)]
  for (let i = 0; i < OVERSLAAN_NA + 1; i++) { h = startPoging(h, 'm'); modi.push(pogingModus(h)) }
  assert.deepEqual(modi.slice(0, ZONDER_AI_NA), Array(ZONDER_AI_NA).fill('normaal'), 'de eerste drie pogingen gewoon')
  assert.equal(modi[ZONDER_AI_NA], 'zonder_ai', 'de vierde zonder AI')
  assert.equal(modi[OVERSLAAN_NA], 'overslaan', 'na vijf: overslaan')
  assert.equal(pogingModus(naBijlage('m', 2)), 'normaal', 'een pdf verder: de volgende krijgt weer de AI')
}

// ── Een te zware pdf zonder AI ──
assert.equal(beslisTeZwaar('Uw factuur december', 'document.pdf').soort, 'twijfel', 'lijkt een factuur: nakijken')
assert.equal(beslisTeZwaar(null, 'Invoice-123.pdf').soort, 'twijfel')
assert.equal(beslisTeZwaar('Nieuwsbrief', 'brochure.pdf').soort, 'overslaan', 'lijkt geen factuur: bij Overgeslagen, met reden')
assert.match(beslisTeZwaar('Nieuwsbrief', 'brochure.pdf').reden, /te zwaar/i)

// ── Elke map komt aan de beurt ──
{
  const mappen = [{ pad: 'INBOX', inbox: true }, { pad: 'Spam', inbox: false }, { pad: 'Facturen', inbox: false }, { pad: 'Archief', inbox: false }, { pad: 'Klant A', inbox: false }]
  const zelfde = '2026-12-21T16:50:05Z'
  const allemaal = new Map(mappen.map((m) => [m.pad, zelfde] as [string, string]))
  assert.deepEqual(mappenVolgorde(mappen, allemaal).map((m) => m.pad), ['INBOX', 'Spam', 'Facturen', 'Archief', 'Klant A'], 'alles in dezelfde ronde gelezen: de gewone volgorde')
  const blijven = new Map(allemaal)
  blijven.set('Archief', '2026-12-21T16:40:05Z')
  blijven.set('Klant A', '2026-12-21T16:40:09Z')
  assert.deepEqual(mappenVolgorde(mappen, blijven).map((m) => m.pad), ['INBOX', 'Archief', 'Klant A', 'Spam', 'Facturen'], 'wat de vorige ronde niet haalde eerst (na de Inbox)')
  const nieuw = new Map(allemaal)
  nieuw.set('Klant A', null as unknown as string)
  assert.deepEqual(mappenVolgorde(mappen, nieuw).map((m) => m.pad)[1], 'Klant A', 'een map die nog nooit gelezen werd, eerst')
  assert.equal(mappenVolgorde(mappen, new Map()).length, mappen.length, 'niets valt weg')
}

console.log('aankoopfacturen-ronde: alle tests geslaagd')
