/**
 * Akkoordtaken onder druk: honderden willekeurige reeksen van wat er in het echt gebeurt (iets komt binnen,
 * wordt goedgekeurd of aangepast, iemand vinkt af, zet terug open, haalt weg, een soort is niet te lezen, een
 * dag gaat voorbij) en na elke ronde de beloften uit CLAUDE.md. De reeksen liggen vast (zaadje), dus een fout
 * is altijd na te spelen.
 * Draaien: npx tsx --test tests/akkoord-taken-willekeurig.test.ts
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AKKOORD_SOORTEN, DOOR_APP, planAkkoordTaken, leesRef, type AkkoordItem, type AkkoordSoort, type BestaandeTaak } from '../lib/agenda/akkoord-taken'

const PERSONEN = ['marco', 'bram', 'chiara']
const SOORTEN = AKKOORD_SOORTEN.slice(0, 3)
function dobbel(zaad: number) {
  let t = zaad >>> 0
  return () => { t = (t + 0x6d2b79f5) >>> 0; let x = Math.imul(t ^ (t >>> 15), 1 | t); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296 }
}
const dagNa = (n: number) => new Date(Date.UTC(2026, 11, 10 + n)).toISOString().slice(0, 10)

/** De databank, zoals akkoord-taken-server.ts ze schrijft. */
function voer(taken: BestaandeTaak[], plannen: ReturnType<typeof planAkkoordTaken>, nieuwId: () => string) {
  for (const p of plannen) {
    if (p.actie.soort === 'maak') {
      assert.ok(!taken.some((t) => t.bron_ref === p.ref && !t.verwijderd), `twee taken voor ${p.ref}`)
      taken.push({ id: nieuwId(), bron_ref: p.ref, status: 'open', afgerond_door: null, verwijderd: false, velden: { akkoord: p.stand } })
    } else if (p.actie.soort === 'werk_bij') {
      const t = taken.find((x) => x.id === p.bestaand!.id)!
      assert.ok(!t.verwijderd, 'een weggehaalde taak wordt nooit bijgewerkt')
      t.velden = { akkoord: p.stand }
      if (p.actie.sluit) { t.status = 'klaar'; t.afgerond_door = DOOR_APP }
      if (p.actie.heropen) { t.status = 'open'; t.afgerond_door = null }
    }
  }
}

function speel(zaad: number) {
  const kans = dobbel(zaad), kies = <T,>(l: readonly T[]) => l[Math.floor(kans() * l.length)]
  const wacht = new Map<string, AkkoordItem>(), taken: BestaandeTaak[] = [], ooitWeg = new Set<string>()
  let volg = 0, dag = 0
  const zet = (soort: AkkoordSoort, persoonId: string, sleutel: string) => wacht.set(`${persoonId}|${sleutel}`, { sleutel, soort, persoonId, label: `Iets ${sleutel}`, href: '/admin/vennoten?akkoord=1' })

  for (let stap = 0; stap < 60; stap++) {
    const w = kans(), lijst = [...wacht.values()], actief = taken.filter((t) => !t.verwijderd)
    if (w < 0.4) { const s = kies(SOORTEN), k = `${s}:${++volg}:v1`; for (const p of PERSONEN) if (kans() < 0.6) zet(s, p, k) }
    else if (w < 0.6 && lijst.length) { const i = kies(lijst); wacht.delete(`${i.persoonId}|${i.sleutel}`) }
    else if (w < 0.7 && lijst.length) {
      // Aangepast: iedereen moet opnieuw, met een nieuwe sleutel.
      const oud = kies(lijst).sleutel, nieuw = oud.replace(/v(\d+)$/, (_, n) => `v${Number(n) + 1}`)
      for (const i of lijst.filter((x) => x.sleutel === oud)) { wacht.delete(`${i.persoonId}|${oud}`); zet(i.soort, i.persoonId, nieuw) }
    } else if (w < 0.78 && actief.length) { const t = kies(actief); t.status = 'klaar'; t.afgerond_door = 'Iemand' }
    else if (w < 0.82 && actief.length) { const t = kies(actief); t.status = 'open'; t.afgerond_door = null }
    else if (w < 0.88 && actief.length) { const t = kies(actief); t.verwijderd = true; for (const i of t.velden!.akkoord!.items!) ooitWeg.add(`${leesRef(t.bron_ref)!.persoonId}|${i.k}`) }
    else dag++

    const gelezen = SOORTEN.filter(() => kans() > 0.15)
    const voor = structuredClone(taken), door = new Set(gelezen)
    const items = [...wacht.values()].filter((i) => door.has(i.soort)).sort(() => kans() - 0.5)
    voer(taken, planAkkoordTaken(items, taken, dagNa(dag), gelezen), () => `t${++volg}`)
    const waar = `zaad ${zaad}, stap ${stap}`

    // Een soort die niet te lezen was, blijft exact zoals ze stond.
    const van = (l: BestaandeTaak[], s: AkkoordSoort) => l.filter((t) => leesRef(t.bron_ref)!.soort === s)
    for (const s of SOORTEN) if (!door.has(s)) assert.deepEqual(van(taken, s), van(voor, s), waar)
    // Niets staat ooit in twee taken van dezelfde persoon, ook niet in een weggehaalde.
    const gezien = new Set<string>()
    for (const t of taken) for (const i of t.velden!.akkoord!.items!) {
      const k = `${leesRef(t.bron_ref)!.persoonId}|${i.k}`
      assert.ok(!gezien.has(k), `${k} staat twee keer (${waar})`); gezien.add(k)
    }
    // Hoogstens één taak per persoon, soort en dag; niets ging verloren.
    const refs = taken.filter((t) => !t.verwijderd).map((t) => t.bron_ref)
    assert.equal(new Set(refs).size, refs.length, waar)
    assert.ok(taken.length >= voor.length, waar)
    for (const s of gelezen) {
      for (const i of [...wacht.values()].filter((x) => x.soort === s)) assert.ok(gezien.has(`${i.persoonId}|${i.sleutel}`), `${i.sleutel} staat nergens (${waar})`)
      for (const t of van(taken, s).filter((x) => !x.verwijderd)) {
        const p = leesRef(t.bron_ref)!.persoonId, st = t.velden!.akkoord!
        const nog = st.items!.filter((i) => wacht.has(`${p}|${i.k}`)).map((i) => i.k)
        assert.deepEqual(st.open, nog, `wat openstaat klopt niet (${waar})`)
        // Open zolang er iets wacht (of iemand vinkte ze zelf af), dicht zodra er niets meer wacht.
        if (!nog.length) assert.equal(t.status, 'klaar', waar)
        else if (t.status === 'klaar') assert.equal(t.afgerond_door, 'Iemand', waar)
      }
    }
    // Wat in een weggehaalde taak stond, krijgt nooit een nieuwe.
    for (const t of taken.filter((x) => !x.verwijderd)) for (const i of t.velden!.akkoord!.items!) assert.ok(!ooitWeg.has(`${leesRef(t.bron_ref)!.persoonId}|${i.k}`), `${i.k} kwam terug (${waar})`)
    // Meteen nog een ronde: er verandert niets meer.
    assert.ok(planAkkoordTaken(items, taken, dagNa(dag), gelezen).every((p) => p.actie.soort === 'niets'), `niet stabiel (${waar})`)
  }
}

test('400 willekeurige reeksen: nooit dubbel, nooit kwijt, nooit terug na weghalen', () => {
  for (let zaad = 1; zaad <= 400; zaad++) speel(zaad)
})
