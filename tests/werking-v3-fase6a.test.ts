// Werking versie 3, fase 6a: Media en de prijzen (offertes, presets, branding, looptijd, betaaltermijn).
// Uitvoeren: npx tsx --test tests/werking-v3-fase6a.test.ts
/* eslint-disable @typescript-eslint/no-explicit-any */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import Module from 'module'

// Servermodules buiten Next laden: server-only en next/cache doen hier niets.
const M = Module as unknown as { _load: (req: string, parent: unknown, isMain: boolean) => unknown }
const origineel = M._load
M._load = function (req: string, parent: unknown, isMain: boolean) {
  if (req === 'server-only') return {}
  if (req === 'next/cache') return { revalidatePath: () => {} }
  return origineel.call(this, req, parent, isMain)
}

import { STANDAARD_WERKING, leesWerking } from '../lib/werking/instellingen'
import { STANDAARD_PRESETS, leesPresets, geldigSchema, brandingInVolgorde, schemaTekst } from '../lib/werking/presets'
import { legeInhoud, leesInhoud, berekenPrijs, ficheWeergave, controleerOpmaak, type OfferteInhoud } from '../lib/offerte-fiche'
import { pakketInOfferte } from '../lib/offerte-pakket'
import { presetInOfferte, presetUitOfferte, brandingInOfferte, brandingUitInhoud, upgradeVoorstel, losItemInOfferte, heeftAds, type VorigeBranding } from '../lib/offerte-presets'
import { brandingFacturen, brandingSleutel, momentVanSleutel, starttoestand, feedbackVertraging, verwachteOplevering, werkdagenTussen, isIntakeHuisstijl } from '../lib/branding/model'
import { verlengingVoorstel } from '../lib/financieel/fase7'
import { bepaalStatus, teltNiet, tabVan } from '../lib/facturatie/planner-model'

const W = STANDAARD_WERKING
const leeg = (): OfferteInhoud => legeInhoud('2026-11-28', '2026-12-28')
const preset = (k: string) => W.presets.items.find((p) => p.key === k)!
const pakket = (k: string) => W.presets.branding.pakketten.find((p) => p.key === k)!

// ── 1. Community management per pakket ─────────────────────────────────────

test('instellingen: Community management per pakket, foto en video per uur bevestigd, looptijd 6 en daarna 12', () => {
  assert.deepEqual(W.media.pakketten.map((p) => [p.key, p.prijs, p.community]), [['klein', 595, 125], ['middel', 1195, 195], ['groot', 1495, 295]])
  // Prijslijst van 30 nov 2026: Community management en de halve dagen zijn bevestigd.
  assert.equal(W.media.community_management.bevestigd, true)
  assert.match(W.media.community_management.uitleg, /werkdagen binnen 24 uur/)
  const status = Object.fromEntries(W.media.losse_items.map((x) => [x.key, x.bevestigd]))
  assert.deepEqual(status, { video_uur: true, foto_uur: true, video_halve_dag: true, foto_halve_dag: true })
  assert.equal(W.media.looptijd_eerste_maanden, 6)
  assert.equal(W.media.verlenging_maanden, 12)
  // aan te passen, ongeldig = de beginwaarde
  assert.equal(leesWerking({ media: { pakketten: [{ key: 'groot', community: 320 }] } }).media.pakketten[2].community, 320)
  assert.equal(leesWerking({ media: { pakketten: [{ key: 'groot', community: 'veel' }] } }).media.pakketten[2].community, 295)
})

test('offerte met pakket Groot en Community management toont € 1.495 en € 295', () => {
  const i = leesInhoud(pakketInOfferte(leeg(), 'groot', true, W.media))
  const p = berekenPrijs(i.prijs, i.extra)
  const [maand, cm] = p.lijnen
  assert.equal(maand.omschrijving, 'Maandelijkse vergoeding')
  assert.match(maand.detail ?? '', /6 maanden × €\s1\.495/)
  assert.equal(cm.omschrijving, 'Community management')
  assert.match(cm.detail ?? '', /6 maanden × €\s295/)
  assert.equal(cm.bedrag, 295 * 6)
  assert.equal(p.maandelijks, 1495 + 295)
  assert.equal(p.excl, (1495 + 295) * 6)
  assert.equal(i.fiches.social_media!.community, 'ja')
  // ander pakket: de prijs van Community management volgt mee, er blijft één lijn
  const k = leesInhoud(pakketInOfferte(i, 'klein', true, W.media))
  assert.deepEqual(k.extra.map((e) => [e.omschrijving, e.bedrag]), [['Community management', '125']])
  // zonder Community management: de lijn valt weg
  assert.equal(pakketInOfferte(i, 'groot', false, W.media).extra.length, 0)
  // een verlenging loopt 12 maanden
  const v = leesInhoud(pakketInOfferte(leeg(), 'groot', true, W.media, { verlenging: true }))
  assert.equal(v.fiches.social_media!.looptijd, '12')
  assert.equal(berekenPrijs(v.prijs, v.extra).excl, (1495 + 295) * 12)
})

