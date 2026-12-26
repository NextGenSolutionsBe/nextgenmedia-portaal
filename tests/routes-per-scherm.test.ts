// Een scherm dat je mag openen, roept geen route op die jou weigert: anders staat er een knop die nooit werkt.
// Zo liep wie enkel Klanten had vast bij "Offerte opmaken" (het Pipeline-blok) en bij "Mail sturen" vanaf een kaart.
// Uitvoeren: npx tsx --test tests/routes-per-scherm.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { modulesForApiPath, modulesForPagePath } from '../lib/staff'
import { MODULES } from '../lib/instellingen/model'

/** Onderdelen die een route van een andere module gebruiken, met waarom dat voor niemand een dode knop is. */
const GEREGELD: Record<string, string> = {
  'app/admin/agenda/agenda-app.tsx': 'meetings staan enkel in de agenda van wie ze mag zien; de bellijst enkel met ?bel',
  'app/admin/agenda/extra.tsx': 'elders enkel als bouwsteen, de agenda zelf komt van de agenda',
  'app/admin/agenda/gedeeld.tsx': 'elders enkel als bouwsteen (venster, personen)',
  'app/admin/agenda/lijst-kiezer.tsx': 'enkel als de agenda te lezen is (boom)',
  'app/admin/agenda/omzetten-client.ts': 'enkel na ?omzet uit de agenda',
  'app/admin/agenda/pipeline-keuze.tsx': 'enkel met boom.pipeline: dat zegt de server',
  'app/admin/agenda/reeks.tsx': 'elders enkel als bouwsteen',
  'app/admin/agenda/shoot-venster.tsx': 'shoots staan enkel in de agenda van wie de Shoot planner heeft',
  'app/admin/agenda/team-instellingen.tsx': 'elders enkel als bouwsteen',
  'app/admin/agenda/uren-van-vandaag.tsx': 'toont zich niet zonder Projecten (403)',
  'app/admin/bellijsten/belklok.tsx': 'in de agenda enkel vanuit een terugbeltaak',
  'app/admin/bellijsten/focus.tsx': 'in de agenda enkel vanuit een terugbeltaak',
  'app/admin/bellijsten/gedeeld.tsx': 'in de agenda enkel vanuit een terugbeltaak',
  'app/admin/bellijsten/taak-focus.tsx': 'in de agenda enkel vanuit een terugbeltaak',
  'app/admin/bellijsten/uitkomsten.tsx': 'in de agenda enkel vanuit een terugbeltaak',
  'app/admin/bellijsten/verstuurde-mails.tsx': 'in de agenda enkel vanuit een terugbeltaak',
  'app/admin/clients/[id]/client-blogs.tsx': 'staat uit (lib/features.ts)',
  'app/admin/clients/[id]/client-formulieren.tsx': 'toont zich niet zonder Formulieren (403)',
  'app/admin/clients/[id]/client-months.tsx': 'toont zich niet zonder Planning (403)',
  'app/admin/maandplanning/entry-edit-dialog.tsx': 'opent vanuit client-months',
  'app/admin/invoices/factuur-editor.tsx': 'op het contract enkel met Facturen',
  'app/admin/invoices/interne-kost.tsx': 'op het contract enkel met Facturen',
  'app/admin/invoices/kilometer-venster.tsx': 'op het contract enkel met Facturen',
  'app/admin/invoices/kosten-en-winst.tsx': 'op het contract enkel met Facturen',
  'app/admin/invoices/slim-invullen.tsx': 'bij Facturen enkel met Klantovereenkomsten',
  'app/admin/materiaal/dialogen.tsx': 'elders enkel als bouwsteen (venster)',
  'app/admin/meetings/calendar.tsx': 'verkoopafspraken enkel met Verkoop',
  'app/admin/meetings/meetings-client.tsx': 'verkoopafspraken enkel met Verkoop; in de agenda enkel voor wie meetings ziet',
  'app/admin/nextgensolutions/levering/care-detail.tsx': 'op de klantfiche binnen solutions-blok',
  'app/admin/nextgensolutions/levering/care.tsx': 'op de klantfiche binnen solutions-blok',
  'app/admin/nextgensolutions/ui.tsx': 'enkel de Pipeline van NextGenSolutions gebruikt post()',
  'app/admin/sales/appointments/agenda-dialog.tsx': 'enkel zaakvoerders',
  'app/admin/sales/appointments/availability-panel.tsx': 'enkel zaakvoerders',
  'app/admin/sales/appointments/busy-calendars.tsx': 'enkel zaakvoerders',
  'app/admin/sales/appointments/calendar.tsx': 'enkel met Verkoop',
  'app/admin/sales/appointments/edit-appointment.tsx': 'enkel met Verkoop',
  'app/admin/sales/appointments/lead-kiezer.tsx': 'enkel met Verkoop',
  'app/admin/sales/appointments/outcome-panel.tsx': 'enkel met Verkoop',
  'app/admin/services/social-media/social-media-admin.tsx': 'de rol van de klant is enkel informatief',
  'app/admin/werkopdrachten/nieuw-venster.tsx': 'op een kaart enkel met Werkopdrachten',
  'components/admin/branding-traject.tsx': 'de server zegt of je een betaling mag aanduiden; elk scherm vraagt zijn eigen route',
  'components/admin/clickup-taken.tsx': 'elk scherm vraagt zijn eigen route',
  'components/admin/doorgeven-knop.tsx': 'op de klantfiche enkel met de Pipeline',
  'components/admin/klant-kiezer.tsx': 'Nieuwe klant enkel met Klanten; het document lezen vraagt het scherm van dat document',
  'components/admin/mail-composer.tsx': 'elke soort mail heeft haar eigen route (test hieronder)',
  'components/admin/projecten/instellingen-per-bedrijf.tsx': 'enkel met Verkoop',
  'components/admin/shoot-briefings.tsx': 'briefings en shootdocument zijn gedeeld met Social media',
  'components/admin/solutions-blok.tsx': 'toont zich niet zonder NextGenSolutions (403)',
  'components/admin/sparrapport.tsx': 'toont zich niet zonder Meetings (403)',
  'components/admin/uren-excel.tsx': 'staat bij de uren van vandaag',
  'components/admin/uren-verslag.tsx': 'toont zich niet zonder Facturen (403)',
  'components/shoots/scripts.tsx': 'in het shootvenster',
  'components/werkopdrachten/bij-project.tsx': 'enkel met Werkopdrachten',
  'components/werkopdrachten/gedeeld.tsx': 'enkel met Werkopdrachten',
}

