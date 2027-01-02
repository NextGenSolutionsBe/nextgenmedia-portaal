import 'server-only'
import { dagenTot, maandenTekst, vandaagBrussel } from '@/lib/content/deadline-model'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { followUp } from '@/lib/contract-status'
import { factuurBestaat } from '@/lib/invoices'
import { rijenBijIds } from '@/lib/alle-rijen'
import { lijstOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { brandingDekt } from '@/lib/branding/model'
import { dealFacturenVan } from '@/lib/facturatie/contract-facturen-server'
import { KLANT_TEKENDE_IN_APP } from '@/lib/contracten/tegenhandtekening'
import { FEATURES } from '@/lib/features'
import { syncGezondheid, SYNC_VEROUDERD_MIN } from '@/lib/sales/clickup-agenda-sync'
import { onderhoudOpvolgen, resterendTekst, type MaintenanceClient } from '@/lib/maintenance'
import { opleveringStatus, volgendeStap, revisieStand, type Versie as OpVersie } from '@/lib/opleveringen'
import { offerteWeergave, moetOpvolgen, isVerlopen, OPVOLGEN_NA_DAGEN, type Offerte } from '@/lib/offertes'
import { samenvatting, grootte, OPSLAG_LIMIET_GB, type RuwVerbruik } from '@/lib/opslag'
import { STATUS as AANVRAAG_STATUS, nieuweAanvraagTitel, type AanvraagSoort } from '@/lib/aanvragen/model'
import { projectNaam } from '@/lib/opdrachten-kanban'
import { laadOpvolgingen } from '@/lib/mail-opvolging/server'
import { moetOpvolgen as mailMoetOpvolgen, DREMPELS as MAIL_DREMPELS } from '@/lib/mail-opvolging/regels'
import { teDoen, gewenst, beschikbaar, meeting as meetingLabel, looptAf, info as infoLabel, taakLabel, vergelijkLabels, brusselDag, plusDagen, plusWerkdagen, type OpvolgLabel, type OpvolgTaak, type TaakVoorstel } from '@/lib/opvolging-label'
import { taakIsAf } from '@/lib/sales/lead-taken'
import { tegentekenSleutel } from '@/lib/contracten/tegenhandtekening-server'
import { verlengingNodig, verlengingDeadline, verlengingVoorstel } from '@/lib/financieel/fase7'
import { pastBijFilter, MEDIA, SOLUTIONS, type BedrijfFilter } from '@/lib/bedrijven/model'
import { fiscaleHerinneringen, fiscaleRegel } from '@/lib/fiscaal/opvolging-server'
import { dagBrussel } from '@/lib/personeel/tijd'

// Eén bron voor meldingen + "Vandaag": alles live afgeleid uit bestaande data
// (geen nieuwe tabel). Gelezen/niet-gelezen wordt client-side in localStorage
// bijgehouden zodat er geen migratie of dataschrijven nodig is.

export type NotifPriority = 'high' | 'med' | 'low'
export type Notif = {
  id: string            // stabiel, bv. "invoice:<uuid>" → voor read-state
  kind: string          // invoice | contract | blog | website | client
  priority: NotifPriority
  title: string
  date: string | null
  href: string
}

const todayISO = () => dagBrussel(new Date())
const thisMonth = () => dagBrussel(new Date()).slice(0, 7)

/** Het opslagverbruik (voor de melding vanaf 70%), een uur onthouden per serverinstantie. */
let opslagCache: { tot: number; data: unknown } | null = null

export async function buildNotifications(): Promise<Notif[]> {
  let admin: ReturnType<typeof createAdminSupabaseClient>
  try { admin = createAdminSupabaseClient() } catch { return [] }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const safe = async <T,>(p: PromiseLike<{ data: T[] | null }>): Promise<T[]> => { try { return (await p).data ?? [] } catch { return [] } }

  const since = new Date(Date.now() - 7 * 86400000).toISOString()
  const [invoices, contracts, blogs, webRequests, clients, clientMap] = await Promise.all([
    safe(admin.from('invoices').select('id, description, status, invoice_month, client_id').eq('status', 'te_factureren').limit(50)),
    safe(admin.from('contracts').select('id, title, status, sent_at, created_at, expires_at, client_id').limit(300)),
    safe(admin.from('blogs').select('id, titel, status').eq('status', 'goedgekeurd').limit(50)),
    safe(admin.from('webdesign_change_requests').select('id, title, status, created_at').eq('status', 'new').limit(50)),
    safe(admin.from('clients').select('id, company_name, created_at').gte('created_at', since).limit(50)),
    safe(admin.from('clients').select('id, company_name').limit(2000)),
  ]) as [
    { id: string; description?: string | null; status: string; invoice_month?: string | null; client_id?: string | null }[],
    { id: string; title: string; status: string; sent_at?: string | null; created_at?: string | null; expires_at?: string | null; client_id?: string | null }[],
    { id: string; titel: string; status: string }[],
    { id: string; title: string; status: string; created_at?: string | null }[],
    { id: string; company_name: string; created_at?: string | null }[],
    { id: string; company_name: string }[],
  ]

  const names = new Map(clientMap.map((c) => [c.id, c.company_name]))
  // Elk blok apart en allemaal tegelijk: na elkaar waren dat een twintigtal
  // rondes naar de databank. Elk blok vult zijn eigen lijst; achteraf in de
  // vaste volgorde samengevoegd, dus dezelfde uitkomst als vroeger.
  const blokken: Promise<Notif[]>[] = []
  const blok = (f: (out: Notif[]) => Promise<void> | void) => { const out: Notif[] = []; blokken.push(Promise.resolve().then(() => f(out)).then(() => out, () => out)) }

  // Nieuwe formulierinzendingen: één signaal per formulier (status 'nieuw').
  // De id bevat de laatste inzending, zodat een nieuwe inzending opnieuw ongelezen is.
  blok(async (out) => {
    try {
      const nieuweInzendingen = await safe(admin.from('formulier_inzendingen')
        .select('formulier_id, created_at').eq('status', 'nieuw').order('created_at', { ascending: false }).limit(500)) as { formulier_id: string; created_at: string }[]
      if (nieuweInzendingen.length) {
        const perFormulier = new Map<string, { n: number; laatste: string }>()
        for (const r of nieuweInzendingen) {
          const x = perFormulier.get(r.formulier_id)
          if (x) x.n++; else perFormulier.set(r.formulier_id, { n: 1, laatste: r.created_at })
        }
        const titels = await safe(admin.from('formulieren').select('id, titel').in('id', [...perFormulier.keys()])) as { id: string; titel: string }[]
        const titel = new Map(titels.map((f) => [f.id, f.titel]))
        for (const [id, { n, laatste }] of perFormulier) {
          out.push({
            id: `formulier:${id}:${laatste}`, kind: 'formulier', priority: 'med',
            title: `${n} nieuwe formulierinzending${n === 1 ? '' : 'en'} — ${titel.get(id) ?? 'Formulier'}`,
            date: laatste.slice(0, 10), href: `/admin/formulieren/${id}?tab=inzendingen`,
          })
        }
      }
    } catch { /* tabel nog niet gemigreerd → geen signaal */ }
  })

  // Klant paste zelf content aan in de contentplanner (laatste 7 dagen): één signaal
  // per klant; de id bevat de laatste wijziging zodat een nieuwe wijziging opnieuw ongelezen is.
  blok(async (out) => {
    try {
      const gewijzigd = await safe(admin.from('social_content_items').select('client_id, klant_gewijzigd_op')
        .gte('klant_gewijzigd_op', since).order('klant_gewijzigd_op', { ascending: false }).limit(500)) as { client_id: string; klant_gewijzigd_op: string }[]
      const perKlant = new Map<string, { n: number; laatste: string }>()
      for (const r of gewijzigd) { const x = perKlant.get(r.client_id); if (x) x.n++; else perKlant.set(r.client_id, { n: 1, laatste: r.klant_gewijzigd_op }) }
      for (const [cid, { n, laatste }] of perKlant) {
        out.push({
          id: `content-klant:${cid}:${laatste}`, kind: 'content', priority: 'med',
          title: `${names.get(cid) ?? 'Klant'} plande of paste ${n} contentitem${n === 1 ? '' : 's'} zelf aan`,
          date: laatste.slice(0, 10), href: `/admin/services/social-media?client=${cid}`,
        })
      }
    } catch { /* kolom nog niet gemigreerd → geen signaal */ }
  })

  // Opmerkingen van klanten in de contentkalender (laatste 7 dagen): één signaal per klant,
  // opnieuw ongelezen bij een nieuwe opmerking.
  blok(async (out) => {
    try {
      const opmerkingen = await safe(admin.from('social_content_activiteit').select('client_id, op')
        .eq('rol', 'klant').eq('actie', 'opmerking').gte('op', since).order('op', { ascending: false }).limit(500)) as { client_id: string | null; op: string }[]
      const perKlant = new Map<string, { n: number; laatste: string }>()
      for (const r of opmerkingen) { if (!r.client_id) continue; const x = perKlant.get(r.client_id); if (x) x.n++; else perKlant.set(r.client_id, { n: 1, laatste: r.op }) }
      for (const [cid, { n, laatste }] of perKlant) {
        out.push({
          id: `content-opmerking:${cid}:${laatste}`, kind: 'content', priority: 'med',
          title: `${names.get(cid) ?? 'Klant'} plaatste ${n} opmerking${n === 1 ? '' : 'en'} in de contentkalender`,
          date: laatste.slice(0, 10), href: `/admin/services/social-media?client=${cid}`,
        })
      }
    } catch { /* tabel nog niet gemigreerd → geen signaal */ }
  })

  // Goedkeuringsdeadlines van de contentkalender die binnen 3 dagen vallen
  // (of vandaag). De id bevat de datum: een verschoven deadline is opnieuw ongelezen.
  // Verstreken maar nog open = wij moeten manueel "Alles goedkeuren" (bij stil akkoord doet de ochtendronde het).
  blok(async (out) => {
    try {
      const vandaag = vandaagBrussel()
      const binnen3 = new Date(Date.parse(`${vandaag}T12:00:00Z`) + 3 * 86400000).toISOString().slice(0, 10)
      const dl = await safe(admin.from('content_goedkeuring_deadlines').select('id, client_id, maanden, deadline')
        .eq('status', 'open').lte('deadline', binnen3).order('deadline').limit(50)) as { id: string; client_id: string; maanden: string[]; deadline: string }[]
      for (const d of dl) {
        const n = dagenTot(d.deadline, vandaag)
        if (n < 0) {
          out.push({
            id: `goedkeuring:${d.id}:verstreken`, kind: 'content', priority: 'high',
            title: `Goedkeuringsdeadline verstreken — ${names.get(d.client_id) ?? 'klant'} (${maandenTekst(d.maanden)}): keur goed met “Alles goedkeuren”`,
            date: d.deadline, href: `/admin/services/social-media?client=${d.client_id}`,
          })
          continue
        }
        out.push({
          id: `goedkeuring:${d.id}:${d.deadline}`, kind: 'content', priority: n <= 1 ? 'high' : 'med',
          title: `Goedkeuringsdeadline ${n === 0 ? 'vandaag' : n === 1 ? 'morgen' : `over ${n} dagen`} — ${names.get(d.client_id) ?? 'klant'} (${maandenTekst(d.maanden)})`,
          date: d.deadline, href: `/admin/services/social-media?client=${d.client_id}`,
        })
      }
    } catch { /* tabel nog niet gemigreerd → geen signaal */ }
  })

  // Een aanpassingsronde boven het aantal inbegrepen rondes: het team bevestigt eerst (nieuwe werking fase 7).
  blok(async (out) => {
    try {
      const { extraRondesOpen } = await import('@/lib/content/stil-akkoord-server')
      for (const p of await extraRondesOpen(admin)) {
        out.push({
          id: `content-ronde:${p.id}:${p.rondes}`, kind: 'content', priority: 'med',
          title: `Aanpassingsronde ${p.rondes} gevraagd — ${names.get(p.client_id) ?? 'klant'}: ${p.title}. Bevestig of we ze doen`,
          date: null, href: `/admin/services/social-media?client=${p.client_id}`,
        })
      }
    } catch { /* kolommen nog niet gemigreerd → geen signaal */ }
  })

  // ClickUp→Google-agendasync: ligt die stil, dan zien de setters niet wat er
  // in ClickUp gepland staat en kán er dubbel geboekt worden. Dat verdient de
  // hoogste prioriteit in de bel — naast de mail die de sync zelf al stuurt.
  blok(async (out) => {
    try {
      const sync = await syncGezondheid()
      if (sync.actief && sync.verouderd) {
        out.push({
          id: `clickupsync:verouderd:${sync.laatsteOkOp ?? 'nooit'}`,
          kind: 'sales', priority: 'high',
          title: sync.laatsteOkOp
            ? `ClickUp-agendasync draait niet meer (laatste keer gelukt: ${Math.round(sync.minutenSindsOk ?? 0)} min geleden — hoort elke 10 min)`
            : `ClickUp-agendasync is nog nooit gelukt (hoort elke ${SYNC_VEROUDERD_MIN / 3} min te draaien)`,
          date: sync.laatsteOkOp?.slice(0, 10) ?? null,
          href: '/admin/meetings?tab=agenda',
        })
      } else if (sync.actief && sync.laatsteFout) {
        out.push({
          id: 'clickupsync:fout',
          kind: 'sales', priority: 'high',
          title: `ClickUp-agendasync geeft een fout: ${sync.laatsteFout.slice(0, 120)}`,
          date: todayISO(), href: '/admin/meetings?tab=agenda',
        })
      }
    } catch { /* meldingen mogen nooit stuklopen op de waakhond */ }
  })

  // Aanvragen uit het klantportaal: nieuw binnengekomen, of de klant besliste over een offerte.
  blok(async (out) => {
    try {
      const nieuw = await safe(admin.from('klant_aanvragen').select('id, client_id, soort, type_label, created_at').eq('status', 'ontvangen').order('created_at', { ascending: false }).limit(30)) as { id: string; client_id: string; soort: string; type_label: string; created_at: string }[]
      for (const a of nieuw) out.push({ id: `aanvraag:${a.id}:nieuw`, kind: 'aanvraag', priority: 'high', title: `${nieuweAanvraagTitel(a.soort as AanvraagSoort)} — ${names.get(a.client_id) ?? 'Klant'}: ${a.type_label}`, date: a.created_at, href: `/admin/aanvragen?aanvraag=${a.id}` })
      const beslist = await safe(admin.from('klant_aanvragen').select('id, client_id, type_label, offerte_status, offerte_beslist_op, status').in('offerte_status', ['aanvaard', 'geweigerd']).in('status', ['aanvaard', 'in_behandeling']).gte('offerte_beslist_op', since).limit(30)) as { id: string; client_id: string; type_label: string; offerte_status: string; offerte_beslist_op: string }[]
      for (const a of beslist) out.push({ id: `aanvraag:${a.id}:offerte:${a.offerte_status}`, kind: 'aanvraag', priority: a.offerte_status === 'aanvaard' ? 'high' : 'med', title: `Offerte ${a.offerte_status === 'aanvaard' ? 'aanvaard' : 'geweigerd'} door de klant — ${names.get(a.client_id) ?? 'Klant'}: ${a.type_label}`, date: a.offerte_beslist_op, href: `/admin/aanvragen?aanvraag=${a.id}` })
    } catch { /* meldingen mogen nooit stuklopen */ }
  })

  // Opleveringen: de klant vroeg een revisie, keurde goed of stuurde een opmerking.
  blok(async (out) => {
    try {
      const fb = await safe(admin.from('oplevering_feedback').select('id, oplevering_id, soort, ronde, created_at').gte('created_at', since).order('created_at', { ascending: false }).limit(30)) as { id: string; oplevering_id: string; soort: string; ronde: number | null; created_at: string }[]
      if (fb.length) {
        const ops = await safe(admin.from('opleveringen').select('id, titel, client_id').in('id', [...new Set(fb.map((f) => f.oplevering_id))])) as { id: string; titel: string; client_id: string }[]
        const op = new Map(ops.map((o) => [o.id, o]))
        for (const f of fb) {
          const o = op.get(f.oplevering_id); if (!o) continue
          const wat = f.soort === 'goedkeuring' ? 'Goedgekeurd' : f.soort === 'revisie' ? `Revisieronde ${f.ronde} gevraagd` : 'Opmerking'
          out.push({ id: `oplevering:${f.id}`, kind: 'oplevering', priority: f.soort === 'opmerking' ? 'med' : 'high', title: `${wat} — ${names.get(o.client_id) ?? 'Klant'}: ${o.titel}`, date: f.created_at, href: `/admin/opleveringen?oplevering=${o.id}` })
        }
      }
    } catch { /* meldingen mogen nooit stuklopen */ }
  })

  // Shoot planner: een ontvanger bevestigde de shoot via zijn persoonlijke link (/shoot/<token>).
  blok(async (out) => {
    try {
      const bev = await safe(admin.from('shoot_links').select('id, shoot_id, email, naam, bevestigd_op').gte('bevestigd_op', since).order('bevestigd_op', { ascending: false }).limit(30)) as { id: string; shoot_id: string; email: string | null; naam: string | null; bevestigd_op: string }[]
      if (bev.length) {
        const sh = await safe(admin.from('shoot_briefings').select('id, titel, client_id, shoot_date').in('id', [...new Set(bev.map((b) => b.shoot_id))])) as { id: string; titel: string | null; client_id: string; shoot_date: string | null }[]
        const per = new Map(sh.map((x) => [x.id, x]))
        for (const b of bev) {
          const x = per.get(b.shoot_id); if (!x) continue
          const klant = names.get(x.client_id) ?? 'Klant'
          const wanneer = x.shoot_date ? ` (${new Date(`${x.shoot_date}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' })})` : ''
          out.push({ id: `shoot-bevestigd:${b.id}`, kind: 'shoot', priority: 'med', title: `Shoot bevestigd door ${b.naam || b.email || 'de ontvanger'}: ${klant}${x.titel ? `, ${x.titel}` : ''}${wanneer}`, date: b.bevestigd_op, href: `/admin/shoots/${x.id}` })
        }
      }
    } catch { /* meldingen mogen nooit stuklopen */ }
  })

  // Shoot planner (8 dec 2026): een geplande shoot die nog komt, waarvan het shootplan
  // nog niet naar iedereen bij "Wie is erbij" ging. Versturen blijft een klik.
  blok(async (out) => {
    try {
      const vandaag = vandaagBrussel()
      const [{ shootsNietVerstuurd }, { namenLijst, verstuurDringend }] = await Promise.all([import('@/lib/shoots/server'), import('@/lib/shoots/verstuurd')])
      for (const r of (await shootsNietVerstuurd(admin, vandaag)).slice(0, 15)) {
        const naam = [names.get(r.client_id) ?? r.klant, r.titel].filter(Boolean).join(', ') || 'Shoot'
        const wanneer = new Date(`${r.datum}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short' })
        out.push({ id: `shootplan:${r.id}:${r.open.length}`, kind: 'shoot', priority: verstuurDringend(r.datum, vandaag) ? 'high' : 'med', title: `Shootplan nog niet verstuurd${r.soort === 'deels' ? ` naar ${namenLijst(r.open)}` : ''}: ${naam} (${wanneer})`, date: r.aangemaakt, href: `/admin/shoots/${r.id}?versturen=1` })
      }
    } catch { /* meldingen mogen nooit stuklopen */ }
  })

  // Meeting Inplanner (8 dec 2026): een komende meeting waarvan de klant nog geen mail
  // kreeg (de uitnodiging vertrok niet of er staat niemand van de klant bij de genodigden).
  blok(async (out) => {
    try {
      const { klantMailStand } = await import('@/lib/meetings/model')
      const rijen = await safe(admin.from('klant_meetings').select('id, titel, klant_naam, client_id, starts_at, created_at, status, google_status, meet_url, clickup_status, herinnering_aan, uitnodiging_status, bevestiging_status, klant_ontvangers')
        .eq('status', 'ingepland').gte('starts_at', new Date().toISOString()).order('starts_at').limit(60)) as ({ id: string; titel: string; klant_naam: string | null; client_id: string | null; starts_at: string; created_at: string; klant_ontvangers: unknown[] | null } & import('@/lib/meetings/model').MeetingStatusVelden)[]
      if (!rijen.length) return
      const mails = await lijstOfFout<{ related_id: string }>(admin.from('email_messages').select('related_id').eq('kind', 'meeting_mail').eq('status', 'sent').in('related_id', rijen.map((r) => r.id)))
      const gemaild = new Set(mails.map((x) => x.related_id))
      for (const m of rijen) {
        const stand = klantMailStand(m, gemaild.has(m.id) ? 1 : 0)
        if (stand.soort !== 'open') continue
        const wanneer = new Date(m.starts_at).toLocaleDateString('nl-BE', { timeZone: 'Europe/Brussels', day: 'numeric', month: 'short' })
        out.push({ id: `meeting-geen-mail:${m.id}`, kind: 'meeting', priority: 'high', title: `Klant kreeg nog geen mail over de meeting: ${[m.klant_naam ?? (m.client_id ? names.get(m.client_id) : null), m.titel].filter(Boolean).join(', ')} (${wanneer})`, date: m.created_at, href: `/admin/meetings?meeting=${m.id}` })
      }
    } catch { /* meldingen mogen nooit stuklopen */ }
  })

  // Offertes: de klant accepteerde (via de knop op /offerte/<token>).
  blok(async (out) => {
    try {
      const ok = await safe(admin.from('offertes').select('id, client_id, klant_naam, titel, geaccepteerd_op').eq('status', 'geaccepteerd').gte('geaccepteerd_op', since).order('geaccepteerd_op', { ascending: false }).limit(30)) as { id: string; client_id: string | null; klant_naam: string | null; titel: string; geaccepteerd_op: string }[]
      for (const o of ok) out.push({ id: `offerte:${o.id}:geaccepteerd`, kind: 'offerte', priority: 'high', title: `Offerte geaccepteerd — ${(o.client_id ? names.get(o.client_id) : null) ?? o.klant_naam ?? 'Klant'}: ${o.titel}. Maak het contract op.`, date: o.geaccepteerd_op, href: `/admin/offertes?offerte=${o.id}` })
    } catch { /* meldingen mogen nooit stuklopen */ }
  })

  // Workshops & events: nieuwe inschrijvingen, afgelopen events met nog te
  // factureren inschrijvingen, en een Google-agenda die niet lukte.
  blok(async (out) => {
    try {
      const nieuw = await safe(admin.from('klant_event_inschrijvingen').select('id, event_id, client_id, naam, created_at, klant_events ( titel )').eq('status', 'ingeschreven').gte('created_at', since).order('created_at', { ascending: false }).limit(30)) as { id: string; event_id: string; client_id: string; naam: string; created_at: string; klant_events?: { titel?: string } | null }[]
      for (const i of nieuw) out.push({ id: `event-inschrijving:${i.id}`, kind: 'event', priority: 'med', title: `Nieuwe inschrijving — ${names.get(i.client_id) ?? 'Klant'}: ${i.naam} voor "${i.klant_events?.titel ?? 'event'}"`, date: i.created_at, href: `/admin/events?event=${i.event_id}` })
      const teFact = await safe(admin.from('klant_event_inschrijvingen').select('event_id, prijs_cents, klant_events ( titel, einde_op )').eq('factuur_status', 'te_factureren').limit(2000)) as { event_id: string; prijs_cents: number; klant_events?: { titel?: string; einde_op?: string } | null }[]
      const perEvent = new Map<string, { titel: string; einde: string; aantal: number; cents: number }>()
      for (const r of teFact) {
        if (!r.klant_events?.einde_op || Date.parse(r.klant_events.einde_op) > Date.now()) continue
        const t = perEvent.get(r.event_id) ?? { titel: r.klant_events.titel ?? 'Event', einde: r.klant_events.einde_op, aantal: 0, cents: 0 }
        perEvent.set(r.event_id, { ...t, aantal: t.aantal + 1, cents: t.cents + (r.prijs_cents ?? 0) })
      }
      for (const [id, t] of perEvent) out.push({ id: `event-factureren:${id}:${t.aantal}`, kind: 'event', priority: 'high', title: `Te factureren: "${t.titel}" — ${t.aantal} ${t.aantal === 1 ? 'inschrijving' : 'inschrijvingen'}, ${(t.cents / 100).toLocaleString('nl-BE', { style: 'currency', currency: 'EUR' })} excl. btw`, date: t.einde, href: `/admin/events?event=${id}` })
      const fout = await safe(admin.from('klant_events').select('id, titel, google_fout, updated_at').eq('status', 'gepubliceerd').eq('google_status', 'fout').gt('einde_op', new Date().toISOString()).limit(20)) as { id: string; titel: string; google_fout: string | null; updated_at: string }[]
      for (const e of fout) out.push({ id: `event-google:${e.id}:${e.updated_at}`, kind: 'event', priority: 'high', title: `Google-agenda lukte niet voor "${e.titel}": ${(e.google_fout ?? '').slice(0, 100)}`, date: e.updated_at, href: `/admin/events?event=${e.id}` })
    } catch { /* meldingen mogen nooit stuklopen */ }
  })

  // Klantmeetings: een stap die misliep, of een herinnering die niet vertrok
  // (mislukt, of de scheduler loopt achter). Enkel voor meetings die nog komen.
  blok(async (out) => {
    try {
      const nuIso = new Date().toISOString()
      const meetings = await safe(admin.from('klant_meetings')
        .select('*')
        .eq('status', 'ingepland').gte('starts_at', nuIso).limit(200)) as { id: string; titel: string; klant_naam: string; starts_at: string; google_status: string; meet_url: string | null; clickup_status: string; bron?: string; bevestiging_status?: string | null; created_at?: string }[]
      if (meetings.length) {
        const herinneringen = await safe(admin.from('klant_meeting_herinneringen')
          .select('meeting_id, status, gepland_voor').in('meeting_id', meetings.map((m) => m.id)).in('status', ['mislukt', 'gepland'])) as { meeting_id: string; status: string; gepland_voor: string }[]
        const achterstand = new Date(Date.now() - 20 * 60000).toISOString()
        for (const m of meetings) {
          const href = `/admin/meetings?meeting=${m.id}`
          const naam = `${m.klant_naam} · ${m.titel}`
          const stappen = [
            m.google_status === 'fout' ? 'agenda' : null,
            m.google_status === 'ok' && !m.meet_url ? 'Meet-link' : null,
            m.clickup_status === 'fout' ? 'ClickUp' : null,
          ].filter(Boolean)
          if (stappen.length) out.push({ id: `meeting:${m.id}:${stappen.join('-')}`, kind: 'meeting', priority: 'high', title: `Klantmeeting niet volledig ingepland (${stappen.join(', ')}) — ${naam}`, date: m.starts_at.slice(0, 10), href })
          if (m.bron === 'klantboeking') {
            if (m.bevestiging_status === 'mislukt') out.push({ id: `klantboeking:${m.id}:bevestiging`, kind: 'meeting', priority: 'high', title: `Bevestigingsmail van een klantboeking mislukt — ${naam}`, date: m.starts_at.slice(0, 10), href })
            else if (m.created_at && Date.now() - new Date(m.created_at).getTime() < 7 * 86400000) out.push({ id: `klantboeking:${m.id}`, kind: 'meeting', priority: 'med', title: `Nieuwe klantboeking — ${naam}`, date: m.created_at.slice(0, 10), href })
          }
          const h = herinneringen.find((x) => x.meeting_id === m.id)
          if (h?.status === 'mislukt') out.push({ id: `meeting-herinnering:${m.id}:mislukt`, kind: 'meeting', priority: 'high', title: `Herinneringsmail mislukt — ${naam}`, date: m.starts_at.slice(0, 10), href })
          else if (h?.status === 'gepland' && h.gepland_voor < achterstand) out.push({ id: `meeting-herinnering:${m.id}:achter`, kind: 'meeting', priority: 'high', title: `Herinneringsmail had al moeten vertrekken (scheduler loopt achter) — ${naam}`, date: m.starts_at.slice(0, 10), href })
        }
      }
    } catch { /* meldingen mogen nooit stuklopen */ }
  })

  blok((out) => {
    for (const i of invoices) {
      const due = (i.invoice_month ?? '') <= thisMonth()
      out.push({
        id: `invoice:${i.id}`, kind: 'invoice', priority: due ? 'high' : 'med',
        title: `Factuur te versturen — ${i.client_id ? names.get(i.client_id) ?? '' : ''} ${i.description ?? ''}`.trim(),
        date: i.invoice_month ?? null, href: '/admin/invoices',
      })
    }
    for (const c of contracts) {
      const fu = followUp(c)
      if (!fu.needs) continue
      out.push({
        id: `contract:${c.id}`, kind: 'contract', priority: fu.level === 'urgent' ? 'high' : 'med',
        title: `Contract opvolgen — ${c.title} (${fu.reason})`, date: c.sent_at ?? c.created_at ?? null,
        href: `/admin/contracts/${c.id}`,
      })
    }
    // Blog-signalen enkel als de module aan staat (lib/features.ts).
    if (FEATURES.blogs) {
      for (const b of blogs) {
        out.push({ id: `blog:${b.id}`, kind: 'blog', priority: 'low', title: `Blog klaar voor publicatie — ${b.titel}`, date: null, href: '/admin/blog-calendar' })
      }
    }
    for (const w of webRequests) {
      out.push({ id: `website:${w.id}`, kind: 'website', priority: 'med', title: `Nieuwe websitefeedback — ${w.title}`, date: w.created_at ?? null, href: '/admin/services/website' })
    }
    for (const c of clients) {
      out.push({ id: `client:${c.id}`, kind: 'client', priority: 'low', title: `Nieuwe klant toegevoegd — ${c.company_name}`, date: c.created_at ?? null, href: `/admin/clients/${c.id}` })
    }
  })

  // Personeel: uren en beschikbaarheden die op een beslissing wachten, vergeten
  // uit te klokken, en documenten die vervallen. Eén signaal per soort.
  blok(async (out) => {
    try {
      const [uren, beschikbaar, actief, docs] = await Promise.all([
        safe(admin.from('personeel_sessies').select('id, created_at').in('status', ['ingediend']).limit(500)),
        safe(admin.from('personeel_beschikbaarheid').select('id, created_at').eq('status', 'ingediend').limit(500)),
        safe(admin.from('personeel_sessies').select('id, personeel_id, start_at').eq('status', 'actief').limit(100)),
        safe(admin.from('personeel_documenten').select('id, naam, vervalt_op, personeel_id').not('vervalt_op', 'is', null).lte('vervalt_op', new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)).limit(100)),
      ]) as [{ id: string; created_at: string }[], { id: string; created_at: string }[], { id: string; personeel_id: string; start_at: string }[], { id: string; naam: string; vervalt_op: string; personeel_id: string }[]]
      if (uren.length) out.push({ id: `personeel:uren:${uren.length}:${uren[0].created_at}`, kind: 'personeel', priority: 'med', title: `${uren.length} urenregistratie${uren.length === 1 ? '' : 's'} klaar voor controle`, date: uren[0].created_at, href: '/admin/personeel?tab=uren' })
      if (beschikbaar.length) out.push({ id: `personeel:beschikbaar:${beschikbaar.length}:${beschikbaar[0].created_at}`, kind: 'personeel', priority: 'med', title: `${beschikbaar.length} beschikbaarhe${beschikbaar.length === 1 ? 'id' : 'den'} te behandelen`, date: beschikbaar[0].created_at, href: '/admin/personeel?tab=planning' })
      const vergeten = actief.filter((x) => Date.now() - new Date(x.start_at).getTime() > 10 * 3600000)
      for (const v of vergeten) out.push({ id: `personeel:vergeten:${v.id}`, kind: 'personeel', priority: 'high', title: 'Een medewerker is vergeten uit te klokken', date: v.start_at, href: `/admin/personeel/${v.personeel_id}?tab=uren` })
      for (const d of docs) out.push({ id: `personeel:doc:${d.id}:${d.vervalt_op}`, kind: 'personeel', priority: d.vervalt_op < todayISO() ? 'high' : 'low', title: `Personeelsdocument ${d.vervalt_op < todayISO() ? 'vervallen' : 'vervalt binnenkort'} — ${d.naam}`, date: d.vervalt_op, href: `/admin/personeel/${d.personeel_id}?tab=documenten` })
      // Studenten: 650 uur per kalenderjaar, melding vanaf 80% (fase 4).
      const { studentenStand } = await import('@/lib/team/rollen-server')
      for (const st of await studentenStand(admin)) {
        if (st.stand.niveau === 'ok') continue
        const jaar = todayISO().slice(0, 4)
        out.push({
          id: `personeel:student:${st.id}:${jaar}:${st.stand.niveau}`, kind: 'personeel', priority: st.stand.niveau === 'over' ? 'high' : 'med',
          title: st.stand.niveau === 'over' ? `${st.naam} zit aan ${st.stand.uren} van de ${st.stand.grens} studentenuren dit jaar` : `${st.naam} zit aan ${st.stand.pct}% van de ${st.stand.grens} studentenuren (${st.stand.uren} uur, nog ${st.stand.over} uur)`,
          date: todayISO(), href: `/admin/personeel/${st.id}`,
        })
      }
    } catch { /* tabellen bestaan pas na de migratie */ }
  })

  // NextGenSolutions-levering (fase 5): geen plan 5 dagen na de audit, Care-controle te laat.
  blok(async (out) => {
    try {
      const { leveringMeldingen } = await import('@/lib/ngs/levering-server')
      for (const m of await leveringMeldingen(admin)) out.push({ id: m.id, kind: 'ngs', priority: m.hoog ? 'high' : 'med', title: m.titel, date: m.datum, href: m.href })
    } catch { /* tabellen bestaan pas na de migratie */ }
  })

  // Werkopdrachten (29 nov 2026): opgeleverd en na te kijken, geweigerd, over de deadline.
  blok(async (out) => {
    try {
      const { opTeVolgen } = await import('@/lib/werkopdrachten/server')
      for (const w of await opTeVolgen(admin)) out.push({ id: `werkopdracht:${w.id}:${w.reden.slice(0, 12)}`, kind: 'werkopdracht', priority: w.dringend ? 'high' : 'med', title: `${w.titel}: ${w.reden}`, date: w.sinds, href: `/admin/werkopdrachten/${w.id}${w.reden.includes('feedback') ? '#tussentijds' : ''}` })
    } catch { /* tabellen bestaan pas na de migratie */ }
  })

  // Metricool (versie 3, fase 7): goedgekeurde posts die niet ingepland raakten, per klant.
  blok(async (out) => {
    try {
      const { metricoolProblemen } = await import('@/lib/content/metricool-plannen-server')
      for (const p of await metricoolProblemen(admin)) {
        out.push({
          id: `metricool:plannen:${p.client_id}:${p.eerste}:${p.aantal}`, kind: 'content', priority: 'high',
          title: `Metricool: ${p.aantal} goedgekeurde post${p.aantal === 1 ? '' : 's'} van ${p.klant} niet ingepland. ${p.reden}`.slice(0, 220),
          date: p.eerste, href: `/admin/services/social-media?client=${p.client_id}`,
        })
      }
    } catch { /* kolommen bestaan pas na de migratie */ }
  })

  // Bouwcapaciteit (versie 3, fase 9): meer workflows in bouw, of meer dan een volle ronde in de wachtrij, dan de bouwer tegelijk aankan. Nazorg telt niet.
  blok(async (out) => {
    try {
      const { bouwNu } = await import('@/lib/werk/capaciteit-v3-server')
      for (const c of (await bouwNu(admin)).filter((x) => x.rood)) {
        out.push({
          id: `bouwcapaciteit:${c.naam}:${c.inBouw}:${c.wachtrij}`, kind: 'ngs', priority: 'high',
          title: `Bouw vol: ${c.naam} heeft ${c.inBouw} in bouw en ${c.wachtrij} in de wachtrij, en bouwt er ${c.tegelijk} tegelijk`,
          date: null, href: '/admin/nextgensolutions/levering',
        })
      }
    } catch { /* geen workflows of instellingen → geen signaal */ }
  })

  // Websiteonderhoud: binnen 30 dagen af, verlopen of zonder startdatum. De id
  // bevat de einddatum, zodat een verlengd pakket later opnieuw meldt.
  blok(async (out) => {
    try {
      const { data } = await admin.from('clients')
        .select('id, company_name, maintenance_included, maintenance_start_date, maintenance_months').eq('maintenance_included', true).limit(1000)
      for (const { klant, status } of onderhoudOpvolgen((data ?? []) as MaintenanceClient[])) {
        out.push({
          id: `onderhoud:${klant.id}:${status.endDate ?? 'geen-start'}:${status.expired ? 'verlopen' : 'af'}`, kind: 'website',
          priority: status.expired || (status.daysLeft !== null && status.daysLeft <= 7) ? 'high' : 'med',
          title: status.endDate
            ? `Websiteonderhoud ${status.expired ? 'verlopen' : 'loopt af'} — ${klant.company_name} (${resterendTekst(status)})`
            : `Websiteonderhoud zonder startdatum — ${klant.company_name}`,
          date: status.endDate, href: `/admin/clients/${klant.id}#website`,
        })
      }
    } catch { /* stil */ }
  })

  // Website-onderhoud met uren (werking versie 3, fase 6b): vanaf de drempel uit Instellingen → Werking (beginwaarde 80%).
  blok(async (out) => {
    try {
      const { standenVanKlanten } = await import('@/lib/website-onderhoud-server')
      const { urenTekst } = await import('@/lib/website-onderhoud')
      const maand = thisMonth()
      for (const { klant, stand } of await standenVanKlanten(admin as never)) {
        if (!stand.melding) continue
        out.push({
          id: `onderhoud-uren:${klant.id}:${maand}:${stand.pct >= 100 ? 'op' : 'drempel'}`, kind: 'website', priority: stand.pct >= 100 ? 'high' : 'med',
          title: `Website-onderhoud ${klant.company_name ?? ''}: ${urenTekst(stand.gebruikt)} van ${urenTekst(stand.beschikbaar)} gebruikt deze maand (${stand.pct}%)`.replace(/\s+:/, ':'),
          date: todayISO(), href: `/admin/clients/${klant.id}#website`,
        })
      }
    } catch { /* kolommen nog niet gemigreerd → geen signaal */ }
  })

  // Nieuwe projecten uit de mail: wat de AI voorstelt en nog op een ja of nee wacht (Command Center).
  blok(async (out) => {
    try {
      const { data } = await admin.from('mail_projecten').select('id, ontvangen_op').eq('status', 'voorstel').order('ontvangen_op', { ascending: false }).limit(50)
      const open = (data ?? []) as { id: string; ontvangen_op: string }[]
      if (open.length) out.push({ id: `mail-project:${open[0].id}:${open.length}`, kind: 'project', priority: 'high', title: open.length === 1 ? 'Mogelijk nieuw project uit de mail: kies ja of nee' : `${open.length} mogelijke nieuwe projecten uit de mail: kies ja of nee`, date: open[0].ontvangen_op.slice(0, 10), href: '/admin' })
    } catch { /* tabel nog niet gemigreerd → geen signaal */ }
  })

  // Leads uit Meta (Google-blad, 8 dec 2026): nieuwe leads die nog in Afspraak staan,
  // en een blad dat niet (meer) gelezen wordt (enkel zaakvoerders, kind 'leadbron').
  blok(async (out) => {
    try {
      const { leadMeldingen } = await import('@/lib/leads/meta-leads-server')
      const { nieuw, probleem } = await leadMeldingen(admin)
      if (nieuw.length === 1) out.push({ id: `meta-lead:${nieuw[0].opdracht_id}`, kind: 'project', priority: 'high', title: `Nieuwe lead uit Meta: ${nieuw[0].naam ?? 'bekijk de kaart'}`, date: nieuw[0].op.slice(0, 10), href: `/admin/opdrachten?opdracht=${nieuw[0].opdracht_id}` })
      else if (nieuw.length > 1) out.push({ id: `meta-leads:${nieuw[0].opdracht_id}:${nieuw.length}`, kind: 'project', priority: 'high', title: `${nieuw.length} nieuwe leads uit Meta in Afspraak`, date: nieuw[0].op.slice(0, 10), href: '/admin/opdrachten' })
      for (const p of probleem) out.push({ id: `leadbron:${p.naam}:${p.tekst.slice(0, 40)}`, kind: 'leadbron', priority: 'high', title: `Leads uit Meta komen niet binnen (${p.naam}): ${p.tekst}`, date: dagBrussel(new Date()), href: '/admin/opdrachten?leads=1' })
    } catch { /* tabel nog niet gemigreerd → geen signaal */ }
  })

  // Opslag in Supabase: een signaal vanaf 70% van de 100 GB (zie lib/opslag.ts).
  blok(async (out) => {
    try {
      // Telt alle bestanden in de opslag: zwaar en verandert traag. Een uur onthouden.
      let data = opslagCache && opslagCache.tot > Date.now() ? opslagCache.data : null
      if (!data) {
        const r = await admin.rpc('opslag_verbruik')
        if (r.error) throw r.error
        data = r.data
        opslagCache = { tot: Date.now() + 60 * 60_000, data }
      }
      const o = samenvatting(data as RuwVerbruik)
      if (o.niveau !== 'ok') {
        const pct = Math.floor(o.procent / 5) * 5
        out.push({ id: `opslag:${pct}`, kind: 'opslag', priority: o.niveau === 'kritiek' ? 'high' : 'med', title: `Opslag in Supabase op ${Math.round(o.procent)}% (${grootte(o.totaalBytes)} van ${OPSLAG_LIMIET_GB} GB)`, date: todayISO(), href: '/admin/instellingen?tab=opslag' })
      }
    } catch { /* functie nog niet gemigreerd → geen signaal */ }
  })

  const out = (await Promise.all(blokken)).flat()
  const rank: Record<NotifPriority, number> = { high: 0, med: 1, low: 2 }
  return out.sort((a, b) => rank[a.priority] - rank[b.priority] || (b.date ?? '').localeCompare(a.date ?? ''))
}