test('bestaande offertes blijven precies zoals ze waren', () => {
  const oud = { algemeen: { projectnaam: 'Oud' }, diensten: ['social_media'], fiches: { social_media: { pakket: 'Groei' } }, prijs: { setup: '500', maandelijks: '1250', maanden: '12', btw: '21' }, extra: [{ omschrijving: 'Extra shoot', bedrag: '450' }] }
  const i = leesInhoud(oud)
  assert.deepEqual(i.extra, [{ omschrijving: 'Extra shoot', bedrag: '450' }])
  const p = berekenPrijs(i.prijs, i.extra)
  assert.equal(p.excl, 500 + 1250 * 12 + 450)
  assert.equal(p.maandelijks, 1250)
})

// ── 2. Presets met fiche ────────────────────────────────────────────────────

test('presets uit de tabel: prijzen en status, op maat zonder prijs', () => {
  const tabel = Object.fromEntries(STANDAARD_PRESETS.items.map((p) => [p.key, [p.prijs, p.per, p.bevestigd]]))
  assert.deepEqual(tabel, {
    website_onepager: [995, 'eenmalig', true], website_5: [1995, 'eenmalig', true], website_10: [2995, 'eenmalig', true], website_maat: [null, 'eenmalig', true],
    cms: [750, 'eenmalig', true], online_betalen: [750, 'eenmalig', true], hosting: [30, 'maand', true], hosting_db: [65, 'maand', true],
    // Prijslijst van 30 nov 2026.
    onderhoud_1: [65, 'maand', true], onderhoud_5: [105, 'maand', true], onderhoud_10: [145, 'maand', true], onderhoud_db: [35, 'maand', true],
    ads_een: [495, 'maand', true], ads_beide: [895, 'maand', true], strategie: [2950, 'eenmalig', true], sparren: [395, 'maand', true],
  })
  assert.ok(preset('cms').vanaf && preset('online_betalen').vanaf)
  // op maat krijgt nooit een prijs, ook niet uit de instellingen
  assert.equal(leesPresets({ items: [{ key: 'website_maat', prijs: 5000 }] }).items.find((p) => p.key === 'website_maat')!.prijs, null)
  assert.equal(leesPresets({ items: [{ key: 'hosting', prijs: 19, bevestigd: false }] }).items.find((p) => p.key === 'hosting')!.bevestigd, false)
})

test('een preset zet fiche en prijs op de offerte, nog een klik haalt ze weg', () => {
  let i = presetInOfferte(leeg(), preset('website_5'))
  i = presetInOfferte(i, preset('onderhoud_5'), { maanden: 12 })
  const s = leesInhoud(i)
  assert.deepEqual(s.diensten, ['website'])
  const f = ficheWeergave('website', s.fiches.website!)
  assert.ok(f.inbegrepen.includes("Tot 5 pagina's") && f.inbegrepen.includes('1 uur aanpassingen per maand'))
  assert.ok(f.niet.includes('Hosting en domein (apart)'))
  const p = berekenPrijs(s.prijs, s.extra)
  assert.equal(p.excl, 1995 + 105 * 12)
  assert.match(p.lijnen[1].detail ?? '', /12 maanden × €\s105/)
  // weg: de lijn en de regels die enkel die preset nodig had
  const z = presetUitOfferte(i, preset('onderhoud_5'), W.presets.items)
  assert.equal(z.extra.length, 1)
  assert.ok(!String(z.fiches.website!.inbegrepen).includes('1 uur aanpassingen per maand'))
  assert.ok(String(z.fiches.website!.niet_inbegrepen).includes('Onderhoud (apart)'), 'gedeelde regels van de website blijven')
  // op maat: bewaren kan pas met een prijs
  const m = leesInhoud({ ...presetInOfferte(leeg(), preset('website_maat')), algemeen: { projectnaam: 'Site', geldig_tot: '2026-12-28' } })
  assert.ok(controleerOpmaak(m, { klant: true, verantwoordelijke: 'bram', vandaag: '2026-11-28' }).some((x) => /op maat/.test(x.fout)))
})

