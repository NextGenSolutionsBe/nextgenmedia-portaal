// Het Pipeline-blok bij een offerte: met enkel Klanten zoekt de server niet in heel de Pipeline, dus dan ook geen zoekveld en
// geen raad om te zoeken. Uitvoeren: npx tsx --test tests/pipeline-keuze-zoeken.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { open, server, vragen } from './hulp-scherm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'

const { PipelineKeuze } = require('../components/admin/pipeline-keuze') as any
const KLANT = '3f2b6c1e-0000-4000-8000-000000000001'
const scherm = async (zoeken: boolean | undefined, kaarten: object[] = []) => {
  vragen.length = 0
  server.antwoord = () => ({ klant: { id: KLANT, naam: 'Bakkerij Voorbeeld', ontbreekt: [] }, kaarten, ...(zoeken === undefined ? {} : { zoeken }) })
  const s = await open(React.createElement(PipelineKeuze, { clientId: KLANT, voor: 'offerte', waarde: { soort: 'bestaand', opdrachtId: null }, onWaarde() {}, onKlantOk() {} }))
  await new Promise((r) => setTimeout(r, 20)); await s.rust()
  return s
}
const zoekveld = (s: any) => s.velden().filter((v: any) => v.type === 'input' && /zoeken/.test(v.props.placeholder ?? '')).length

test('met enkel Klanten: de kaarten van die klant, zonder zoekveld', async () => {
  const leeg = await scherm(false)
  assert.equal(zoekveld(leeg), 0)
  assert.match(leeg.tekst(), /Geen lopende kaart van deze klant\. Maak een nieuwe kaart\./)
  const vol = await scherm(false, [{ id: 'k1', naam: 'Bakkerij Voorbeeld', titel: 'Website', kolom: 'opvolging', verantwoordelijke: 'Bram', vanKlant: true }])
  assert.match(vol.tekst(), /Bakkerij Voorbeeld · Website/)
})

test('wie wel mag zoeken, ziet het zoekveld (ook bij een antwoord van een oudere versie)', async () => {
  for (const zoeken of [true, undefined]) {
    const s = await scherm(zoeken)
    assert.equal(zoekveld(s), 1)
    assert.match(s.tekst(), /Zoek op naam of maak een nieuwe kaart/)
  }
})