// ── Opvolging bovenaan het Command Center ────────────────────────────────────
// Wat er concreet op te volgen valt, per soort, met namen: aanvragen,
// contracten, komende meetings, leads en feedback op de contentkalender.
// Zelfde bron en regels als de rest van de app (followUp, de focuswachtrij van
// de pipeline). `modules` = rechten van de medewerker (null = admin, alles).

export type OpvolgItem = {
  id: string; titel: string; sub: string | null; href: string; dringend?: boolean
  /** Wanneer het moet gebeuren ("Vandaag te doen", "3 dagen te laat", "Nog 1 dag beschikbaar"). */
  label?: OpvolgLabel | null
  /** De open taak bij deze regel (ClickUp en de app); dan telt haar datum. */
  taak?: OpvolgTaak | null
  /** Om een taak bij deze regel te maken. */
  nieuweTaak?: TaakVoorstel | null
  /** Een knop bij de regel (POST naar `url` met `body`), bv. Doorgeven aan Solutions. */
  actie?: { label: string; url: string; body: Record<string, unknown>; klaar: string } | null
}
export type OpvolgGroep = { key: 'aanvragen' | 'contracten' | 'tegentekenen' | 'facturen' | 'mails' | 'meetings' | 'projecten' | 'content' | 'onderhoud' | 'opleveringen' | 'offertes' | 'verlengen' | 'levering' | 'shoots' | 'shootplan' | 'sparren' | 'medewerkers' | 'klantcall' | 'werkopdrachten' | 'afspraakaanvragen' | 'fiscaal'; titel: string; totaal: number; items: OpvolgItem[]; alles: string; leeg: string }