test('een offerte voor Ads heeft geen opstartkost en het budget nooit in ons honorarium', () => {
  const met = { ...leeg(), diensten: ['ads' as const], prijs: { setup: '500', advertentiebudget: '1000', budget_via_ons: 'ja', btw: '21' } }
  const i = leesInhoud(presetInOfferte(met, preset('ads_een'), { maanden: 6 }))
  assert.ok(heeftAds(i))
  assert.equal(i.prijs.setup, undefined, 'de opstartkost is weg')
  assert.equal(i.prijs.budget_via_ons, 'nee')
  const p = berekenPrijs(i.prijs, i.extra)
  assert.ok(!p.lijnen.some((l) => /setup|opstart/i.test(l.omschrijving)))
  assert.ok(!p.lijnen.some((l) => /budget/i.test(l.omschrijving)))
  assert.equal(p.excl, 495 * 6)
  assert.equal(p.budgetApart, 1000)
  // ook als iemand de opstartkost achteraf terugzet: de server haalt ze weg
  const terug = leesInhoud({ ...i, prijs: { ...i.prijs, setup: '250', budget_via_ons: 'ja' } })
  assert.equal(berekenPrijs(terug.prijs, terug.extra).excl, 495 * 6)
  const f = ficheWeergave('ads', i.fiches.ads!)
  assert.ok(f.niet.some((r) => /rechtstreeks/.test(r)))
})

test('losse foto of video komt met haar fiche', () => {
  const i = losItemInOfferte(leeg(), W.media.losse_items[1])
  assert.deepEqual(i.diensten, ['video_foto'])
  assert.match(String(i.fiches.video_foto!.inbegrepen), /nabewerking inbegrepen/)
  assert.equal(i.extra[0].bedrag, '195')
})

// ── 3. Branding ─────────────────────────────────────────────────────────────

test('brandingpakketten: prijs, doorlooptijd, rondes en schema, alles een voorstel, volgorde Autoriteit, Compleet, Basis', () => {
  const B = STANDAARD_PRESETS.branding
  assert.equal(B.bevestigd, true) // bevestigd met de prijslijst van 30 nov 2026
  assert.deepEqual(brandingInVolgorde(B.pakketten).map((p) => [p.naam, p.prijs, p.weken_van, p.weken_tot, p.revisies_logo, schemaTekst(p.schema)]), [
    ['Autoriteit', 6950, 8, 12, 3, '30% bij de start, 30% na het concept, 40% bij oplevering'],
    ['Compleet', 3950, 6, 8, 2, '40% bij de start, 30% na het concept, 30% bij oplevering'],
    ['Basis', 1950, 4, 4, 2, '50% bij de start, 50% bij oplevering'],
  ])
  assert.equal(B.extra_ronde, 120)
  assert.equal(geldigSchema([{ moment: 'start', pct: 50 }, { moment: 'start', pct: 50 }]), null)
  assert.equal(geldigSchema([{ moment: 'start', pct: 60 }, { moment: 'oplevering', pct: 30 }]), null)
})

test('brandingpakket Compleet zet drie facturen klaar volgens 40/30/30', () => {
  const i = leesInhoud(brandingInOfferte(leeg(), 'compleet', W.presets.branding))
  const br = brandingUitInhoud(i)!
  assert.equal(br.key, 'compleet')
  assert.equal(br.bedrag, 3950)
  assert.equal(i.prijs.betaling, '40% bij de start, 30% na het concept, 30% bij oplevering')
  assert.match(String(i.fiches.branding!.pakketten_overzicht), /^Autoriteit: .*\nCompleet: .*\(gekozen\)\nBasis: /)
  const f = brandingFacturen({ naam: 'Compleet', bedrag: br.bedrag, schema: br.schema! })
  assert.deepEqual(f.map((x) => [x.sleutel, x.bedrag, x.wacht, x.type]), [
    ['1-start', 1580, null, 'voorschot'], ['2-concept', 1185, 'branding_concept', 'eenmalig'], ['3-oplevering', 1185, 'branding_oplevering', 'saldo'],
  ])
  assert.equal(f.reduce((t, x) => t + x.bedrag, 0), 3950)
  assert.equal(momentVanSleutel(brandingSleutel('00000000-0000-0000-0000-000000000001', f[1].sleutel)), 'concept')
  // afronding: de laatste factuur vangt het verschil op
  const r = brandingFacturen({ naam: 'X', bedrag: 1000, schema: [{ moment: 'start', pct: 33.33 }, { moment: 'concept', pct: 33.33 }, { moment: 'oplevering', pct: 33.34 }] })
  assert.equal(Math.round(r.reduce((t, x) => t + x.bedrag, 0) * 100) / 100, 1000)
})

