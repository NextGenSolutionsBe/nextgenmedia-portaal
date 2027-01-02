// Knoppen naar een module die je niet hebt, brachten een medewerker zonder uitleg terug naar het Command Center.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { modulesForApiPath, modulesForPagePath, paginaModules, pathToModule } from '../lib/staff'
import { START_SJABLONEN } from '../lib/team/rollen'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MijnModules, PaginaLink } from '../components/admin/mijn-modules'

;(globalThis as { React?: unknown }).React = React

test('een offerte opmaken mag met dezelfde modules als de API', () => {
  const api = [...modulesForApiPath('/api/admin/offertes/opmaken')!].sort()
  assert.deepEqual([...modulesForPagePath('/admin/offertes/opmaken')!].sort(), api)
  // De rest van Offertes (alle offertes, sjablonen, instellingen) blijft bij de module Offertes.
  assert.deepEqual(modulesForPagePath('/admin/offertes'), ['offertes'])
  assert.deepEqual(modulesForPagePath('/admin/offertes/opmakenx'), ['offertes'])
})

test('gedeelde schermen tonen geen link naar een andere module zonder eerst te kijken of je ze hebt', () => {
  // [bestand, wat erin staat, wat ervoor moet staan op dezelfde regel]
  const REGELS: [string, RegExp, RegExp][] = [
    ['components/admin/offertes-bij.tsx', /tab=sjablonen|verwijder\(o\)/, /mag\('offertes'\) &&/],
    ['app/admin/opdrachten/opdracht-venster.tsx', /\/admin\/contracts\//, /magContracten &&/],
    ['app/admin/opdrachten/opdracht-venster.tsx', /contractOpen=/, /contractOpen=\{magContracten &&/],
    ['app/admin/opdrachten/opdrachten-client.tsx', /setInstellingen\(true\)/, /mag\('sales'\) &&/],
    ['app/admin/contracts/[id]/contract-facturatie.tsx', /setNieuweFactuur\(true\)|setFactuurId\(i\.|setKostenVan\(i\)/, /mag\('invoices'\) &&/],
    ['app/admin/invoices/factuur-editor.tsx', /useState\(\(\) => !invoiceId|kop\.contract_id && !slim/, /magContract\b/],
    ['app/admin/email/notifications/page.tsx', /<ReportNowButton/, /zaakvoerder &&/],
    ['components/admin/klant-kiezer.tsx', /soort: 'nieuw' as const/, /magNieuw \?/],
    ['app/admin/layout.tsx', /<MijnModules /, /modules=\{mijnModules\}/],
    ['app/admin/layout.tsx', /const mijnModules =/, /openModules\(instellingen,/],
  ]
  for (const [bestand, wat, eerst] of REGELS) {
    const regels = readFileSync(bestand, 'utf8').split('\n').filter((r) => wat.test(r) && /<[A-Za-z]|useState|as const|const mijnModules|kop\.|contractOpen/.test(r))
    assert.ok(regels.length, bestand)
    for (const r of regels) assert.match(r, eerst, `${bestand}: ${r.trim().slice(0, 140)}`)
  }
})

/** Combinaties die niet uit een sjabloon komen maar in het echt bestaan (Klanten zonder Offertes, Pipeline of Klantovereenkomsten). */
const EIGEN_SETS: { key: string; modules: string[] }[] = [
  { key: 'foto en video', modules: ['content', 'metricool', 'uploads', 'info', 'clients', 'formulieren', 'purchases', 'agenda', 'aanvragen', 'opleveringen', 'shoots', 'personeel', 'meetings'] },
  { key: 'video met werkopdrachten', modules: ['clients', 'metricool', 'uploads', 'content', 'purchases', 'formulieren', 'info', 'agenda', 'events', 'shoots', 'meetings', 'werkopdrachten', 'email', 'nieuwsbrieven', 'opleveringen'] },
  { key: 'grafisch ontwerp', modules: ['metricool', 'clients', 'uploads', 'email', 'formulieren', 'purchases', 'agenda', 'aanvragen', 'opleveringen', 'materiaal', 'onze_partners', 'shoots', 'nieuwsbrieven', 'events', 'content', 'meetings'] },
]

/** Schermen waar zo'n link wel mag staan, met waarom iedereen die hem ziet ook die pagina heeft. */
const ELDERS_GEREGELD: Record<string, string> = {
  'components/admin/sidebar.tsx': 'toont enkel de modules die je hebt',
  'components/admin/quick-actions.tsx': 'de snelknoppen staan enkel bij zaakvoerders',
  'components/admin/mail-projecten.tsx': 'enkel met de module Pipeline',
  'components/admin/mail-taken.tsx': 'staat uit',
  'components/admin/projecten/meta-leads.tsx': 'opent vanuit de Pipeline',
  'components/admin/velden-zoeken.tsx': 'staat op de contractpagina',
  'components/admin/wacht-op-klant.tsx': 'staat op Klanten',
  'components/admin/offertes-bij.tsx': 'eigen test hierboven',
  'components/contracten/verzonden-mails.tsx': 'staat bij Klantovereenkomsten',
  'components/werkopdrachten/bij-project.tsx': 'het blok toont zich enkel met de module Werkopdrachten',
  'app/admin/clients/[id]/client-hub.tsx': 'elke tegel is een PaginaLink (test hieronder)',
  'app/admin/clients/[id]/client-contracten.tsx': 'de klantfiche geeft door wat je mag',
  'app/admin/clients/[id]/page.tsx': 'Nieuw contract enkel met dat recht, een regel hoger',
  'app/admin/agenda/shoot-venster.tsx': 'shoots staan enkel in de agenda van wie de Shoot planner heeft',
  'app/admin/bellijsten/lijst-scherm.tsx': 'eigen test hieronder',
  'app/admin/projecten/tijd-blok.tsx': 'geld en facturen enkel voor zaakvoerders',
  'app/admin/today-panel.tsx': 'telt enkel de modules die je hebt',
  'app/admin/framer/framer-manager.tsx': 'verborgen pagina',
  'components/admin/opslag-meter.tsx': 'staat enkel in de zijbalk van wie de instellingen beheert', 'app/admin/personeel/personeel-client.tsx': 'het tabblad Accounts is enkel voor zaakvoerders',
  'app/admin/sales-today.tsx': 'niet in gebruik', 'app/admin/contracts-widget.tsx': 'niet in gebruik', 'app/admin/finance-widget.tsx': 'niet in gebruik',
  'app/admin/opdrachten/abm-kolom.tsx': 'niet in gebruik', 'app/admin/opdrachten/solutions-kaarten.tsx': 'niet in gebruik',
}

test('geen enkel scherm heeft een link naar een pagina die een startrol niet mag openen', () => {
  const rollen = [...START_SJABLONEN.filter((s) => s.modules.length), ...EIGEN_SETS]
  const mag = (modules: readonly string[], pad: string) => { const m = paginaModules(pad); return !m || m.some((x) => (modules as string[]).includes(x)) }
  const schermen = (map: string): string[] => readdirSync(map, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? schermen(join(map, f.name)) : f.name.endsWith('.tsx') ? [join(map, f.name)] : []))
  const fout: string[] = [], gezien = new Set<string>()
  for (const bestand of [...schermen('app/admin'), ...schermen('components')]) {
    // De pagina waar het scherm op staat; een component kan overal staan.
    const pagina = bestand.startsWith('app/admin') ? `/${dirname(bestand).replace(/^app\//, '').replace(/\[[^\]]+\]/g, 'x')}` : null
    readFileSync(bestand, 'utf8').split('\n').forEach((regel, i) => {
      for (const [heel, pad] of regel.matchAll(/(?:href=\{?|push\(|assign\(|href: ?)["'`](\/admin\/[a-z0-9\-/]*)/g)) {
        const doel = pad.replace(/\/$/, '')
        const mis = rollen.filter((r) => (!pagina || mag(r.modules, pagina)) && !mag(r.modules, doel)).map((r) => r.key)
        if (!mis.length || (pagina && pathToModule(pagina) === pathToModule(doel))) continue
        if (ELDERS_GEREGELD[bestand]) { gezien.add(bestand); continue }
        // PaginaLink kijkt zelf; anders staat de voorwaarde op dezelfde regel.
        const voor = regel.slice(0, regel.indexOf(heel))
        if (voor.lastIndexOf('<PaginaLink') > voor.lastIndexOf('<a ') && voor.lastIndexOf('<PaginaLink') > voor.lastIndexOf('<Link')) continue
        if (/\bmag\w*\b|zaakvoerder|isAdmin/.test(voor)) continue
        fout.push(`${bestand}:${i + 1} → ${doel} (${mis.join(', ')})`)
      }
    })
  }
  assert.deepEqual(fout, [], 'gebruik PaginaLink uit components/admin/mijn-modules.tsx, of zet de voorwaarde op dezelfde regel')
  // Een uitzondering die niet meer nodig is, gaat weg.
  assert.deepEqual(Object.keys(ELDERS_GEREGELD).filter((b) => !gezien.has(b)), [])
})

/** Een link met een berekend adres naar een andere module (of een onbekende plek): waarom iedereen die hem ziet ook die pagina heeft. */
const BEREKEND: Record<string, string> = {
  'components/admin/mijn-modules.tsx': 'PaginaLink zelf', 'components/admin/quick-actions.tsx': 'niet in gebruik', 'components/admin/mail-taken.tsx': 'staat uit',
  'app/admin/sales-today.tsx': 'niet in gebruik', 'app/admin/contracts-widget.tsx': 'niet in gebruik',
  'components/admin/bedrijf-filter-chip.tsx': 'dezelfde pagina, met een andere filter', 'app/admin/page.tsx': 'de tabbladen van het Command Center', 'app/admin/clients/page.tsx': 'dezelfde pagina, met een andere filter',
  'app/admin/email/email-tabs.tsx': 'de tabbladen van het E-mail Center', 'app/admin/metricool/page.tsx': 'dezelfde pagina', 'app/admin/metricool/overzicht.tsx': 'dezelfde pagina, voor een klant',
  'app/admin/formulieren/formulieren-lijst.tsx': 'dezelfde module', 'app/admin/invoices/planner/planner-detail.tsx': 'dezelfde module', 'app/admin/nextgensolutions/ui.tsx': 'de tabbladen die de pagina meegeeft',
  'app/admin/shoots/[id]/shoot-editor.tsx': 'terug naar waar je vandaan kwam', 'app/admin/offertes/opmaken/opmaken-client.tsx': 'terug naar een pagina die je hebt (magOffertes)',
  'app/admin/today-panel.tsx': 'telt enkel de modules die je hebt', 'components/admin/timer-pil.tsx': 'de timer staat er enkel met Projecten',
  'app/admin/recent-activity.tsx': 'enkel zaakvoerders', 'app/admin/financiele-planning/facturen.tsx': 'enkel zaakvoerders', 'components/admin/taken-blok.tsx': 'nog te tekenen, enkel zaakvoerders', 'components/admin/te-classificeren.tsx': 'enkel zaakvoerders',
  'components/admin/sms-knop.tsx': 'opent de berichtenapp', 'components/admin/uren-excel.tsx': 'een download',
  'components/admin/sidebar.tsx': 'toont enkel de modules die je hebt', 'app/admin/contracts/contracts-client.tsx': 'dezelfde module', 'app/admin/revenue/tab-nav.tsx': 'de tabbladen van Financiën', 'app/admin/uploads/uploads-view.tsx': 'het bestand zelf',
  'app/admin/agenda/bestanden.tsx': 'een download', 'app/admin/invoices/factuur-maken.tsx': 'een download',
}

test('een link met een berekend adres in de admin is een PaginaLink, of staat in de lijst met waarom iedereen die hem ziet erheen mag', () => {
  const schermen = (map: string): string[] => readdirSync(map, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? schermen(join(map, f.name)) : f.name.endsWith('.tsx') ? [join(map, f.name)] : []))
  const fout: string[] = [], gezien = new Set<string>()
  for (const bestand of [...schermen('app/admin'), ...schermen('components/admin')]) {
    // Elke <Link> of <a> tot haar sluitende haakje, ook over meerdere regels; een adres dat in een nieuw tabblad opent zonder noopener-regel telt mee.
    const tekst = readFileSync(bestand, 'utf8')
    for (const m of tekst.matchAll(/<(Link|a)\s+((?:[^>]|=>)*?)>/g)) {
      const adres = /href=\{(?!["'`])([^}]*)/.exec(m[2])?.[1]
      if (adres === undefined || (m[1] === 'a' && /rel=/.test(m[2]) && !/^inplanLink|Link\(d\.kaart/.test(adres))) continue
      if (BEREKEND[bestand]) { gezien.add(bestand); continue }
      fout.push(`${bestand}:${tekst.slice(0, m.index).split('\n').length} → ${adres.slice(0, 60)}`)
    }
  }
  assert.deepEqual(fout, [], 'gebruik PaginaLink uit components/admin/mijn-modules.tsx, of zeg in BEREKEND waarom iedereen die de link ziet ook die pagina heeft')
  assert.deepEqual(Object.keys(BEREKEND).filter((b) => !gezien.has(b)), [], 'niet meer nodig')
})

test('PaginaLink: een link voor wie de pagina heeft; anders dezelfde inhoud zonder link, of niets als het een knop is', () => {
  const toon = (modules: string[] | null, props: Partial<React.ComponentProps<typeof PaginaLink>> = {}) => renderToStaticMarkup(React.createElement(MijnModules, {
    modules, children: React.createElement(PaginaLink, { href: '/admin/invoices?item=1', className: 'rij', klik: 'hover:underline', ...props, children: 'Facturen' }),
  }))
  assert.equal(toon(null), '<a class="rij hover:underline" href="/admin/invoices?item=1">Facturen</a>')
  assert.equal(toon(['invoices']), toon(null))
  assert.equal(toon(['clients']), '<span class="rij">Facturen</span>')
  assert.equal(toon(['clients'], { knop: true }), '')
  // Zelfde regel als de middleware: Levering is een gedeelde pagina, en Mijn account mag iedereen.
  assert.match(toon(['ngs_levering'], { href: '/admin/nextgensolutions/levering?tab=care' }), /^<a /)
  assert.match(toon(['ngs_levering'], { href: '/admin/nextgensolutions?deal=1' }), /^<span /)
  assert.match(toon([], { href: '/admin/account' }), /^<a /)
  // Instellingen en Werknemers regelt de middleware apart: ook daar geen link die je wegstuurt.
  assert.match(toon(['offertes'], { href: '/admin/instellingen?tab=diensten' }), /^<span /)
  assert.match(toon(['offertes', 'instellingen'], { href: '/admin/instellingen?tab=diensten' }), /^<a /)
  assert.match(toon(['personeel'], { href: '/admin/werknemers' }), /^<span /)
})
