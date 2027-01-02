// Interne werknemers (rol 'employee') + per-module zichtbaarheid binnen de admin.
// Edge-veilig (geen server-only imports): gebruikt in middleware, sidebar én UI.
//
// Admin = ziet alles. Werknemer = enkel modules in staff_members.permissions.
// 'werknemers' (staff-beheer) is ALTIJD admin-only en nooit een togglebare module.

import { DISABLED_MODULE_KEYS } from '@/lib/features'

export type AdminModule = {
  key: string
  label: string
  prefixes: string[]   // /admin-paden die bij deze module horen
}

// Prefixen bevatten zowel pagina-paden (/admin/…) als API-paden (/api/admin/…):
// de middleware gebruikt pathToModule om werknemers óók op API-niveau per module
// af te schermen (pagina verbergen zonder API-gate is schijnveiligheid).
export const ADMIN_MODULES: AdminModule[] = [
  // Agenda: spaces, mappen, lijsten, taken, meetings en docs (de planning die vroeger in ClickUp stond).
  { key: 'agenda',      label: 'Agenda',               prefixes: ['/admin/agenda', '/api/admin/agenda'] },
  { key: 'clients',     label: 'Klanten',              prefixes: ['/admin/clients', '/api/admin/clients', '/api/admin/tasks'] },
  { key: 'contracts',   label: 'Klantovereenkomsten',      prefixes: ['/admin/contracts', '/api/admin/contracts', '/api/admin/contract-templates'] },
  // Aanvragen van diensten en consultancy uit het klantportaal (geen opdrachten of boekingen).
  { key: 'aanvragen',   label: 'Aanvragen',            prefixes: ['/admin/aanvragen', '/api/admin/aanvragen'] },
  // Offertes: sjablonen (pdf's) en verstuurde offertes met publieke link en accepteren.
  { key: 'offertes',    label: 'Offertes',             prefixes: ['/admin/offertes', '/api/admin/offertes'] },
  { key: 'nieuwsbrieven', label: 'Nieuwsbrieven',        prefixes: ['/admin/nieuwsbrieven', '/api/admin/nieuwsbrieven'] },
  { key: 'founders',    label: 'Founders of Flanders', prefixes: ['/admin/founders-of-flanders', '/api/admin/founders-of-flanders'] },
  { key: 'onze_partners', label: 'Onze partners',        prefixes: ['/admin/onze-partners', '/api/admin/onze-partners'] },
  // Webinars, workshops, events en opleidingen waarvoor klanten zich inschrijven.
  { key: 'events',      label: 'Workshops & events',   prefixes: ['/admin/events', '/api/admin/events'] },
  // Opleveringen: video's, ontwerpen, foto's en documenten laten bekijken, downloaden en feedback geven (3 dagen beschikbaar).
  { key: 'opleveringen', label: 'Opleveringen',  prefixes: ['/admin/opleveringen', '/api/admin/opleveringen'] },
  // Shoot planner: kalender met shoots, plan per uur en locatie, briefing (ook met AI), mail met een persoonlijke link.
  { key: 'shoots',      label: 'Shoot planner',        prefixes: ['/admin/shoots', '/api/admin/shoots'] },
  { key: 'content',     label: 'Content / Diensten',   prefixes: ['/admin/services', '/api/admin/social-content', '/api/admin/shoot-feedback', '/api/admin/shoot-ideas', '/api/admin/webdesign'] },
  { key: 'metricool',   label: 'Metricool',            prefixes: ['/admin/metricool', '/api/admin/metricool'] },
  { key: 'blogs',       label: 'Blogs',                prefixes: ['/admin/blog-calendar', '/admin/blogaccounts', '/admin/blogs', '/api/admin/blogs', '/api/admin/blog-accounts', '/api/admin/blog-seo', '/api/admin/blog-settings', '/api/admin/framer'] },
  { key: 'partners',    label: 'Partners',             prefixes: ['/admin/partners', '/api/admin/partners'] },
  { key: 'assignments', label: 'Opdrachten',           prefixes: ['/admin/assignments', '/api/admin/assignments'] },
  { key: 'settlements', label: 'Settlements',          prefixes: ['/admin/settlements'] },
  { key: 'finance',     label: 'Financiën'          , prefixes: ['/admin/revenue', '/api/admin/revenue', '/api/admin/costs', '/api/admin/fiscal-settings', '/api/admin/bv-transitie'] },
  // Meeting Inplanner: Google Agenda + Meet en uitnodiging, ClickUp-taak, herinneringsmail en klantboekingen.
  // Ook bereikbaar met de module Verkoop (zie SHARED_API / SHARED_PAGES).
  { key: 'meetings',    label: 'Meeting Inplanner',    prefixes: ['/admin/meetings', '/api/admin/meetings'] },
  { key: 'nextgensolutions', label: 'NextGenSolutions', prefixes: ['/admin/nextgensolutions', '/api/admin/nextgensolutions'] },
  // Levering van NextGenSolutions apart (28 nov 2026): wie bouwt (Uitvoerder Solutions) ziet geen pipeline, dealwaarden of omzet.
  { key: 'ngs_levering', label: 'NextGenSolutions: levering', prefixes: ['/admin/nextgensolutions/levering', '/api/admin/nextgensolutions/levering'] },
  // Verkoop (15 dec 2026): de bellijsten (koud bellen, focus mode, afspraken en terugbellen). De oude /admin/sales-routes horen er ook nog bij.
  { key: 'sales',       label: 'Verkoop',              prefixes: ['/admin/sales', '/api/admin/sales', '/admin/bellijsten', '/api/admin/bellijsten'] },
  // Verkoopstatistieken: belletjes, afspraken, terugbellen, appointment- en closing rate per persoon en per lijst.
  { key: 'verkoop_statistieken', label: 'Verkoopstatistieken', prefixes: ['/admin/verkoopstatistieken', '/api/admin/verkoopstatistieken'] },
  { key: 'invoices',    label: 'Facturen',             prefixes: ['/admin/invoices', '/api/admin/invoices'] },
  { key: 'vesting',     label: 'Vesting',              prefixes: ['/admin/vesting', '/api/admin/vesting'] },
  { key: 'purchases',   label: 'Aankopen',             prefixes: ['/admin/purchases', '/api/admin/purchases'] },
  // Uitgaven vennoten: aankopen op de zaak met een persoonlijk voordeel (enkel admins = de drie vennoten).
  { key: 'vennoten',    label: 'Uitgaven vennoten',    prefixes: ['/admin/vennoten', '/api/admin/vennoten'] },
  // Aankoopfacturen uit de mail, voor Clearfacts (10 dec 2026; enkel admins = de zaakvoerders).
  { key: 'aankoopfacturen', label: 'Aankoopfacturen', prefixes: ['/admin/aankoopfacturen', '/api/admin/aankoopfacturen'] },
  // Boekhouding & Fiscaal (20 dec 2026; enkel admins = de zaakvoerders).
  { key: 'fiscaal', label: 'Boekhouding & Fiscaal', prefixes: ['/admin/fiscaal', '/api/admin/fiscaal'] },
  // Financiële planning (24 dec 2026; enkel admins = de zaakvoerders): omzet, kosten, lonen, belastingen en advies.
  { key: 'financiele_planning', label: 'Financiële planning', prefixes: ['/admin/financiele-planning', '/api/admin/financiele-planning'] },
  { key: 'uploads',     label: 'Klantuploads',         prefixes: ['/admin/uploads', '/api/admin/uploads'] },
  { key: 'opdrachten',  label: 'Pipeline (klanten)',   prefixes: ['/admin/opdrachten', '/api/admin/opdrachten'] },
  // Remote control (13 dec 2026): je eigen laptop overnemen vanaf je gsm. De routes kijken zelf eigenaar en toegang na.
  { key: 'remote',      label: 'Remote control',       prefixes: ['/admin/remote', '/api/admin/remote'] },
  // Projecten (30 nov 2026): het werk na de Pipeline, per bedrijf een bord met fases per dienst.
  // Het bord van Solutions mag ook met ngs_levering of nextgensolutions (zie SHARED_PAGES / SHARED_API).
  { key: 'projecten',   label: 'Projecten (uitvoering)', prefixes: ['/admin/projecten', '/api/admin/projecten'] },
  { key: 'formulieren', label: 'Formulieren',          prefixes: ['/admin/formulieren', '/api/admin/formulieren'] },
  // Personeel: dossiers, planning, uren en personeelskosten. De medewerker zelf
  // werkt in /team (eigen omgeving, eigen API /api/team), nooit in /admin.
  { key: 'personeel',   label: 'Personeel',            prefixes: ['/admin/personeel', '/api/admin/personeel'] },
  // Werkopdrachten: opdrachten voor medewerkers (briefing, fases, taken, bestanden, uren).
  // De medewerker zelf werkt erin via /team/opdrachten en /api/team/werkopdrachten.
  { key: 'werkopdrachten', label: 'Werkopdrachten',      prefixes: ['/admin/werkopdrachten', '/api/admin/werkopdrachten'] },
  // Algemene contracten: eigen contracten van NextGenMedia (huur, verzekeringen, NDA's …) met e-sign. Enkel zaakvoerders.
  { key: 'algemene_contracten', label: 'Contractbibliotheek', prefixes: ['/admin/algemene-contracten', '/api/admin/algemene-contracten'] },
  { key: 'kantoor',     label: 'Kantoor',              prefixes: ['/admin/kantoor', '/api/kantoor'] },
  // Materiaalbeheer: camera's, lenzen, audio… wie heeft wat sinds wanneer.
  { key: 'materiaal',   label: 'Materiaalbeheer',      prefixes: ['/admin/materiaal', '/api/admin/materiaal'] },
  { key: 'email',       label: 'E-mailcenter',         prefixes: ['/admin/email', '/api/admin/email'] },
  { key: 'info',        label: 'Informatief',          prefixes: ['/admin/informatief', '/api/admin/werkinstructies', '/admin/onboarding', '/admin/maandplanning', '/admin/contentplanning', '/api/admin/month-planning', '/api/admin/month-planning-clients', '/api/admin/contentplanning'] },
]