test('upgradegarantie: binnen 30 dagen een pakket hoger = enkel het verschil', () => {
  const B = W.presets.branding
  const vorige: VorigeBranding = { offerteId: '00000000-0000-0000-0000-0000000000aa', nummer: 'OF-2026-010', key: 'basis', naam: 'Basis', waarde: 1950, aanvaardOp: '2026-11-10T10:00:00Z' }
  const u = upgradeVoorstel(vorige, pakket('compleet'), B, '2026-11-28')
  assert.deepEqual([u.kan, u.verschil], [true, 2000])
  const i = leesInhoud(brandingInOfferte(leeg(), 'compleet', B, { vorige, verschil: u.verschil }))
  const br = brandingUitInhoud(i)!
  assert.equal(br.bedrag, 2000)
  assert.equal(br.upgradeVan, vorige.offerteId)
  assert.match(br.lijn.omschrijving, /upgrade van Basis, OF-2026-010/)
  assert.equal(berekenPrijs(i.prijs, i.extra).excl, 2000)
  // de facturen volgen het schema op het verschil
  assert.deepEqual(brandingFacturen({ naam: 'Compleet', bedrag: br.bedrag, schema: br.schema! }).map((x) => x.bedrag), [800, 600, 600])
  // te laat, of geen pakket hoger: geen upgrade
  assert.equal(upgradeVoorstel(vorige, pakket('compleet'), B, '2026-12-11').kan, false)
  assert.equal(upgradeVoorstel(vorige, pakket('basis'), B, '2026-11-28').kan, false)
  assert.equal(upgradeVoorstel({ ...vorige, key: 'autoriteit', naam: 'Autoriteit' }, pakket('compleet'), B, '2026-11-28').kan, false)
  assert.equal(upgradeVoorstel(null, pakket('compleet'), B, '2026-11-28').kan, false)
})

test('starttoestand, vertraging door late feedback en verwachte opleverdatum', () => {
  const s = starttoestand({ aanvaardOp: '2026-11-02T10:00:00Z', voorschotBetaaldOp: '2026-11-05', voorschotBestaat: true, vragenlijstOp: null, sjabloon: true, verstuurd: true })
  assert.equal(s.start, null)
  assert.match(s.stappen[2].uitleg ?? '', /nog geen antwoord/)
  assert.match(starttoestand({ aanvaardOp: null, voorschotBetaaldOp: null, voorschotBestaat: false, vragenlijstOp: null, sjabloon: false, verstuurd: false }).stappen[2].uitleg ?? '', /ontbreekt/)
  const klaar = starttoestand({ aanvaardOp: '2026-11-02T10:00:00Z', voorschotBetaaldOp: '2026-11-05', voorschotBestaat: true, vragenlijstOp: '2026-11-04T08:00:00Z', sjabloon: true, verstuurd: true })
  assert.equal(klaar.start, '2026-11-05')
  // gedeeld op maandag 16 nov, antwoord op maandag 23 nov = 5 werkdagen: 2 te laat
  assert.equal(werkdagenTussen('2026-11-16', '2026-11-23'), 5)
  const v = feedbackVertraging([{ gedeeld: '2026-11-16T09:00:00Z', antwoord: '2026-11-23T09:00:00Z' }, { gedeeld: '2026-11-24T09:00:00Z', antwoord: '2026-11-25T09:00:00Z' }], 3, '2026-11-28')
  assert.equal(v.dagen, 2)
  // 5 nov + 8 weken = 31 dec, + 2 werkdagen = 4 jan 2027
  assert.equal(verwachteOplevering(klaar.start, 8, v.dagen), '2027-01-04')
  assert.equal(verwachteOplevering(null, 8, 0), null)
  assert.ok(isIntakeHuisstijl({ doel: 'Intake huisstijl & logo' }) && isIntakeHuisstijl({ titel: 'Vragenlijst huisstijl — Garage' }) && !isIntakeHuisstijl({ doel: 'Feedback' }))
})

