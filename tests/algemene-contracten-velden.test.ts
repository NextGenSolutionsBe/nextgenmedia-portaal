// Contractbibliotheek: invulvelden zoals bij de klantovereenkomsten (7 dec 2026).
// Uitvoeren: npx tsx tests/algemene-contracten-velden.test.ts
import assert from 'node:assert/strict'
import { PDFDocument } from 'pdf-lib'
import {
  controleerOnsNieuw, controleerPartijWaarden, invulling, leesAcVeldenAntwoord, leesVeldWaarden, naarZone,
  onsNogInTeVullen, partijVelden, veldenNaAanpassing, type AcVeld, type VeldWaarden,
} from '../lib/algemene-contracten/velden'
import { stempelBlok } from '../lib/algemene-contracten/pdf'

let n = 0
const t = async (naam: string, f: () => void | Promise<void>) => { await f(); n++; console.log(`ok ${n} - ${naam}`) }

const veld = (x: Partial<AcVeld> & { label: string }): AcVeld => ({ type: 'text', page_number: 1, x: 10, y: 50, width: 120, height: 14, required: false, ...x })
const LEEG: VeldWaarden = { ons: {}, partij: {} }

async function main() {
  await t('antwoord van de AI: wie ons of partij, geen handtekeningvelden, zones', () => {
    const r = leesAcVeldenAntwoord(JSON.stringify({
      fields: [
        { label: 'Datum', type: 'date', page_number: 1, x: 12, y: 70, width: 100, height: 14, wie: 'ons' },
        { label: 'Naam', type: 'text', page_number: 1, x: 12, y: 74, width: 140, height: 14, wie: 'partij' },
        { label: 'Handtekening', type: 'signature', page_number: 1, x: 12, y: 80, width: 140, height: 40 },
        { label: 'Te ver', type: 'text', page_number: 9, x: 12, y: 80, width: 140, height: 14 },
      ],
      handtekening_ons: { page: 1, x: 10, y: 80, width: 200, height: 60 },
      handtekening_partij: { page: 5, x: 60, y: 80, width: 200, height: 60 },
    }), 2)
    assert.equal(r.velden.length, 2)
    assert.equal(r.velden.find((f) => f.label === 'Datum')?.wie, 'ons')
    assert.equal(r.velden.find((f) => f.label === 'Naam')?.wie, undefined)
    assert.deepEqual(naarZone(r.ons), { page: 1, x: 10, y: 80, w: 200, h: 60 })
    assert.equal(r.partij, null) // pagina 5 bestaat niet
  })

  await t('kapot antwoord = niets, geen fout', () => {
    assert.deepEqual(leesAcVeldenAntwoord('geen json', 1), { velden: [], ons: null, partij: null })
    assert.deepEqual(leesAcVeldenAntwoord('{ kapot', 1), { velden: [], ons: null, partij: null })
  })

  await t('zelfde label aan dezelfde kant krijgt een nummer, aan de andere kant niet', () => {
    const r = leesAcVeldenAntwoord(JSON.stringify({ fields: [
      { label: 'Datum', type: 'date', page_number: 1, x: 1, y: 1, width: 50, height: 14, wie: 'ons' },
      { label: 'Datum', type: 'date', page_number: 1, x: 1, y: 9, width: 50, height: 14, wie: 'ons' },
      { label: 'Datum', type: 'date', page_number: 1, x: 60, y: 9, width: 50, height: 14 },
    ] }), 1)
    assert.deepEqual(r.velden.map((f) => `${f.wie ?? 'partij'}:${f.label}`), ['ons:Datum', 'ons:Datum 2', 'partij:Datum'])
  })

  await t('waarden lezen: enkel tekst, per kant', () => {
    assert.deepEqual(leesVeldWaarden(null), LEEG)
    assert.deepEqual(leesVeldWaarden({ ons: { Datum: '07/12/2026', x: 3 }, partij: 'nee' }), { ons: { Datum: '07/12/2026' }, partij: {} })
  })

  const velden: AcVeld[] = [
    veld({ label: 'Datum', type: 'date', wie: 'ons', required: true }),
    veld({ label: 'Functie', wie: 'ons' }),
    veld({ label: 'Naam', required: true }),
    veld({ label: 'Handtekening', type: 'signature' }),
  ]

  await t('partij ziet nooit onze velden, en geen handtekeningveld', () => {
    assert.deepEqual(partijVelden(velden).map((f) => f.label), ['Naam'])
  })

  await t('ons: verplicht en leeg = weigeren; wat een collega al invulde telt niet meer', () => {
    const fout = controleerOnsNieuw(velden, LEEG, { Functie: 'Zaakvoerder' })
    assert.ok(!fout.ok && /Datum/.test(fout.fout))
    const ok = controleerOnsNieuw(velden, LEEG, { Datum: '07/12/2026', Functie: 'Zaakvoerder', Naam: 'geen van ons' })
    assert.ok(ok.ok)
    assert.deepEqual(ok.ok && ok.waarden, { Datum: '07/12/2026', Functie: 'Zaakvoerder' }) // Naam is van de partij
    const al: VeldWaarden = { ons: { Datum: '06/12/2026' }, partij: {} }
    assert.deepEqual(onsNogInTeVullen(velden, al).map((f) => f.label), ['Functie'])
    assert.ok(controleerOnsNieuw(velden, al, {}).ok) // Datum stond er al
  })

  await t('partij: verplicht en leeg = weigeren, onze velden worden genegeerd', () => {
    const fout = controleerPartijWaarden(velden, {})
    assert.ok(!fout.ok && /Naam/.test(fout.fout))
    const ok = controleerPartijWaarden(velden, { Naam: 'Voorbeeld Persoon', Datum: 'vals' })
    assert.ok(ok.ok)
    assert.deepEqual(ok.ok && ok.waarden, { Naam: 'Voorbeeld Persoon' })
  })

  await t('aanpassen: wat al op de pdf staat blijft exact staan, de rest volgt', () => {
    const al: VeldWaarden = { ons: { Datum: '06/12/2026' }, partij: {} }
    const nieuw = [
      veld({ label: 'Datum', type: 'date', wie: 'ons', x: 80, y: 80 }), // poging om een ingevuld veld te verschuiven
      veld({ label: 'Plaats', wie: 'ons', page_number: 7 }),
      veld({ label: 'Functie', x: 33 }),
    ]
    const uit = veldenNaAanpassing(velden, nieuw, al, 2)
    const datum = uit.find((f) => f.label === 'Datum')!
    assert.equal(datum.x, 10) // blijft
    assert.equal(uit.filter((f) => f.label === 'Datum').length, 1)
    assert.equal(uit.find((f) => f.label === 'Plaats')?.page_number, 2) // pagina 7 bestaat niet
    assert.ok(!uit.some((f) => f.label === 'Naam')) // weggehaald, want niet ingevuld
    assert.equal(uit.find((f) => f.label === 'Functie' && !f.wie)?.x, 33)
  })

  await t('invulling: enkel de velden van die kant met een waarde', () => {
    const r = invulling(velden, { Datum: '07/12/2026', Functie: '' }, 'ons')
    assert.deepEqual(r.velden.map((f) => f.label), ['Datum'])
    assert.deepEqual(invulling(velden, { Naam: 'Voorbeeld' }, 'partij').velden.map((f) => f.label), ['Naam'])
  })

  await t('stempelen: handtekening en velden op dezelfde kopie, het origineel blijft', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([595, 842]); doc.addPage([595, 842])
    const bron = await doc.save()
    const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
    const zonder = await stempelBlok(bron, png, { page: 1, x: 10, y: 70, w: 180, h: 60 }, ['Naam · NextGen Agency BV', '7 december 2026 om 10:00'])
    const met = await stempelBlok(bron, png, { page: 1, x: 10, y: 70, w: 180, h: 60 }, ['Naam · NextGen Agency BV', '7 december 2026 om 10:00'],
      invulling([...velden, veld({ label: 'Plaats', wie: 'ons', page_number: 2 })], { Datum: '07/12/2026', Plaats: 'Hasselt' }, 'ons'))
    assert.ok(met.bytes.length > zonder.bytes.length) // er staat meer op
    const terug = await PDFDocument.load(met.bytes)
    assert.equal(terug.getPageCount(), 2)
    assert.equal((await PDFDocument.load(bron)).getPageCount(), 2) // bron onaangeroerd
    assert.deepEqual(met.zone, zonder.zone)
  })

  console.log(`\n${n} tests geslaagd`)
}

main().catch((e) => { console.error(e); process.exit(1) })