const ENKEL_ZAAKVOERDERS = new Set([...MODULES.filter((m) => m.adminOnly).map((m) => m.key), 'vesting', 'vennoten', 'settings'])

type Bestand = { klant: boolean; imports: string[]; routes: string[] }
const geheugen = new Map<string, Bestand>()
function lees(f: string): Bestand {
  let b = geheugen.get(f)
  if (!b) {
    const s = readFileSync(f, 'utf8')
    const vind = (imp: string) => {
      const pad = imp.startsWith('@/') ? imp.slice(2) : imp.startsWith('.') ? join(dirname(f), imp) : null
      return pad && ['', '.tsx', '.ts', '/index.ts', '/index.tsx'].map((e) => pad + e).find((x) => existsSync(x) && statSync(x).isFile())
    }
    // Enkel wat echt meekomt: types vallen weg bij het bouwen.
    const enkelTypes = (wat: string) => /^\{\s*(type \w+( as \w+)?,?\s*)+\}\s*$/.test(wat)
    b = {
      klant: /^['"]use client['"]/m.test(s.slice(0, 300)),
      imports: [...s.matchAll(/^import (?!type )([\s\S]*?)from ['"]([^'"]+)['"]|import\(['"]([^'"]+)['"]\)/gm)]
        .filter((m) => !m[1] || !enkelTypes(m[1])).map((m) => vind(m[2] ?? m[3])).filter((x): x is string => !!x),
      routes: [...new Set([...s.matchAll(/["'`](\/api\/admin\/[A-Za-z0-9\-/]*)/g)].map((m) => m[1]))],
    }
    geheugen.set(f, b)
  }
  return b
}
const paginas = (map: string): string[] => readdirSync(map, { withFileTypes: true })
  .flatMap((f) => (f.isDirectory() ? paginas(join(map, f.name)) : f.name === 'page.tsx' ? [join(map, f.name)] : []))

test('elk scherm: wie het mag openen, mag ook de routes gebruiken die het oproept', () => {
  const fout = new Set<string>(), nodig = new Set<string>()
  for (const p of paginas('app/admin')) {
    const pad = `/${dirname(relative('app', p))}`.replace(/\[[^\]]+\]/g, 'x')
    const mijn = (modulesForPagePath(pad) ?? []).filter((m) => !ENKEL_ZAAKVOERDERS.has(m))
    if (!mijn.length) continue
    const gezien = new Set<string>(), rij: [string, boolean][] = [[p, false]]
    while (rij.length) {
      const [f, boven] = rij.pop()!
      if (gezien.has(f)) continue
      gezien.add(f)
      const b = lees(f), klant = boven || b.klant
      if (klant && /^(app|components)\//.test(f)) for (const r of b.routes) {
        const mag = modulesForApiPath(r.endsWith('/') ? `${r}x` : r)
        const mis = mag ? mijn.filter((m) => !mag.includes(m)) : []
        if (!mis.length) continue
        if (GEREGELD[f]) nodig.add(f)
        else fout.add(`${f}: ${r} weigert wie ${pad} opent met enkel ${mis.join(' of ')}`)
      }
      for (const n of b.imports) if (!/^app\/api\/|-server\.ts$/.test(n)) rij.push([n, klant])
    }
  }
  assert.deepEqual([...fout].sort(), [], 'deel de route in lib/staff.ts (SHARED_API), of toon de knop enkel met useMagModule')
  // Een uitzondering die niet meer nodig is, gaat weg.
  assert.deepEqual(Object.keys(GEREGELD).filter((f) => !nodig.has(f)), [])
})

test('mail sturen: elk scherm met zo\'n knop mag die mail ook versturen', () => {
  // Waar de knop staat (module), en langs welke route die soort mail vertrekt.
  const SOORTEN: Record<string, [string[], string]> = {
    client: [['content', 'clients'], '/api/admin/email/send'], formulier: [['formulieren'], '/api/admin/email/send'],
    oplevering: [['opleveringen'], '/api/admin/email/send'], project: [['opdrachten'], '/api/admin/email/send'],
    ngs_workflow: [['ngs_levering', 'nextgensolutions'], '/api/admin/email/send'], sparrapport: [['meetings'], '/api/admin/email/send'],
    contract: [['contracts'], '/api/admin/contracts/x/send-mail'], offerte: [['offertes', 'opdrachten', 'clients'], '/api/admin/offertes/x/send-mail'],
    klantaccount: [['clients'], '/api/admin/clients/x/welkomstmail'], meeting: [['meetings', 'sales'], '/api/admin/meetings/x/mail'], shoot: [['shoots'], '/api/admin/shoots/x/mail'],
    factuur: [['invoices'], '/api/admin/invoices/mail'], bellijst: [['sales'], '/api/admin/bellijsten'], ngs_rapport: [['nextgensolutions'], '/api/admin/nextgensolutions/deals/x/rapport'],
    algemeen_contract: [['algemene_contracten'], '/api/admin/algemene-contracten/x/mail'],
  }
  for (const [soort, [modules, route]] of Object.entries(SOORTEN)) {
    const mag = modulesForApiPath(route)!
    for (const m of modules) assert.ok(mag.includes(m), `${soort}: ${route} weigert ${m}`)
  }
  // Geen soort vergeten: alles wat ergens als context van een mailvenster staat, staat hierboven.
  const alle = (map: string): string[] => readdirSync(map, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? alle(join(map, f.name)) : f.name.endsWith('.tsx') ? [join(map, f.name)] : []))
  const gebruikt = new Set(['app', 'components'].flatMap(alle).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/context=\{\{ type: '([a-z_]+)'/g)].map((m) => m[1])))
  assert.deepEqual([...gebruikt].filter((s) => !SOORTEN[s]), [])
})