test('een factuur die wacht op Opleveringen telt nog niet als te factureren', () => {
  const s = bepaalStatus({ ruweStatus: 'te_versturen', datum: '2026-11-28', ontbrekend: [], vandaag: '2026-11-28', wachtOp: 'branding_concept' })
  assert.equal(s, 'wacht_op_oplevering')
  assert.ok(teltNiet(s))
  assert.equal(tabVan({ status: s }), null)
  assert.equal(bepaalStatus({ ruweStatus: 'verstuurd', datum: '2026-11-28', ontbrekend: [], vandaag: '2026-11-28', wachtOp: 'branding_concept' }), 'verstuurd')
})

// ── Servers: facturen klaarzetten (idempotent) en betaaltermijn Media ───────

type Rij = Record<string, any>
function nepAdmin(t: Record<string, Rij[]>) {
  let n = 0
  return {
    t,
    from(tabel: string) {
      t[tabel] ??= []
      let filters: ((r: Rij) => boolean)[] = []
      let patch: Rij | null = null
      let nieuw: Rij[] | null = null
      const rijen = () => t[tabel].filter((r) => filters.every((f) => f(r)))
      const uitvoeren = () => {
        if (nieuw) {
          for (const r of nieuw) {
            if (tabel === 'invoices' && r.voorstel_sleutel && t.invoices.some((x) => x.voorstel_sleutel === r.voorstel_sleutel && !['geannuleerd', 'gecrediteerd'].includes(x.status))) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
            t[tabel].push({ id: `id-${++n}`, ...r })
          }
          return { data: t[tabel].slice(-nieuw.length), error: null }
        }
        const lijst = rijen()
        if (patch) for (const r of lijst) Object.assign(r, patch)
        return { data: lijst, error: null }
      }
      const q: any = {
        select: () => q, order: () => q, limit: () => q,
        eq: (k: string, w: any) => { filters.push((r) => r[k] === w); return q },
        neq: (k: string, w: any) => { filters.push((r) => r[k] !== w); return q },
        in: (k: string, w: any[]) => { filters.push((r) => w.includes(r[k])); return q },
        is: (k: string, w: any) => { filters.push((r) => (r[k] ?? null) === w); return q },
        like: (k: string, w: string) => { const pre = w.replace(/%$/, ''); filters.push((r) => String(r[k] ?? '').startsWith(pre)); return q },
        insert: (r: Rij | Rij[]) => { nieuw = Array.isArray(r) ? r : [r]; return q },
        update: (p: Rij) => { patch = p; return q },
        maybeSingle: async () => { const u = uitvoeren(); return { data: Array.isArray(u.data) ? u.data[0] ?? null : u.data, error: u.error } },
        single: async () => { const u = uitvoeren(); return { data: Array.isArray(u.data) ? u.data[0] ?? null : u.data, error: u.error } },
        then: (ok: any, nok: any) => Promise.resolve(uitvoeren()).then(ok, nok),
      }
      return q
    },
  }
}

const OFFERTE = '11111111-1111-1111-1111-111111111111'
const KLANT = '22222222-2222-2222-2222-222222222222'

test('na akkoord: Compleet = drie facturen bij Te factureren (twee wachten), 30 dagen termijn, nooit dubbel', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { brandingNaAkkoord, zetBrandingKlaar, trajectenVanKlant } = require('../lib/branding/server') as typeof import('../lib/branding/server')
  const inhoud = brandingInOfferte(leeg(), 'compleet', W.presets.branding)
  const db = nepAdmin({
    offertes: [{ id: OFFERTE, client_id: KLANT, merk: 'nextgenmedia', status: 'geaccepteerd', inhoud, bron: 'opgemaakt', offertenummer: 'OF-2026-020', titel: 'Branding', geaccepteerd_op: '2026-11-28T09:00:00Z', klant_naam: 'Garage' }],
    app_settings: [{ key: 'facturatie', value: { betalingstermijn_dagen: 30 } }],
    bedrijven: [{ slug: 'nextgenmedia', betaaltermijn_dagen: 30 }],
    invoices: [],
  })
  const r = await brandingNaAkkoord(db as any, OFFERTE)
  assert.equal(r.aantal, 3)
  const f = db.t.invoices
  assert.deepEqual(f.map((x) => [x.amount_excl, x.wacht_op, x.voorstel_sleutel]), [
    [1580, null, `branding:${OFFERTE}:1-start`], [1185, 'branding_concept', `branding:${OFFERTE}:2-concept`], [1185, 'branding_oplevering', `branding:${OFFERTE}:3-oplevering`],
  ])
  assert.ok(f.every((x) => x.status === 'te_versturen' && x.payment_term_days === 30 && x.bedrijf === 'nextgenmedia'))
  // twee keer = nooit dubbel
  assert.equal((await brandingNaAkkoord(db as any, OFFERTE)).aantal, 0)
  assert.equal(db.t.invoices.length, 3)
  // het concept goedgekeurd: enkel die factuur komt vrij
  assert.equal(await zetBrandingKlaar(db as any, OFFERTE, 'concept', null), 1)
  assert.deepEqual(db.t.invoices.map((x) => x.wacht_op), [null, null, 'branding_oplevering'])
  assert.equal(await zetBrandingKlaar(db as any, OFFERTE, 'concept', null), 0, 'twee keer = één keer')
  // het traject van de klant: met de inbegrepen rondes voor Opleveringen
  const t = await trajectenVanKlant(db as any, KLANT)
  assert.deepEqual(t.map((x) => [x.key, x.revisies]), [['compleet', 2]])
  // NextGenSolutions of een offerte zonder branding: niets
  db.t.offertes[0].merk = 'nextgensolutions'
  db.t.invoices.length = 0
  assert.equal((await brandingNaAkkoord(db as any, OFFERTE)).aantal, 0)
})

