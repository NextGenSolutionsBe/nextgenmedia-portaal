// Vanzelf bewaren: nooit een oude versie na een nieuwe, en niets verloren bij een fout.
import test from 'node:test'
import assert from 'node:assert/strict'
import { bewaarRij } from '../lib/bewaar-rij'

const uitstel = () => { let klaar!: () => void, mis!: (e: Error) => void; const p = new Promise<void>((a, b) => { klaar = a; mis = b }); return { p, klaar, mis } }
const tik = () => new Promise((r) => setTimeout(r, 0))

test('één tegelijk, en van wat intussen getypt werd enkel de laatste versie', async () => {
  const gezien: string[] = [], stappen: ReturnType<typeof uitstel>[] = []
  const rij = bewaarRij<string>((w) => { gezien.push(w); const u = uitstel(); stappen.push(u); return u.p })
  const a = rij.zet('Zin een.')
  void rij.zet('Zin een. Zin')
  const c = rij.zet('Zin een. Zin twee.')
  await tik()
  assert.deepEqual(gezien, ['Zin een.'])
  stappen[0].klaar(); await tik()
  assert.deepEqual(gezien, ['Zin een.', 'Zin een. Zin twee.'])
  stappen[1].klaar()
  await Promise.all([a, c])
  assert.equal(gezien.length, 2)
})

test('een fout: de tekst blijft klaarstaan en gaat mee bij de volgende poging of het sluiten', async () => {
  const gezien: string[] = []; let stuk = true
  const rij = bewaarRij<string>(async (w) => { gezien.push(w); if (stuk) throw new Error('databank druk') })
  await assert.rejects(rij.zet('Bel eerst.'), /druk/)
  stuk = false
  await rij.rest()
  assert.deepEqual(gezien, ['Bel eerst.', 'Bel eerst.'])
  await rij.rest()
  assert.equal(gezien.length, 2)
})

test('een fout terwijl er nieuwere tekst wacht: die nieuwere is aan de beurt, zonder fout', async () => {
  const gezien: string[] = [], stappen: ReturnType<typeof uitstel>[] = []
  const rij = bewaarRij<string>((w) => { gezien.push(w); const u = uitstel(); stappen.push(u); return u.p })
  const a = rij.zet('oud'), b = rij.zet('nieuw')
  await tik()
  stappen[0].mis(new Error('weg')); await tik()
  stappen[1].klaar()
  await Promise.all([a, b])
  assert.deepEqual(gezien, ['oud', 'nieuw'])
})

test('deelversies (enkel de titel) worden samengevoegd, ook na een fout', async () => {
  type W = { titel: string; tekst?: string }
  const gezien: W[] = [], stappen: ReturnType<typeof uitstel>[] = []
  const rij = bewaarRij<W>((w) => { gezien.push(w); const u = uitstel(); stappen.push(u); return u.p }, (oud, nieuw) => ({ ...oud, ...nieuw }))
  const a = rij.zet({ titel: 'A', tekst: 'inhoud' }), b = rij.zet({ titel: 'B' })
  await tik()
  stappen[0].mis(new Error('weg')); await tik()
  assert.deepEqual(gezien[1], { titel: 'B', tekst: 'inhoud' })
  stappen[1].klaar()
  await Promise.all([a, b])
})