/** Modules die ZICHTBAAR/toewijsbaar zijn in de UI. ADMIN_MODULES blijft bewust
 *  compleet (pathToModule moet alle paden blijven mappen); uitgeschakelde features
 *  worden hier eruit gefilterd én in de middleware hard geblokkeerd. */
export const VISIBLE_ADMIN_MODULES: AdminModule[] = ADMIN_MODULES.filter((m) => !DISABLED_MODULE_KEYS.includes(m.key))

/** API-paden die élke actieve werknemer mag gebruiken (module-neutrale pickers).
 *  Bevat enkel niet-gevoelige lijstdata (bv. klantnamen voor dropdowns). */
export const STAFF_API_WHITELIST = [
  '/api/admin/clients-list',
  // Btw-nummer opzoeken in het Europese register (publieke gegevens, niets bewaard).
  '/api/admin/btw-opzoeken',
  // Dicteren: een ingesproken notitie opkuisen (enkel tekst in en uit, niets bewaard).
  '/api/admin/dicteren',
  // Shell-brede endpoints: globale zoek + notificaties. Deze routes filteren ZELF
  // per module (lib/actor-modules.ts), dus een werknemer ziet enkel eigen data.
  '/api/admin/search',
  '/api/admin/notifications',
  // Mijn account: enkel het eigen account (naam, e-mail, wachtwoord, foto).
  '/api/admin/account/profiel',
  '/api/admin/account/foto',
  // Mijn onboarding: enkel de eigen checklist afvinken.
  '/api/admin/account/onboarding',
  // Mijn 1-op-1's: enkel gesprekken over mij of die ik voerde (lezen).
  '/api/admin/account/een-op-een',
  // Mijn werking: mijn tellers, Ter controle zetten, een deadline verschuiven (de route kijkt zelf na).
  '/api/admin/account/medewerker',
  // Taken aan elkaar toewijzen (Command Center): elk teamlid.
  '/api/admin/taken',
  // Profielfoto's van het team bij het kiezen van een persoon (enkel naam en foto).
  '/api/admin/team-fotos',
  // Bedrijven en dienstencatalogus: lezen voor elk teamlid; elke schrijfactie
  // controleert zelf (beheer, zaakvoerder of de module van het record).
  '/api/admin/bedrijven',
  // Adressen opzoeken terwijl je typt (afspraken, shoots): enkel het adres gaat naar OpenStreetMap.
  '/api/admin/adressen',
  // Eigen weergaven (bewaarde filters van een lijst): enkel die van het eigen account.
  '/api/admin/weergaven',
]