test('een nieuwe offerte of factuur van Media heeft 30 dagen termijn', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { betaaltermijnVan } = require('../lib/bedrijven/betaaltermijn-server') as typeof import('../lib/bedrijven/betaaltermijn-server')
  // Media op 30 (migratie fase 6a), de terugval bij Offertes blijft 14: de termijn van het bedrijf gaat voor.
  const db = nepAdmin({ bedrijven: [{ slug: 'nextgenmedia', betaaltermijn_dagen: 30 }, { slug: 'algemeen', betaaltermijn_dagen: null }], app_settings: [] })
  assert.equal(await betaaltermijnVan(db as any, 'nextgenmedia', 14), 30, 'offerte')
  assert.equal(await betaaltermijnVan(db as any, 'nextgenmedia'), 30, 'factuur')
  // een bedrijf zonder eigen termijn: de terugval van Offertes
  assert.equal(await betaaltermijnVan(db as any, 'algemeen', 14), 14)
})

// ── 4. Looptijd en verlenging ───────────────────────────────────────────────

test('het verlengingsgesprek stelt een contract van 12 maanden voor', () => {
  assert.deepEqual(verlengingVoorstel('2027-01-31', W.media.verlenging_maanden), { van: '2027-02-01', tot: '2028-01-31', maanden: 12 })
  assert.deepEqual(verlengingVoorstel('2027-06-30', 12), { van: '2027-07-01', tot: '2028-06-30', maanden: 12 })
  // Een looptijd van de app eindigt op de 1ste (de dag erna): de verlenging begint die dag, niet op de 2de.
  assert.deepEqual(verlengingVoorstel('2027-01-01', 12), { van: '2027-01-01', tot: '2027-12-31', maanden: 12 })
})

test('de offerte-pdf met pakket, Community management, preset en branding wordt gemaakt', async () => {
  const { maakOffertePdf } = await import('../lib/offerte-pdf')
  const { offerteBedrijf, contactUitPersoneel } = await import('../lib/offerte-afzender')
  const { PDFDocument } = await import('pdf-lib')
  let i = pakketInOfferte(leeg(), 'groot', true, W.media)
  i = presetInOfferte(i, preset('sparren'), { maanden: 6 })
  i = brandingInOfferte(i, 'compleet', W.presets.branding)
  const inhoud = leesInhoud({ ...i, algemeen: { ...i.algemeen, projectnaam: 'Social media en branding' } })
  const pdf = await maakOffertePdf({
    merk: 'nextgenmedia', bedrijf: offerteBedrijf({ naam: 'NextGenMedia', website: 'nextgenmedia.be' }),
    contact: contactUitPersoneel('bram', { voornaam: 'Test', achternaam: 'Persoon', email: 'info@nextgenmedia.be', telefoon: '' }), foto: null,
    betalingstermijn: 30, klant: { naam: 'Klant BV', contact: null, email: null, telefoon: null, adres: null, btw: null }, nummer: 'OF-2026-099', inhoud, voorbeeld: true,
  })
  assert.ok((await PDFDocument.load(pdf)).getPageCount() >= 2)
})