const OPVOLG_MAX = 5
const dagKort = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })

export async function buildOpvolging(modules: string[] | null, weergave: BedrijfFilter = 'alles', opties: { ikNaam?: string | null; vast?: boolean } = {}): Promise<OpvolgGroep[]> {
  let admin: ReturnType<typeof createAdminSupabaseClient>
  try { admin = createAdminSupabaseClient() } catch { return [] }
  const mag = (m: string) => modules === null || modules.includes(m)
  // Weergave Alles / Media / Solutions (zijbalk): enkel wat bij dat bedrijf hoort. Algemeen en
  // nog niet geclassificeerd staan altijd in beide (pastBijFilter), zodat er nooit iets stil verdwijnt.
  // Wie aan één bedrijf vastzit (`vast`, 2 dec 2026): enkel wat zeker van dat bedrijf is.
  const strikt = !!opties.vast && weergave !== 'alles'
  const past = (bedrijf: string | null | undefined) => (strikt ? bedrijf === weergave : pastBijFilter(weergave, bedrijf))
  const opBedrijf = <Q extends { or: (f: string) => Q }>(q: Q): Q => (weergave === 'alles' ? q : strikt ? q.or(`bedrijf.eq.${weergave}`) : q.or(`bedrijf.is.null,bedrijf.in.(algemeen,${weergave})`))
  const klantNamen = async (ids: string[]): Promise<Map<string, string>> => {
    const uniek = [...new Set(ids.filter(Boolean))]
    if (!uniek.length) return new Map()
    const { data } = await admin.from('clients').select('id, company_name').in('id', uniek)
    return new Map(((data ?? []) as { id: string; company_name: string }[]).map((c) => [c.id, c.company_name]))
  }

  const vandaag = vandaagBrussel()
  const nuDag = new Date()
  const teamTaak = (key: OpvolgGroep['key'], id: string, voorstellen: string[], klant: string | null | undefined, clientId: string | null | undefined): TaakVoorstel =>
    ({ basis: '/api/admin/taken', ref: `${key}:${id}`, voorstellen, klant: klant ?? null, client_id: clientId ?? null })
  const projectTaak = (id: string, voorstellen: string[], klant: string | null | undefined): TaakVoorstel =>
    ({ basis: `/api/admin/opdrachten/${id}/taken`, ref: null, voorstellen, klant: klant ?? null, client_id: null })

  const groepen = await Promise.all([
    mag('aanvragen') ? opvolgAanvragen() : null,
    mag('contracts') ? opvolgContracten() : null,
    mag('contracts') ? opvolgTegentekenen() : null,
    mag('contracts') ? opvolgFacturenPlannen() : null,
    mag('contracts') ? opvolgVerlengen() : null,
    mag('clients') ? opvolgKlantcall() : null,
    mag('werkopdrachten') ? opvolgWerkopdrachten() : null,
    mag('opdrachten') ? opvolgMails() : null,
    mag('meetings') ? opvolgMeetings() : null,
    mag('opdrachten') ? opvolgProjecten() : null,
    mag('content') ? opvolgContent() : null,
    mag('content') ? opvolgOnderhoud() : null,
    mag('opleveringen') ? opvolgOpleveringen() : null,
    mag('offertes') ? opvolgOffertes() : null,
    mag('ngs_levering') || mag('nextgensolutions') ? opvolgLevering() : null,
    mag('content') || mag('shoots') ? opvolgKwartaalShoots() : null,
    mag('shoots') ? opvolgShootplan() : null,
    mag('meetings') ? opvolgSparren() : null,
    mag('sales') ? opvolgAfspraakAanvragen() : null,
    // Boekhouding & Fiscaal: enkel zaakvoerders (de module staat nooit open voor medewerkers).
    modules === null ? opvolgFiscaal() : null,
  ])
  const lijst = groepen.filter((g): g is OpvolgGroep => !!g)
  await koppelTaken(lijst).catch(() => null)
  for (const g of lijst) g.items.sort((a, b) => vergelijkLabels(a.label, b.label))
  return lijst

  /**
   * De open taak bij elke regel: een teamtaak die vanuit deze regel gemaakt werd
   * (opvolg_ref), een taak bij het project (mails, projecten), de tegenteken-taak
   * van een contract of de taak "contract opmaken" van een geaccepteerde offerte.
   * Is er een, dan telt haar datum: dat is het moment dat we zelf kozen.
   */
  async function koppelTaken(lijst: OpvolgGroep[]) {
    const items = lijst.flatMap((g) => g.items.map((i) => ({ g, i })))
    const sleutelVan = (i: OpvolgItem) => i.nieuweTaak?.ref ?? (i.nieuweTaak ? `project:${i.id}` : null)
    const refs = items.map(({ i }) => i.nieuweTaak?.ref).filter((x): x is string => !!x)
    const projecten = [...new Set(items.filter(({ i }) => i.nieuweTaak && !i.nieuweTaak.ref).map(({ i }) => i.id))]
    const extra = new Map<string, string>()
    for (const { g, i } of items) {
      if (g.key === 'tegentekenen') extra.set(tegentekenSleutel(i.id), `tegentekenen:${i.id}`)
      if (g.key === 'offertes') extra.set(i.id, `offertes:${i.id}`)
    }
    if (!refs.length && !projecten.length && !extra.size) return
    type T = { omschrijving: string; deadline: string | null; clickup_assignee_naam: string | null; clickup_url: string | null; afgerond_op: string | null; clickup_status_type: string | null; aanvraag_sleutel: string | null; opvolg_ref?: string | null; opdracht_id?: string | null }
    const kol = 'omschrijving, deadline, clickup_assignee_naam, clickup_url, afgerond_op, clickup_status_type, aanvraag_sleutel'
    const [team, opdr, sleutel] = await Promise.all([
      refs.length ? admin.from('team_taken').select(`${kol}, opvolg_ref`).in('opvolg_ref', refs).is('afgerond_op', null).limit(500) : null,
      projecten.length ? admin.from('opdracht_taken').select(`${kol}, opdracht_id`).in('opdracht_id', projecten).is('afgerond_op', null).limit(500) : null,
      extra.size ? admin.from('opdracht_taken').select(kol).in('aanvraag_sleutel', [...extra.keys()]).is('afgerond_op', null).limit(300) : null,
    ])
    const per = new Map<string, T[]>()
    const zet = (k: string | null | undefined, t: T) => { if (!k || taakIsAf(t)) return; const l = per.get(k); if (l) l.push(t); else per.set(k, [t]) }
    for (const t of (team?.error ? [] : (team?.data ?? [])) as T[]) zet(t.opvolg_ref, t)
    for (const t of (opdr?.error ? [] : (opdr?.data ?? [])) as T[]) zet(t.opdracht_id ? `project:${t.opdracht_id}` : null, t)
    for (const t of (sleutel?.error ? [] : (sleutel?.data ?? [])) as T[]) zet(t.aanvraag_sleutel ? extra.get(t.aanvraag_sleutel) : null, t)
    for (const { i } of items) {
      const k = sleutelVan(i)
      const lijstT = k ? per.get(k) : null
      if (!lijstT?.length) continue
      const t = [...lijstT].sort((a, b) => String(a.deadline ?? '9999').localeCompare(String(b.deadline ?? '9999')))[0]
      i.taak = { omschrijving: t.omschrijving, deadline: t.deadline ? String(t.deadline).slice(0, 10) : null, wie: t.clickup_assignee_naam, url: t.clickup_url }
      i.label = taakLabel(i.taak, vandaag)
    }
  }

  async function opvolgAanvragen(): Promise<OpvolgGroep | null> {
    try {
      const { data, count } = await opBedrijf(admin.from('klant_aanvragen')
        .select('id, client_id, soort, type_label, status, periode_van, created_at', { count: 'exact' })
        .in('status', ['ontvangen', 'in_behandeling', 'offerte', 'aanvaard'])).order('created_at', { ascending: false }).limit(50)
      const rijen = (data ?? []) as { id: string; client_id: string; soort: string; type_label: string; status: keyof typeof AANVRAAG_STATUS; periode_van: string | null; created_at: string }[]
      // Nieuw binnengekomen eerst, dan wie de offerte aanvaardde (in te plannen).
      const rang: Record<string, number> = { ontvangen: 0, aanvaard: 1, in_behandeling: 2, offerte: 3 }
      rijen.sort((a, b) => (rang[a.status] ?? 9) - (rang[b.status] ?? 9) || b.created_at.localeCompare(a.created_at))
      const namen = await klantNamen(rijen.map((r) => r.client_id))
      return {
        key: 'aanvragen', titel: 'Aanvragen', totaal: count ?? rijen.length, alles: '/admin/aanvragen', leeg: 'Geen open aanvragen.',
        items: rijen.slice(0, OPVOLG_MAX).map((r) => ({
          id: r.id, titel: `${namen.get(r.client_id) ?? 'Klant'} – ${r.type_label}`,
          sub: [AANVRAAG_STATUS[r.status]?.team ?? r.status, r.soort === 'consultancy' ? 'consultancy' : r.soort === 'founders' ? 'Founders of Flanders' : null, r.periode_van && (r.status === 'offerte' || r.status === 'ontvangen') ? `gewenst ${dagKort(r.periode_van)}` : null].filter(Boolean).join(' · '),
          href: `/admin/aanvragen?aanvraag=${r.id}`, dringend: r.status === 'ontvangen',
          label: r.status === 'ontvangen' ? teDoen(plusWerkdagen(brusselDag(r.created_at), 1), vandaag) : r.status === 'offerte' ? infoLabel('Wacht op de klant') : r.periode_van ? gewenst(r.periode_van, vandaag) : null,
          nieuweTaak: teamTaak('aanvragen', r.id, ['Aanvraag behandelen', 'Klant bellen', 'Offerte opmaken'], namen.get(r.client_id), r.client_id),
        })),
      }
    } catch { return null }
  }

  async function opvolgContracten(): Promise<OpvolgGroep | null> {
    try {
      const { data } = await opBedrijf(admin.from('contracts').select('id, title, status, sent_at, created_at, expires_at, client_id')).limit(500)
      const rijen = ((data ?? []) as { id: string; title: string; status: string; sent_at?: string | null; created_at?: string | null; expires_at?: string | null; client_id?: string | null }[])
        .map((c) => ({ c, fu: followUp(c) })).filter((x) => x.fu.needs)
        .sort((a, b) => (a.fu.level === 'urgent' ? 0 : 1) - (b.fu.level === 'urgent' ? 0 : 1) || (a.c.sent_at ?? a.c.created_at ?? '').localeCompare(b.c.sent_at ?? b.c.created_at ?? ''))
      const namen = await klantNamen(rijen.slice(0, OPVOLG_MAX).map((x) => x.c.client_id ?? ''))
      return {
        key: 'contracten', titel: 'Contracten opvolgen', totaal: rijen.length, alles: '/admin/contracts', leeg: 'Alle contracten zijn bij.',
        items: rijen.slice(0, OPVOLG_MAX).map(({ c, fu }) => ({
          id: c.id, titel: [c.client_id ? namen.get(c.client_id) : null, c.title].filter(Boolean).join(' – '), sub: fu.reason, href: `/admin/contracts/${c.id}`, dringend: fu.level === 'urgent',
          label: fu.reason === 'Tekenlink verlopen'
            ? { tekst: 'Tekenlink verlopen', toon: 'te_laat' as const, datum: c.expires_at ? brusselDag(c.expires_at) : null }
            : teDoen(plusDagen(c.sent_at || c.created_at ? brusselDag((c.sent_at || c.created_at)!) : vandaag, 3), vandaag),
          nieuweTaak: teamTaak('contracten', c.id, ['Klant opbellen: gaat het contract nog door?', 'Herinnering sturen om te tekenen', 'Nieuwe tekenlink sturen'], c.client_id ? namen.get(c.client_id) : null, c.client_id),
        })),
      }
    } catch { return null }
  }

  /**
   * Contracten die de klant in de app tekende en wij nog niet: recentste eerst.
   * Handmatig op getekend gezet of als getekende pdf opgeladen staat hier niet
   * (KLANT_TEKENDE_IN_APP). Enkel zichtbaar als er iets is.
   */
  async function opvolgTegentekenen(): Promise<OpvolgGroep | null> {
    try {
      const { data, count, error } = await opBedrijf(admin.from('contracts')
        .select(`id, title, client_id, signed_at, signer_name, ${KLANT_TEKENDE_IN_APP}`, { count: 'exact' })
        .in('status', ['signed', 'getekend']).is('tegengetekend_op', null))
        .order('signed_at', { ascending: false, nullsFirst: false }).limit(OPVOLG_MAX)
      if (error) return null
      const rijen = (data ?? []) as { id: string; title: string; client_id: string | null; signed_at: string | null; signer_name: string | null }[]
      if (!rijen.length) return null
      const namen = await klantNamen(rijen.map((r) => r.client_id ?? ''))
      return {
        key: 'tegentekenen', titel: 'Contracten tegentekenen', totaal: count ?? rijen.length, alles: '/admin/contracts?tegentekenen=1', leeg: 'Alles is door ons ondertekend.',
        items: rijen.map((r) => ({
          id: r.id, titel: [r.client_id ? namen.get(r.client_id) : null, r.title].filter(Boolean).join(' – '),
          sub: `getekend door ${r.signer_name ?? 'de klant'}${r.signed_at ? ` op ${dagKort(r.signed_at)}` : ''} · wacht op onze handtekening`,
          href: `/admin/contracts/${r.id}/tegentekenen`, dringend: !!r.signed_at && Date.now() - new Date(r.signed_at).getTime() > 3 * 86_400_000,
          label: teDoen(plusWerkdagen(r.signed_at ? brusselDag(r.signed_at) : vandaag, 2), vandaag),
          nieuweTaak: teamTaak('tegentekenen', r.id, ['Contract tegentekenen'], r.client_id ? namen.get(r.client_id) : null, r.client_id),
        })),
      }
    } catch { return null }
  }

  /**
   * Vangnet: getekende, lopende contracten zonder één factuur of maandreeks.
   * Normaal plant de app ze bij het tekenen; lukte dat niet, dan staat het hier
   * tot iemand ze plant. Enkel zichtbaar als er iets is. Zette de brandingofferte
   * of de deal heel het contract al klaar, dan valt er niets te plannen.
   */
  async function opvolgFacturenPlannen(): Promise<OpvolgGroep | null> {
    try {
      const { data, error } = await opBedrijf(admin.from('contracts').select('id, title, client_id, signed_at, looptijd_status, contract_waarde_excl')
        .in('status', ['signed', 'getekend'])).order('signed_at', { ascending: false, nullsFirst: false }).limit(400)
      if (error) return null
      const lopend = ((data ?? []) as { id: string; title: string; client_id: string | null; signed_at: string | null; looptijd_status: string | null; contract_waarde_excl: number | string | null }[])
        .filter((c) => !c.looptijd_status || c.looptijd_status === 'lopend')
      if (!lopend.length) return null
      const ids = lopend.map((c) => c.id)
      const [inv, rec] = await Promise.all([
        rijenBijIds<{ contract_id: string; status: string; gebundeld_in: string | null }>(ids, (blok, van, tot) => admin.from('invoices').select('contract_id, status, gebundeld_in').in('contract_id', blok).order('id').range(van, tot)),
        rijenBijIds<{ contract_id: string; deleted_at: string | null }>(ids, (blok, van, tot) => admin.from('recurring_invoices').select('contract_id, deleted_at').in('contract_id', blok).order('id').range(van, tot)),
      ])
      const met = new Set<string>()
      for (const f of inv) if (factuurBestaat(f)) met.add(f.contract_id)
      for (const r of rec) if (!r.deleted_at) met.add(r.contract_id)
      const zonder = lopend.filter((c) => !met.has(c.id))
      if (!zonder.length) return null
      const { brandingFacturenVan } = await import('@/lib/branding/server')
      const zonderIds = zonder.map((c) => c.id)
      const [namen, branding, deal] = await Promise.all([klantNamen(zonder.map((c) => c.client_id ?? '')), brandingFacturenVan(admin, zonderIds), dealFacturenVan(admin, zonderIds)])
      const rijen = zonder.filter((c) => !/^test$/i.test((c.client_id ? namen.get(c.client_id) : '')?.trim() ?? '') && ![branding, deal].some((m) => brandingDekt(m.get(c.id), c.contract_waarde_excl)))
      if (!rijen.length) return null
      return {
        key: 'facturen', titel: 'Facturen plannen', totaal: rijen.length, alles: '/admin/contracts', leeg: 'Elk getekend contract heeft facturen.',
        items: rijen.slice(0, OPVOLG_MAX).map((c) => ({
          id: c.id, titel: [c.client_id ? namen.get(c.client_id) : null, c.title].filter(Boolean).join(' – '),
          sub: `getekend${c.signed_at ? ` op ${dagKort(c.signed_at)}` : ''} · nog geen facturen`,
          href: `/admin/contracts/${c.id}`, dringend: true,
          label: teDoen(c.signed_at ? brusselDag(c.signed_at) : vandaag, vandaag),
          nieuweTaak: teamTaak('facturen', c.id, ['Facturen plannen'], c.client_id ? namen.get(c.client_id) : null, c.client_id),
        })),
      }
    } catch { return null }
  }

  /**
   * Mails opvolgen: projecten waar we iets voorlegden (meeting, offerte,
   * contract) en waar nu iets op ons wacht of de klant niet reageert. Uit de
   * gelezen mailboxen en de agenda (lib/mail-opvolging). Enkel zichtbaar als er iets is.
   */
  async function opvolgMails(): Promise<OpvolgGroep | null> {
    try {
      let lijst = (await laadOpvolgingen(admin)).filter((x) => mailMoetOpvolgen(x.opvolging))
      if (lijst.length && weergave !== 'alles') {
        const bd = await lijstOfFout<{ id: string; bedrijf: string | null }>(admin.from('opdrachten').select('id, bedrijf').in('id', lijst.map((x) => x.project.id)))
        const bedrijfVan = new Map(bd.map((r) => [r.id, r.bedrijf]))
        lijst = lijst.filter((x) => past(bedrijfVan.get(x.project.id)))
      }
      if (!lijst.length) return null
      const rang: Record<string, number> = { akkoord: 0, weigering: 1, wacht_op_ons: 2, geen_reactie: 3, na_meeting: 4 }
      lijst.sort((a, b) => Number(b.opvolging!.dringend) - Number(a.opvolging!.dringend) || (rang[a.opvolging!.status] ?? 9) - (rang[b.opvolging!.status] ?? 9) || a.opvolging!.sinds.localeCompare(b.opvolging!.sinds))
      return {
        key: 'mails', titel: 'Mails opvolgen', totaal: lijst.length, alles: '/admin/opdrachten', leeg: 'Niets op te volgen.',
        items: lijst.slice(0, OPVOLG_MAX).map((x) => ({
          id: x.project.id, titel: projectNaam(x.project.klant, x.project.diensten, x.project.titel),
          sub: x.opvolging!.tekst.length > 150 ? `${x.opvolging!.tekst.slice(0, 147)}…` : x.opvolging!.tekst,
          href: `/admin/opdrachten?opdracht=${x.project.id}`, dringend: x.opvolging!.dringend,
          label: (() => {
            const o = x.opvolging!
            const d = brusselDag(o.sinds)
            return teDoen(o.status === 'geen_reactie' ? plusWerkdagen(d, MAIL_DREMPELS.geenReactie) : o.status === 'na_meeting' ? plusWerkdagen(d, MAIL_DREMPELS.naMeeting) : plusWerkdagen(d, MAIL_DREMPELS.wachtOpOnsDringend), vandaag)
          })(),
          nieuweTaak: projectTaak(x.project.id,
            x.opvolging!.status === 'wacht_op_ons' ? ['Mail beantwoorden', 'Bellen']
              : x.opvolging!.status === 'na_meeting' ? ['Opvolgmail sturen na de meeting', 'Bellen']
              : x.opvolging!.status === 'akkoord' ? ['Akkoord bevestigen en contract opmaken', 'Bellen']
              : x.opvolging!.status === 'weigering' ? ['Bellen: waarom haken ze af?']
              : ['Bellen: nog geen reactie op onze mail', 'Herinnering mailen'], x.project.klant),
        })),
      }
    } catch { return null }
  }

  async function opvolgMeetings(): Promise<OpvolgGroep | null> {
    try {
      const nuIso = new Date().toISOString()
      // 8 dec 2026: de komende 60, zodat een meeting waarvan de klant nog geen mail kreeg
      // (uitnodiging niet vertrokken, niemand van de klant genodigd) altijd bovenaan staat.
      const { klantMailStand, KLANT_MAIL_OPEN } = await import('@/lib/meetings/model')
      const [km, sa] = await Promise.all([
        opBedrijf(admin.from('klant_meetings').select('id, titel, klant_naam, starts_at, client_id, status, google_status, meet_url, clickup_status, herinnering_aan, uitnodiging_status, bevestiging_status, klant_ontvangers', { count: 'exact' }).eq('status', 'ingepland').gte('starts_at', nuIso)).order('starts_at').limit(60),
        strikt ? Promise.resolve({ data: [], count: 0, error: null }) : admin.from('sales_appointments').select('id, titel, starts_at', { count: 'exact' }).eq('status', 'scheduled').gte('starts_at', nuIso).order('starts_at').limit(OPVOLG_MAX),
      ])
      stopBijLeesfout(km, sa) // anders telt het blok te weinig meetings
      type Km = { id: string; titel: string; klant_naam: string | null; starts_at: string; client_id: string | null; klant_ontvangers: unknown[] | null } & import('@/lib/meetings/model').MeetingStatusVelden
      const kmRijen = (km.data ?? []) as Km[]
      const gemaild = new Set<string>()
      if (kmRijen.length) {
        const mails = await lijstOfFout<{ related_id: string }>(admin.from('email_messages').select('related_id').eq('kind', 'meeting_mail').eq('status', 'sent').in('related_id', kmRijen.map((m) => m.id)))
        for (const x of mails) gemaild.add(x.related_id)
      }
      const geenMail = (m: Km) => { const st = klantMailStand(m, gemaild.has(m.id) ? 1 : 0); return st.soort === 'open' ? KLANT_MAIL_OPEN[st.waarom] : null }
      const items = [
        ...kmRijen.map((m) => ({ id: m.id, titel: [m.klant_naam, m.titel].filter(Boolean).join(' · '), starts: m.starts_at, href: `/admin/meetings?meeting=${m.id}`, klant: m.klant_naam, client_id: m.client_id, geenMail: geenMail(m) })),
        ...((sa.data ?? []) as { id: string; titel: string | null; starts_at: string }[]).map((a) => ({ id: a.id, titel: a.titel || 'Leadafspraak', starts: a.starts_at, href: '/admin/meetings?tab=agenda', klant: null, client_id: null, geenMail: null as string | null })),
      ].sort((a, b) => Number(!!b.geenMail) - Number(!!a.geenMail) || a.starts.localeCompare(b.starts)).slice(0, OPVOLG_MAX)
      const vandaag = vandaagBrussel()
      return {
        key: 'meetings', titel: 'Komende meetings', totaal: (km.count ?? 0) + (sa.count ?? 0), alles: '/admin/meetings', leeg: 'Geen meetings meer ingepland.',
        items: items.map((m) => ({
          id: m.id, titel: m.titel, sub: m.geenMail, href: m.href, dringend: !!m.geenMail || new Date(m.starts).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' }) === vandaag,
          label: m.geenMail ? teDoen(vandaag, vandaag) : meetingLabel(m.starts, vandaag),
          nieuweTaak: teamTaak('meetings', m.id, m.geenMail ? ['Klant mailen over de meeting', 'Meeting voorbereiden'] : ['Meeting voorbereiden', 'Agenda doorsturen'], m.klant, m.client_id),
        })),
      }
    } catch { return null }
  }

  /**
   * Projecten die opvolging vragen: kaarten in Opvolging of Offerte gestuurd
   * waarvan de fase al 7 dagen niet veranderde (oudste eerst). Vervangt het
   * vroegere blok "Leads opvolgen" uit de belronde.
   */
  async function opvolgProjecten(): Promise<OpvolgGroep | null> {
    try {
      const grens = new Date(Date.now() - 7 * 86_400_000).toISOString()
      const { data, count } = await opBedrijf(admin.from('opdrachten')
        .select('id, titel, client_id, klant_vrij, status, status_gewijzigd_op, created_at, diensten', { count: 'exact' })
        .in('status', ['open', 'voorstel_gevraagd', 'voorstel_bezig', 'voorstel_klaar', 'voorstel_voorgelegd', 'interesse'])
        .lt('status_gewijzigd_op', grens)).order('status_gewijzigd_op', { ascending: true }).limit(OPVOLG_MAX)
      const rijen = (data ?? []) as { id: string; titel: string; client_id: string | null; klant_vrij: string | null; status: string; status_gewijzigd_op: string | null; created_at: string; diensten?: string[] | null }[]
      const namen = await klantNamen(rijen.map((r) => r.client_id ?? ''))
      const offerte = new Set(['voorstel_klaar', 'voorstel_voorgelegd'])
      return {
        key: 'projecten', titel: 'Pipeline opvolgen', totaal: count ?? rijen.length, alles: '/admin/opdrachten', leeg: 'Geen kaarten in de pipeline die al een week stilstaan.',
        items: rijen.map((r) => {
          const dagen = Math.floor((Date.now() - new Date(r.status_gewijzigd_op ?? r.created_at).getTime()) / 86_400_000)
          return {
            id: r.id, titel: projectNaam((r.client_id ? namen.get(r.client_id) : r.klant_vrij) || null, r.diensten, r.titel),
            sub: `${r.status === 'interesse' ? 'offerte geaccepteerd, nog geen contract' : offerte.has(r.status) ? 'offerte' : 'opvolging'} · ${dagen} dagen stil · ${r.titel}`.slice(0, 80),
            href: `/admin/opdrachten?opdracht=${r.id}`, dringend: dagen >= 14,
            label: teDoen(plusDagen(brusselDag(r.status_gewijzigd_op ?? r.created_at), 7), vandaag),
            nieuweTaak: projectTaak(r.id, ['Opvolgen', 'Bellen', 'Mail sturen'], (r.client_id ? namen.get(r.client_id) : r.klant_vrij) || null),
          }
        }),
      }
    } catch { return null }
  }

  /**
   * Contracten die binnen 60 dagen aflopen (verbeterplan fase 7, punt 83): een
   * verlengingsgesprek, uiterlijk 45 dagen voor het einde. Enkel een regel met
   * een voorstel voor de taak; er wordt niets vanzelf ingepland.
   */
  async function opvolgVerlengen(): Promise<OpvolgGroep | null> {
    try {
      // Verlengingsgesprek (nieuwe werking fase 7): de regel opent Contract uit template met de verlengingstemplate en de klant.
      const media = await import('@/lib/instellingen/laden').then((m) => m.leesInstellingen()).then((i) => i.werking.media).catch(() => null)
      const tpl = media?.verlenging_template_id ?? null
      const tot = plusDagen(vandaag, 60)
      const { data } = await opBedrijf(admin.from('contracts').select('id, title, client_id, status, end_date, looptijd_status, stop_datum, bedrijf')
        .eq('status', 'signed').gte('end_date', vandaag).lte('end_date', tot)).order('end_date').limit(200)
      const rijen = ((data ?? []) as { id: string; title: string | null; client_id: string | null; status: string; end_date: string; looptijd_status: string | null; stop_datum: string | null; bedrijf?: string | null }[])
        .filter((c) => verlengingNodig(c, vandaag) !== null)
      if (!rijen.length) return null
      const namen = await klantNamen(rijen.map((r) => r.client_id ?? ''))
      return {
        key: 'verlengen', titel: 'Verlengingsgesprek', totaal: rijen.length, alles: '/admin/contracts', leeg: 'Geen contracten die binnenkort aflopen.',
        items: rijen.slice(0, OPVOLG_MAX).map((c) => {
          const klant = c.client_id ? namen.get(c.client_id) ?? null : null
          const over = verlengingNodig(c, vandaag) ?? 0
          // Werking versie 3: een verlenging (Media) is telkens `verlenging_maanden` (beginwaarde 12). Enkel een voorstel.
          const v = c.bedrijf !== 'nextgensolutions' && media ? verlengingVoorstel(c.end_date, media.verlenging_maanden) : null
          const metPeriode = v ? `&van=${v.van}&tot=${v.tot}&maanden=${v.maanden}` : ''
          return {
            id: c.id, titel: klant ?? c.title ?? 'Contract', sub: `${c.title ?? 'Contract'} · loopt af op ${dagKort(c.end_date)} (nog ${over} ${over === 1 ? 'dag' : 'dagen'})${v ? ` · voorstel: ${v.maanden} maanden` : ''}`.slice(0, 100),
            href: tpl && c.client_id ? `/admin/contracts/templates?template=${tpl}&client=${c.client_id}${metPeriode}` : `/admin/contracts/${c.id}`, dringend: over <= 30,
            label: teDoen(verlengingDeadline(c.end_date, vandaag), vandaag),
            nieuweTaak: teamTaak('verlengen', c.id, [v ? `Verlenging van ${v.maanden} maanden voorstellen` : 'Verlenging voorstellen', 'Verlengingsgesprek', 'Klant bellen over de verlenging'], klant, c.client_id),
          }
        }),
      }
    } catch { return null }
  }

  /**
   * Werkopdrachten voor medewerkers (29 nov 2026): opgeleverd en na te kijken,
   * geweigerd, te lang niet geaccepteerd (Instellingen → Werking) of over de deadline.
   */
  async function opvolgWerkopdrachten(): Promise<OpvolgGroep | null> {
    try {
      const { opTeVolgen } = await import('@/lib/werkopdrachten/server')
      const lijst = await opTeVolgen(admin, strikt ? { bedrijf: weergave, userId: null } : null)
      if (!lijst.length) return null
      return {
        key: 'werkopdrachten', titel: 'Werkopdrachten', totaal: lijst.length, alles: '/admin/werkopdrachten', leeg: 'Alle werkopdrachten lopen.',
        // Eén werkopdracht kan twee keer voorkomen (bv. feedback gevraagd én over de deadline): unieke id per regel.
        items: lijst.slice(0, OPVOLG_MAX).map((w, i) => ({
          id: `${w.id}:${i}`, titel: w.titel, sub: w.reden, href: `/admin/werkopdrachten/${w.id}${w.reden.includes('feedback') ? '#tussentijds' : ''}`, dringend: w.dringend,
          label: w.sinds ? teDoen(w.sinds.slice(0, 10), vandaag) : null,
        })),
      }
    } catch { return null }
  }

  /**
   * Maandelijkse klantcall (werking versie 3, fase 5): vanaf de ingestelde dag
   * (Instellingen → Werking → Klantcontact, standaard de 20e) de klanten met een
   * lopend contract die deze maand nog niet gebeld werden. Enkel een regel met een
   * voorstel voor de taak; er wordt niets vanzelf ingepland.
   */
  async function opvolgKlantcall(): Promise<OpvolgGroep | null> {
    try {
      const { klantcallsOpvolgen } = await import('@/lib/klantcall-server')
      const lijst = (await klantcallsOpvolgen(admin)).filter((k) => (strikt ? k.bedrijven.includes(weergave) : !k.bedrijven.length || k.bedrijven.some((b) => past(b))))
      if (!lijst.length) return null
      const maand = vandaag.slice(0, 7)
      return {
        key: 'klantcall', titel: 'Maandelijkse klantcall', totaal: lijst.length, alles: '/admin/clients', leeg: 'Alle klanten zijn deze maand gebeld.',
        items: lijst.slice(0, OPVOLG_MAX).map((k) => ({
          id: k.client_id, titel: k.klant, sub: k.verantwoordelijke ? `${k.verantwoordelijke} belt deze maand` : 'nog geen verantwoordelijke (Klant van)',
          href: `/admin/clients/${k.client_id}#klantcall`, dringend: k.tegen < vandaag,
          label: teDoen(k.tegen, vandaag),
          nieuweTaak: teamTaak('klantcall', `${k.client_id}:${maand}`, ['Klant bellen voor de maandelijkse call', 'Vragen of hij iemand kent die ons kan gebruiken'], k.klant, k.client_id),
        })),
      }
    } catch { return null }
  }

  /**
   * Websiteonderhoud dat afloopt (binnen 30 dagen), verlopen is maar nog aan
   * staat, of geen startdatum heeft. Enkel zichtbaar als er iets is: lopende
   * contracten vragen geen actie.
   */
  /**
   * Levering van Solutions per workflow (nieuwe werking fase 4): langer in bouw dan
   * de bouwtermijn zonder "Wacht op klant", of een week nazorg zonder call.
   * Termijnen uit Instellingen → Werking.
   */
  async function opvolgLevering(): Promise<OpvolgGroep | null> {
    if (!past(SOLUTIONS)) return null
    try {
      const { leveringOpvolgen } = await import('@/lib/ngs/workflow-levering-server')
      const lijst = await leveringOpvolgen(admin)
      if (!lijst.length) return null
      return {
        key: 'levering', titel: 'Levering Solutions', totaal: lijst.length, alles: '/admin/nextgensolutions/levering', leeg: 'Alle workflows lopen op schema.',
        items: lijst.slice(0, OPVOLG_MAX).map((w) => ({
          id: `${w.soort}:${w.id}`, titel: `${w.klant ? `${w.klant}: ` : ''}${w.naam}`,
          sub: [w.soort === 'bouw' ? 'langer in bouw dan gepland' : 'nazorg: deze week nog geen call', w.wie].filter(Boolean).join(' · '),
          href: `/admin/nextgensolutions/levering?project=${w.projectId}`, dringend: true,
          label: teDoen(w.deadline, vandaag),
          nieuweTaak: teamTaak('levering', w.id, w.soort === 'bouw' ? ['Klant laten weten waar de bouw staat', 'Bouw afwerken'] : ['Nazorgcall inplannen'], w.klant, w.clientId),
        })),
      }
    } catch { return null }
  }

  /**
   * Kwartaalcyclus van Media (nieuwe werking fase 7): de shoot van het volgende
   * kwartaal ligt op de eerste dag van de shootmaand nog niet vast (geen shoot in
   * de Shoot planner en niet met de hand afgevinkt).
   */
  async function opvolgKwartaalShoots(): Promise<OpvolgGroep | null> {
    if (!past(MEDIA)) return null
    try {
      const { kwartaalShootsTeLaat } = await import('@/lib/contentplanning/kwartaal-server')
      const lijst = await kwartaalShootsTeLaat(admin)
      if (!lijst.length) return null
      return {
        key: 'shoots', titel: 'Shoot vastleggen', totaal: lijst.length, alles: '/admin/contentplanning', leeg: 'Alle shoots van het volgende kwartaal liggen vast.',
        items: lijst.slice(0, OPVOLG_MAX).map((r) => ({
          id: `${r.client_id}:${r.shootMaand}`, titel: r.klant, sub: `Shoot voor kwartaal ${r.kwartaal} (${dagKort(`${r.shootMaand}-01`).replace(/^\d+\s/, '')})`,
          href: `/admin/shoots/nieuw?klant=${r.client_id}`, dringend: true,
          label: teDoen(r.tegen, vandaag),
          nieuweTaak: teamTaak('shoots', r.client_id, ['Shoot vastleggen met de klant', 'Klant bellen voor een shootdatum'], r.klant, r.client_id),
        })),
      }
    } catch { return null }
  }

  /**
   * Shootplan nog niet verstuurd (8 dec 2026): een geplande shoot die nog komt,
   * met mensen bij "Wie is erbij" die het plan nog niet kregen. Tegen de dag na
   * het aanmaken, zeker 3 dagen voor de shoot; binnen 3 dagen = dringend.
   * Versturen blijft een klik in de Shoot planner (voorbeeld + bevestiging).
   */
  async function opvolgShootplan(): Promise<OpvolgGroep | null> {
    if (!past(MEDIA)) return null
    try {
      const [{ shootsNietVerstuurd }, { namenLijst, verstuurDeadline, verstuurDringend }] = await Promise.all([import('@/lib/shoots/server'), import('@/lib/shoots/verstuurd')])
      const lijst = await shootsNietVerstuurd(admin, vandaag)
      if (!lijst.length) return null
      return {
        key: 'shootplan', titel: 'Shootplan versturen', totaal: lijst.length, alles: '/admin/shoots', leeg: 'Elk shootplan is verstuurd.',
        items: lijst.slice(0, OPVOLG_MAX).map((r) => ({
          id: r.id, titel: r.titel || `Shoot ${r.klant ?? ''}`.trim(),
          sub: `Shoot op ${dagKort(r.datum)} · ${r.soort === 'niemand' ? 'nog naar niemand verstuurd' : `nog niet naar ${namenLijst(r.open)}`}`.slice(0, 90),
          href: `/admin/shoots/${r.id}?versturen=1`, dringend: verstuurDringend(r.datum, vandaag),
          label: teDoen(verstuurDeadline(brusselDag(r.aangemaakt), r.datum), vandaag),
          nieuweTaak: teamTaak('shootplan', r.id, ['Shootplan versturen'], r.klant, r.client_id),
        })),
      }
    } catch { return null }
  }

  /**
   * Afspraak aangevraagd (Verkoop, 16 dec 2026): een prospect koos een moment
   * via de link in een mail uit de bellijst. Wij bevestigen altijd zelf (in
   * Bellijsten); tegen de dag na de aanvraag, of de dag van het moment zelf.
   */
  async function opvolgAfspraakAanvragen(): Promise<OpvolgGroep | null> {
    try {
      const { data } = await admin.from('bel_afspraak_aanvragen').select('id, lead_id, bedrijf, starts_at, naam, created_at')
        .eq('status', 'aangevraagd').order('starts_at', { ascending: true }).limit(50)
      const rijen = ((data ?? []) as { id: string; lead_id: string; bedrijf: string; starts_at: string; naam: string; created_at: string }[]).filter((r) => past(r.bedrijf))
      if (!rijen.length) return null
      const { data: leads } = await admin.from('abm_bedrijven').select('id, naam').in('id', [...new Set(rijen.map((r) => r.lead_id))])
      const naam = new Map(((leads ?? []) as { id: string; naam: string }[]).map((l) => [l.id, l.naam]))
      const uur = (iso: string) => new Date(iso).toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Brussels' })
      return {
        key: 'afspraakaanvragen', titel: 'Afspraak aangevraagd', totaal: rijen.length, alles: '/admin/bellijsten', leeg: 'Geen aanvragen.',
        items: rijen.slice(0, OPVOLG_MAX).map((r) => {
          const dag = brusselDag(r.starts_at)
          const binnen = plusWerkdagen(brusselDag(r.created_at), 1)
          return {
            id: r.id, titel: naam.get(r.lead_id) ?? r.naam,
            sub: `${r.naam} vraagt ${dagKort(dag)} om ${uur(r.starts_at)}`.slice(0, 90),
            href: `/admin/bellijsten?aanvraag=${r.id}`, dringend: dag <= plusDagen(vandaag, 2),
            label: teDoen(dag < binnen ? dag : binnen, vandaag),
          }
        }),
      }
    } catch { return null }
  }

  /**
   * Boekhouding & Fiscaal (20 dec 2026): fiscale taken waarvan een herinnering loopt
   * (30, 14, 7, 3, 1 dagen vooraf, op de dag zelf of te laat). Dringend = wettelijke
   * deadline binnen zeven dagen, nog niet ingediend of betaald.
   */
  async function opvolgFiscaal(): Promise<OpvolgGroep | null> {
    try {
      const rijen = await fiscaleHerinneringen(admin)
      if (!rijen.length) return null
      return {
        key: 'fiscaal', titel: 'Boekhouding & Fiscaal', totaal: rijen.length, alles: '/admin/fiscaal', leeg: 'Geen fiscale deadlines.',
        items: rijen.slice(0, OPVOLG_MAX).map(({ taak, deadline }) => {
          const r = fiscaleRegel(taak, vandaag)
          return { id: taak.id, titel: taak.titel, sub: r.sub, href: `/admin/fiscaal?taak=${taak.id}`, dringend: r.dringend, label: teDoen(deadline, vandaag) }
        }),
      }
    } catch { return null }
  }

  /**
   * Sparrapport (werking versie 3, fase 6b): na een sessie "Maandelijks sparren"
   * is er binnen de termijn uit Instellingen → Werking geen rapport verstuurd.
   * Zonder termijn (nog te beslissen) staat hier niets.
   */
  async function opvolgSparren(): Promise<OpvolgGroep | null> {
    if (!past(MEDIA)) return null
    try {
      const { sparOpvolging } = await import('@/lib/sparrapport/server')
      const lijst = await sparOpvolging(admin as never)
      if (!lijst.length) return null
      const namen = await klantNamen(lijst.map((x) => x.meeting.client_id ?? ''))
      return {
        key: 'sparren', titel: 'Sparrapport versturen', totaal: lijst.length, alles: '/admin/meetings', leeg: 'Elk sparrapport is verstuurd.',
        items: lijst.slice(0, OPVOLG_MAX).map((x) => {
          const klant = (x.meeting.client_id && namen.get(x.meeting.client_id)) || x.meeting.klant_naam
          return {
            id: x.meeting.id, titel: klant, sub: `Sessie van ${dagKort(x.meeting.starts_at)} · ${x.rapport ? (x.rapport.status === 'bevestigd' ? 'bevestigd, nog niet verstuurd' : 'rapport in concept') : 'nog geen rapport'}`,
            href: `/admin/meetings?meeting=${x.meeting.id}`, dringend: x.deadline < vandaag,
            label: teDoen(x.deadline, vandaag),
            nieuweTaak: teamTaak('sparren', x.meeting.id, ['Sparrapport opmaken en versturen'], klant, x.meeting.client_id),
          }
        }),
      }
    } catch { return null }
  }

  async function opvolgOnderhoud(): Promise<OpvolgGroep | null> {
    if (!past(MEDIA)) return null // websites horen bij NextGenMedia
    try {
      const { data } = await admin.from('clients')
        .select('id, company_name, maintenance_included, maintenance_start_date, maintenance_months').eq('maintenance_included', true).limit(1000)
      const lijst = onderhoudOpvolgen((data ?? []) as MaintenanceClient[])
      if (!lijst.length) return null
      return {
        key: 'onderhoud', titel: 'Website-onderhoud', totaal: lijst.length, alles: '/admin/services/website', leeg: 'Alle onderhoudscontracten lopen nog.',
        items: lijst.slice(0, OPVOLG_MAX).map(({ klant, status }) => ({
          id: klant.id, titel: klant.company_name,
          sub: status.endDate ? `tot ${dagKort(status.endDate)}` : 'vul de startdatum in bij de klant',
          href: `/admin/clients/${klant.id}#website`, dringend: status.expired || (status.daysLeft !== null && status.daysLeft <= 7),
          label: status.endDate ? looptAf(String(status.endDate).slice(0, 10), vandaag) : infoLabel('Startdatum ontbreekt'),
          nieuweTaak: teamTaak('onderhoud', klant.id, ['Verlenging website-onderhoud bespreken', 'Startdatum invullen'], klant.company_name, klant.id),
        })),
      }
    } catch { return null }
  }

  /**
   * Opleveringen die op ons wachten: feedback van de klant te verwerken,
   * of een gedeelde versie die zonder reactie (bijna) verloopt. Enkel zichtbaar
   * als er iets is. Zelfde regels als het scherm (volgendeStap).
   */
  async function opvolgOpleveringen(): Promise<OpvolgGroep | null> {
    try {
      const { data: ops } = await opBedrijf(admin.from('opleveringen').select('id, titel, client_id, max_revisies, updated_at').is('gearchiveerd_op', null)).order('updated_at', { ascending: false }).limit(200)
      const rijen = (ops ?? []) as { id: string; titel: string; client_id: string; max_revisies: number | null }[]
      if (!rijen.length) return null
      const ids = rijen.map((r) => r.id)
      const antwoorden = await Promise.all([
        admin.from('oplevering_versies').select('id, oplevering_id, nummer, is_finaal, bericht, gepubliceerd_op, verloopt_op, verwijderd_op').in('oplevering_id', ids),
        admin.from('oplevering_bestanden').select('versie_id').in('oplevering_id', ids),
        admin.from('oplevering_feedback').select('oplevering_id, versie_id, soort, created_at').in('oplevering_id', ids),
      ])
      stopBijLeesfout(...antwoorden)
      const [{ data: vs }, { data: bs }, { data: fb }] = antwoorden
      const versies = (vs ?? []) as (OpVersie & { oplevering_id: string })[]
      const perVersie = new Map<string, number>()
      for (const b of (bs ?? []) as { versie_id: string }[]) perVersie.set(b.versie_id, (perVersie.get(b.versie_id) ?? 0) + 1)
      const feedback = (fb ?? []) as { oplevering_id: string; versie_id: string; soort: 'revisie' | 'goedkeuring' | 'opmerking'; created_at?: string | null }[]
      const lijst = rijen.map((r) => {
        const v = versies.filter((x) => x.oplevering_id === r.id)
        const f = feedback.filter((x) => x.oplevering_id === r.id)
        const status = opleveringStatus(v, f)
        const stap = volgendeStap({ status, versies: v.map((x) => ({ ...x, bestanden_aantal: perVersie.get(x.id) ?? 0 })), revisies: revisieStand(f, r.max_revisies ?? undefined) })
        // Wanneer: gedeeld = hoe lang de klant nog kan kijken; feedback = twee werkdagen om ze te verwerken.
        const laatste = [...v].sort((a, b) => b.nummer - a.nummer)[0]
        const revisie = f.filter((x) => x.soort === 'revisie').sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))[0]
        const label: OpvolgLabel | null = status === 'wacht_op_klant' && laatste?.verloopt_op ? beschikbaar(laatste.verloopt_op, nuDag)
          : status === 'revisie_gevraagd' ? teDoen(plusWerkdagen(revisie?.created_at ? brusselDag(revisie.created_at) : vandaag, 2), vandaag) : null
        return { r, stap, status, label }
      }).filter((x) => x.stap.dringend || (x.status === 'wacht_op_klant' && !!x.label))
      if (!lijst.length) return null
      const namen = await klantNamen(lijst.slice(0, OPVOLG_MAX).map((x) => x.r.client_id))
      return {
        key: 'opleveringen', titel: 'Opleveringen', totaal: lijst.length, alles: '/admin/opleveringen', leeg: 'Niets wacht op ons.',
        items: lijst.slice(0, OPVOLG_MAX).map(({ r, stap, status, label }) => ({
          id: r.id, titel: `${namen.get(r.client_id) ?? 'Klant'} – ${r.titel}`, sub: label ? stap.tekst.replace(/ · nog [^·]+/, '') : stap.tekst, href: `/admin/opleveringen?oplevering=${r.id}`, dringend: stap.dringend,
          label, nieuweTaak: teamTaak('opleveringen', r.id, status === 'wacht_op_klant' ? ['Klant herinneren aan de oplevering', 'Link verlengen'] : ['Feedback verwerken', 'Nieuwe versie opladen'], namen.get(r.client_id), r.client_id),
        })),
      }
    } catch { return null }
  }

  /**
   * Offertes: alles wat verstuurd is en nog geen akkoord heeft (stil sinds een
   * paar dagen of verlopen = dringend, zie moetOpvolgen), plus wat de klant de
   * voorbije week accepteerde: dan moet het contract nog opgemaakt worden.
   * Enkel zichtbaar als er iets is.
   */
  async function opvolgOffertes(): Promise<OpvolgGroep | null> {
    try {
      const week = new Date(Date.now() - 7 * 86_400_000).toISOString()
      const [{ data: open, error }, { data: ok, error: okFout }] = await Promise.all([
        opBedrijf(admin.from('offertes').select('id, client_id, klant_naam, titel, status, verstuurd_op, klant_geopend_op, geldig_tot, geaccepteerd_op, geaccepteerd_door').eq('status', 'verstuurd')).order('verstuurd_op', { ascending: true }).limit(300),
        opBedrijf(admin.from('offertes').select('id, client_id, klant_naam, titel, status, verstuurd_op, klant_geopend_op, geldig_tot, geaccepteerd_op, geaccepteerd_door').eq('status', 'geaccepteerd').gte('geaccepteerd_op', week)).order('geaccepteerd_op', { ascending: false }).limit(50),
      ])
      if (error || okFout) return null
      type R = Pick<Offerte, 'id' | 'client_id' | 'klant_naam' | 'titel' | 'status' | 'verstuurd_op' | 'klant_geopend_op' | 'geldig_tot' | 'geaccepteerd_op' | 'geaccepteerd_door'>
      const nu = new Date()
      const verstuurd = ((open ?? []) as R[]).map((o) => ({ o, dringend: moetOpvolgen(o, nu) })).sort((a, b) => Number(b.dringend) - Number(a.dringend))
      const lijst = [...((ok ?? []) as R[]).map((o) => ({ o, dringend: true })), ...verstuurd]
      if (!lijst.length) return null
      const namen = await klantNamen(lijst.slice(0, OPVOLG_MAX).map((x) => x.o.client_id ?? ''))
      const dagen = (iso: string | null) => (iso ? Math.floor((nu.getTime() - new Date(iso).getTime()) / 86_400_000) : 0)
      return {
        key: 'offertes', titel: 'Offertes opvolgen', totaal: lijst.length, alles: '/admin/offertes', leeg: 'Geen offertes op te volgen.',
        items: lijst.slice(0, OPVOLG_MAX).map(({ o, dringend }) => {
          const w = offerteWeergave(o, nu)
          const sub = o.status === 'geaccepteerd'
            ? `Geaccepteerd ${w.sub ?? ''} · contract opmaken`.replace(/\s+/g, ' ')
            : `${w.sub ?? ''}${dringend && !isVerlopen(o, nu.toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })) ? ` · ${dagen(o.verstuurd_op)} dagen geen akkoord` : w.label === 'Verlopen' ? ' · verlopen' : ''}`
          const klant = (o.client_id ? namen.get(o.client_id) : null) ?? o.klant_naam
          const label: OpvolgLabel = o.status === 'geaccepteerd' ? teDoen(plusWerkdagen(o.geaccepteerd_op ? brusselDag(o.geaccepteerd_op) : vandaag, 2), vandaag)
            : isVerlopen(o, vandaag) ? { tekst: 'Offerte verlopen', toon: 'te_laat', datum: o.geldig_tot ? String(o.geldig_tot).slice(0, 10) : null }
            : teDoen(plusDagen(o.verstuurd_op ? brusselDag(o.verstuurd_op) : vandaag, OPVOLGEN_NA_DAGEN), vandaag)
          const nieuweTaak = teamTaak('offertes', o.id, o.status === 'geaccepteerd' ? ['Contract opmaken', 'Project in gang zetten'] : ['Klant opbellen over de offerte', 'Herinnering sturen'], klant, o.client_id)
          return { id: o.id, titel: [klant, o.titel].filter(Boolean).join(' – '), sub, href: `/admin/offertes?offerte=${o.id}`, dringend, label, nieuweTaak }
        }),
      }
    } catch { return null }
  }

  async function opvolgContent(): Promise<OpvolgGroep | null> {
    if (!past(MEDIA)) return null // de contentkalender hoort bij NextGenMedia
    try {
      const { data } = await admin.from('social_content_items').select('client_id, reviewed_at, updated_at').eq('status', 'changes_requested').limit(2000)
      const perKlant = new Map<string, { n: number; laatste: string }>()
      for (const r of (data ?? []) as { client_id: string | null; reviewed_at: string | null; updated_at: string | null }[]) {
        if (!r.client_id) continue
        const op = r.reviewed_at ?? r.updated_at ?? ''
        const x = perKlant.get(r.client_id)
        if (x) { x.n++; if (op > x.laatste) x.laatste = op } else perKlant.set(r.client_id, { n: 1, laatste: op })
      }
      const lijst = [...perKlant.entries()].sort((a, b) => b[1].n - a[1].n || b[1].laatste.localeCompare(a[1].laatste))
      const namen = await klantNamen(lijst.slice(0, OPVOLG_MAX).map(([id]) => id))
      return {
        key: 'content', titel: 'Feedback op content', totaal: lijst.reduce((s, [, x]) => s + x.n, 0), alles: '/admin/services/social-media', leeg: 'Geen open feedback in de contentkalender.',
        items: lijst.slice(0, OPVOLG_MAX).map(([id, x]) => ({
          id, titel: namen.get(id) ?? 'Klant', sub: `${x.n} post${x.n === 1 ? '' : 's'} met feedback${x.laatste ? ` · laatste ${dagKort(x.laatste)}` : ''}`, href: `/admin/services/social-media?client=${id}`,
          label: teDoen(plusWerkdagen(x.laatste ? brusselDag(x.laatste) : vandaag, 2), vandaag),
          nieuweTaak: teamTaak('content', id, ['Feedback op content verwerken'], namen.get(id), id),
        })),
      }
    } catch { return null }
  }
}