/** Gevoelige API-paden die ALTIJD admin-only blijven, ook al valt het pad binnen
 *  een module-prefix (wachtwoorden, portaaltoegang, subaccounts, koppel-beheer,
 *  diagnose). Substring-match op het pad. Klant-DELETE blijft daarnaast op
 *  route-niveau admin-only. */
export const STAFF_API_DENY_SUBSTRINGS = [
  '/credentials',
  '/grant-access',
  '/users',
  '/api/admin/metricool/link',
  '/api/admin/metricool/diag',
  '/api/admin/email/diag',
  '/api/admin/email/report-now',
]

export function isStaffApiDenied(path: string): boolean {
  return STAFF_API_DENY_SUBSTRINGS.some((s) => path.includes(s))
}

// Endpoints die in MEERDERE dashboards opduiken. Principe: toegang tot een
// dashboard = alle acties in dat dashboard werken — ook als het onderliggende
// endpoint "van" een andere module lijkt. Een werknemer mag zo'n endpoint dus
// gebruiken als hij ÉÉN van de vermelde modules heeft. Eerste match wint.
const SHARED_API: Array<{ test: (p: string) => boolean; modules: string[] }> = [
  // Klant-subresources die in het content-dashboard (social-media) én de klant-hub
  // opduiken. Strikt op /api/admin/clients/<id>/(clickup-sync|shoot-briefings|shoot-document) —
  // opdracht-sync (/api/admin/assignments/.../clickup-sync) valt hier bewust buiten.
  { test: (p) => /^\/api\/admin\/clients\/[^/]+\/(clickup-sync|shoot-briefings|shoot-document|framer)(\/|\?|$)/.test(p), modules: ['content', 'clients'] },
  // Social media van één klant (pakket, start van de kwartaalcyclus, stil akkoord): content en de klantfiche.
  { test: (p) => p === '/api/admin/social-content/klant' || p.startsWith('/api/admin/social-content/klant?'), modules: ['content', 'clients'] },
  // Meeting Inplanner: de centrale meetingmodule. Setters (Verkoop) boeken er
  // hun afspraken in, dus wie Verkoop mag, mag ook hier binnen.
  { test: (p) => p === '/api/admin/meetings' || p.startsWith('/api/admin/meetings/') || p.startsWith('/api/admin/meetings?'), modules: ['meetings', 'sales'] },
  // Projecten (uitvoering): de route zelf beperkt Solutions-kaarten tot wie Solutions mag en Media-kaarten tot wie projecten mag.
  { test: (p) => p === '/api/admin/projecten' || p.startsWith('/api/admin/projecten/') || p.startsWith('/api/admin/projecten?'), modules: ['projecten', 'ngs_levering', 'nextgensolutions'] },
  // Levering van Solutions: met het eigen recht, of met de hele module NextGenSolutions.
  { test: (p) => p === '/api/admin/nextgensolutions/levering' || p.startsWith('/api/admin/nextgensolutions/levering/') || p.startsWith('/api/admin/nextgensolutions/levering?'), modules: ['ngs_levering', 'nextgensolutions'] },
  // Mail-opvolging op het bord en in het kaartvenster van de Pipeline (3 dec 2026): de route kijkt zelf
  // het recht opdrachten na en toont wie aan één bedrijf vastzit enkel de kaarten van dat bedrijf.
  { test: (p) => p === '/api/admin/mail-opvolging' || p.startsWith('/api/admin/mail-opvolging?'), modules: ['opdrachten'] },
  // De klant uit een contract of offerte lezen (voorstel in de klantkiezer): de route kijkt zelf
  // het recht van het document na (Klantovereenkomsten of Offertes).
  { test: (p) => p === '/api/admin/clients/uit-document', modules: ['contracts', 'offertes', 'opdrachten', 'clients'] },
  // Pipeline bij een contract of voorstel (21 dec 2026): klantgegevens en kaarten om te kiezen (de route kijkt zelf na).
  // Ook met enkel Klanten: een offerte begint ook op de klantfiche.
  { test: (p) => p === '/api/admin/opdrachten/keuze' || p.startsWith('/api/admin/opdrachten/keuze?'), modules: ['contracts', 'offertes', 'opdrachten', 'clients'] },
  // Klantgegevens aanvullen (btw-nummer, adres) vóór een kaart: ook vanuit een contract of voorstel.
  { test: (p) => p === '/api/admin/invoices/klant' || p.startsWith('/api/admin/invoices/klant?'), modules: ['invoices', 'clients', 'contracts', 'offertes', 'opdrachten'] },
  // Offertes versturen kan ook vanuit een projectkaart of de klantdetail.
  { test: (p) => p === '/api/admin/offertes' || p.startsWith('/api/admin/offertes/') || p.startsWith('/api/admin/offertes?'), modules: ['offertes', 'opdrachten', 'clients'] },
  // De projecten van een klant (enkel id en naam) bij een aankoop of een kost.
  { test: (p) => p === '/api/admin/purchases/projecten' || p.startsWith('/api/admin/purchases/projecten?'), modules: ['purchases', 'finance', 'financiele_planning'] },
  // Kosten (cost_entries): in Financiën én in Financiële planning → Kosten (24 dec 2026).
  { test: (p) => p === '/api/admin/costs' || p.startsWith('/api/admin/costs/') || p.startsWith('/api/admin/costs?'), modules: ['finance', 'financiele_planning'] },
  // Excel van een scherm dat zijn cijfers al toont: de route leest zelf niets, ze maakt enkel het bestand.
  // Het recht "exporteren" op één van die modules geldt (actieVoorMethode).
  { test: (p) => p === '/api/admin/export/xlsx', modules: ['formulieren', 'invoices', 'sales', 'finance', 'kantoor'] },
  // Mail-composer: content (scripts/shoot), klanten (hub), contracten, blogs, partners, en alles waar een knop
  // Mail sturen staat: de Pipeline (opvolging), Opleveringen, Levering van Solutions en sparrapporten (Meeting Inplanner).
  { test: (p) => p.startsWith('/api/admin/email/send'), modules: ['email', 'content', 'clients', 'contracts', 'blogs', 'partners', 'formulieren', 'opdrachten', 'opleveringen', 'ngs_levering', 'nextgensolutions', 'meetings'] },
  { test: (p) => p.startsWith('/api/admin/email/context') || p.startsWith('/api/admin/email/templates'), modules: ['email', 'content', 'clients', 'contracts', 'blogs', 'partners', 'formulieren', 'opleveringen'] },
]

/**
 * Module(s) die toegang geven tot een admin-API-pad. Meestal één; gedeelde
 * endpoints geven een lijst (werknemer passeert met één ervan). null = niet
 * gemapt (default-deny voor werknemers).
 */
export function modulesForApiPath(path: string): string[] | null {
  for (const s of SHARED_API) if (s.test(path)) return s.modules
  const single = pathToModule(path)
  return single ? [single] : null
}

/** Pagina's die bij meer dan één module horen: één ervan volstaat (zie SHARED_API). */
const SHARED_PAGES: Array<{ test: (p: string) => boolean; modules: string[] }> = [
  // Een offerte opmaken vanaf een projectkaart of een klant: dezelfde modules als de API.
  { test: (p) => p === '/admin/offertes/opmaken' || p.startsWith('/admin/offertes/opmaken?'), modules: ['offertes', 'opdrachten', 'clients'] },
  { test: (p) => p === '/admin/meetings' || p.startsWith('/admin/meetings/') || p.startsWith('/admin/meetings?'), modules: ['meetings', 'sales'] },
  { test: (p) => p === '/admin/nextgensolutions/levering' || p.startsWith('/admin/nextgensolutions/levering/') || p.startsWith('/admin/nextgensolutions/levering?'), modules: ['ngs_levering', 'nextgensolutions'] },
  { test: (p) => p === '/admin/projecten/solutions' || p.startsWith('/admin/projecten/solutions?'), modules: ['projecten', 'ngs_levering', 'nextgensolutions'] },
]

/** Module(s) die toegang geven tot een /admin-pagina; null = niet gegate. */
export function modulesForPagePath(path: string): string[] | null {
  for (const s of SHARED_PAGES) if (s.test(path)) return s.modules
  const single = pathToModule(path)
  return single ? [single] : null
}

/** Zoals modulesForPagePath, met Instellingen en Werknemers erbij: die regelt de middleware apart. Voor de links op het scherm. */
export function paginaModules(path: string): string[] | null {
  return path.startsWith('/admin/instellingen') ? ['instellingen'] : path.startsWith('/admin/werknemers') ? ['werknemers'] : modulesForPagePath(path)
}

/** Module-key voor een /admin-pad (langste prefix wint), of null = niet gegate. */
export function pathToModule(path: string): string | null {
  let best: { key: string; len: number } | null = null
  for (const m of ADMIN_MODULES) {
    for (const p of m.prefixes) {
      if (path === p || path.startsWith(p + '/') || path.startsWith(p + '?')) {
        if (!best || p.length > best.len) best = { key: m.key, len: p.length }
      }
    }
  }
  return best?.key ?? null
}

export function sanitizeModules(input: unknown): string[] {
  const valid = new Set(ADMIN_MODULES.map((m) => m.key))
  return Array.isArray(input) ? input.filter((k): k is string => typeof k === 'string' && valid.has(k)) : []
}

export function canSeeModule(perms: string[] | null | undefined, key: string | null): boolean {
  if (!key) return true       // ongegate pad (bv. /admin command center)
  return !!perms && perms.includes(key)
}

export type StaffPreset = { key: string; label: string; modules: string[] }
export const STAFF_PRESETS: StaffPreset[] = [
  { key: 'content', label: 'Content/Social', modules: ['clients', 'content', 'metricool', 'blogs', 'info'] },
  { key: 'sales', label: 'Sales/Klanten', modules: ['clients', 'contracts', 'invoices', 'info'] },
  { key: 'operations', label: 'Operations', modules: ['clients', 'content', 'blogs', 'assignments', 'partners', 'info'] },
  { key: 'no_finance', label: 'Alles behalve financieel', modules: ['clients', 'contracts', 'content', 'blogs', 'partners', 'assignments', 'email', 'info'] },
  { key: 'readonly', label: 'Beperkt (klanten + content)', modules: ['clients', 'content'] },
  // Appointment setter: werkt uitsluitend in de Verkoop-module (pipeline +
  // agenda) en ziet verder niets van het platform.
  { key: 'setter', label: 'Appointment setter (enkel Verkoop)', modules: ['sales'] },
]
