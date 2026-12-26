import { naAgendaStatus } from '@/lib/fiscaal/server'
import { waitUntil } from '@vercel/functions'
import { NextRequest, NextResponse } from 'next/server'
import { safeMessage } from '@/lib/api-error'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { magIk } from '@/lib/instellingen/laden'
import type { Actie } from '@/lib/instellingen/model'
import { controleerItem, isUuid, isKleur, vandaag, enkelBedrijfPerKlant, type Item } from '@/lib/agenda/model'
import { rateLimit } from '@/lib/rate-limit'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { samenIds } from '@/lib/samen-wijzigen'
import { inspreekPrompt, leesInspreekVoorstel, type InspreekContext } from '@/lib/agenda/inspreken'
import { mijnDeadlines } from '@/lib/agenda/deadlines-server'
import { metReistijd, berekenReistijden } from '@/lib/agenda/reistijd-server'
import { mijnTaken } from '@/lib/agenda/mijn-taken-server'
import { nodigErbij } from '@/lib/agenda/mijn-taken'
import { reeksenInBereik, laadBeschikbaarheid } from '@/lib/agenda/team-server'
import type { Bezet } from '@/lib/agenda/team'
import { afwezigheidInBereik } from '@/lib/team/medewerkers-server'
import { MAX_VERPLAATS } from '@/lib/agenda/dag-afsluiten'
import { schoonDocJson, vulDocAan, BEELD_PAD, BEELD_TYPES, MAX_BEELD, type DocNode } from '@/lib/agenda/doc-opmaak'
import { MAX_BIJLAGE_MB, VERBODEN_BESTAND, leesLink, linkTitel } from '@/lib/agenda/bijlagen'
import { klantenVoor } from '@/lib/bedrijven/afscherming-server'
import { heropenKoppeling, lijstVoor } from '@/lib/agenda/app-taken-server'
import { gaatNaarPrive, mappenOnder, nieuweLeden, redenContainerNiet } from '@/lib/agenda/container-recht'
import { vinkShootAf, zetShootTeam, zetShootLijst, ShootFout } from '@/lib/shoots/server'
import { kaartVanItem, kaartenOmTeKoppelen, koppelItemAanKaart } from '@/lib/agenda/pipeline-server'
import { magKaartZien } from '@/lib/bedrijven/afscherming-server'
import {
  kijkerVan, laadZicht, boomVoor, metToegewezen, meetingsInBereik, shootsInBereik, metMeetingStatus, itemsInBereik, itemZichtbaar, docZichtbaar, zichtbareDocs, meetingsVoorKijker, meetingVanKijker, werkVanAnderen, bestandZichtbaar, laadPersonen, laadLabels, alleRijen,
  ITEM_VELDEN, type Kijker, type Zicht, type RuwItem,
} from '@/lib/agenda/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Agenda (zie lib/agenda/server.ts voor wie wat ziet).
 * GET  ?boom=1                    boom, personen, labels, klanten, instellingen
 *      ?van=&tot=                 items en meetings in een periode
 *      ?container=lijst|map|space&id=  alle items van een lijst, map of space
 *      ?container=alles                open taken uit alles wat je ziet (All tasks)
 *      ?item=<id>                 één item met beschrijving en subtaken
 *      ?klaar=1[&persoon=][&na=]  afgevinkte items, laatst afgevinkt eerst
 *      ?doc=<id> | ?prullenbak=1 | ?mail=1 | ?zoek=<tekst>
 *      ?kaarten=<tekst>           kaarten in de Pipeline om een taak aan te koppelen (recht Pipeline)
 *      ?bestand=<id>[&download=1]  een bestand uit een space, map of lijst openen (kortlevende link)
 * POST { actie, ... }             zie onderaan
 */

type Admin = ReturnType<typeof createAdminSupabaseClient>
type Ctx = { admin: Admin; k: Kijker; persoon: NonNullable<Awaited<ReturnType<typeof magIk>>> }

async function toegang(actie: Actie): Promise<Ctx | NextResponse> {
  const persoon = await magIk('agenda', actie)
  if (!persoon) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
  const admin = createAdminSupabaseClient()
  const k = await kijkerVan(admin, persoon)
  if (!k) return NextResponse.json({ error: 'Je account is nog niet gekend in de agenda.' }, { status: 403 })
  return { admin, k, persoon }
}
const fout = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status })
/** Schrijven waar "gelukt" van afhangt: weigert de databank, dan is dat een fout voor wie klikte en geen stil "ok". */
const bewaard = async (q: PromiseLike<{ error: { message: string } | null }>) => { const { error } = await q; if (error) throw new Error(error.message) }
const nu = () => new Date().toISOString()
const isIso = (v: string | null): v is string => !!v && Number.isFinite(Date.parse(v))

async function magMeetings(): Promise<boolean> {
  return !!(await magIk('meetings', 'bekijken')) || !!(await magIk('sales', 'bekijken'))
}

/** Personen op e-mail en op account (voor wie op een shoot staat of ze maakte). */
async function personenKaart(admin: Admin): Promise<{ email: Map<string, string>; gebruiker: Map<string, string> }> {
  const { data, error } = await admin.from('ag_personen').select('id, email, user_id')
  // Zonder die lijst lijkt er niemand op een shoot te staan, en het shootvenster bewaart de hele lijst mensen.
  if (error) throw new Error(error.message)
  const r = (data ?? []) as { id: string; email: string | null; user_id: string | null }[]
  return { email: new Map(r.filter((p) => p.email).map((p) => [p.email!.toLowerCase(), p.id])), gebruiker: new Map(r.filter((p) => p.user_id).map((p) => [p.user_id!, p.id])) }
}

async function emailNaarPersoon(admin: Admin): Promise<Map<string, string>> {
  const rijen = await lijstOfFout(admin.from('ag_personen').select('id, email').not('email', 'is', null))
  return new Map((rijen as { id: string; email: string }[]).map((p) => [p.email.toLowerCase(), p.id]))
}

// ── GET ─────────────────────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const c = await toegang('bekijken')
  if (c instanceof NextResponse) return c
  const { admin, k } = c
  const q = req.nextUrl.searchParams
  try {
    if (q.get('boom')) return NextResponse.json(await boom(c))
    if (q.get('van') || q.get('tot')) return NextResponse.json(await bereik(admin, k, q.get('van'), q.get('tot'), q.get('team') === '1'))
    if (q.get('container')) return NextResponse.json(await container(admin, k, q.get('container')!, q.get('id')))
    if (q.get('item')) return NextResponse.json(await eenItem(admin, k, q.get('item')!))
    if (q.get('klaar')) return NextResponse.json(await afgevinkt(admin, k, q.get('persoon'), q.get('na'), q.get('q')))
    if (q.get('doc')) return NextResponse.json(await eenDoc(admin, k, q.get('doc')!))
    if (q.get('bijlage')) return await bijlageOpenen(admin, k, q.get('bijlage')!)
    if (q.get('bestand')) return await bestandOpenen(admin, k, q.get('bestand')!, q.get('download') === '1')
    if (q.get('docbeeld')) return await docBeeldOpenen(admin, k, q.get('docbeeld')!)
    if (q.get('prullenbak')) return NextResponse.json(await prullenbak(admin, k))
    if (q.get('mail')) return NextResponse.json(await mailVoorstellen(admin, k))
    if (q.get('zoek') !== null) return NextResponse.json(await zoek(admin, k, q.get('zoek') ?? ''))
    if (q.get('deadlines')) return NextResponse.json({ deadlines: await mijnDeadlines(admin, k.userId) })
    if (q.get('mijn')) return NextResponse.json({ taken: await mijnTaken(admin, k.userId) })
    if (q.get('kaarten') !== null) {
      // Agenda → Pipeline (4 dec 2026): enkel wie de Pipeline ziet, en wie vastzit enkel zijn bedrijf.
      if (!(await magIk('opdrachten', 'bekijken'))) return fout('Geen toegang tot de Pipeline', 403)
      return NextResponse.json({ kaarten: await kaartenOmTeKoppelen(admin, q.get('kaarten') ?? '', k.vast ?? null) })
    }
    return fout('Onbekende vraag')
  } catch (e) {
    return fout(safeMessage(e, 'agenda.GET'), 500)
  }
}

async function boom(c: Ctx) {
  const { admin, k } = c
  const z = await laadZicht(admin, k)
  // Bij welk bedrijf een klant klant is (kleur en filter op bedrijf, verbeterplan E39): tegelijk met de rest.
  const bedrijfRijen = Promise.all((['opdrachten', 'contracts', 'offertes'] as const).map((t) =>
    admin.from(t).select('client_id, bedrijf').not('client_id', 'is', null).in('bedrijf', ['nextgenmedia', 'nextgensolutions']).limit(5000)))
  const [b, personen, labels, klanten, kleuren, delen, bronnen, mail, rechten, rollen, bd, controle, bedrijfsLijsten] = await Promise.all([
    boomVoor(admin, z),
    laadPersonen(admin),
    laadLabels(admin),
    admin.from('clients').select('id, company_name, archived_at').order('company_name').limit(3000),
    admin.from('ag_klant_kleuren').select('client_id, kleur'),
    admin.from('ag_delen').select('eigenaar_id, kijker_id').or(`eigenaar_id.eq.${k.persoonId},kijker_id.eq.${k.persoonId}`),
    admin.from('ag_clickup_bronnen').select('id, sleutel, persoon_id, clickup_naam, actief, fase, volledig_op, laatste_sync_op, bezig_sinds, tellers, fout'),
    k.isAdmin ? admin.from('ag_mail_voorstellen').select('id', { count: 'exact', head: true }).eq('status', 'voorstel') : Promise.resolve({ count: 0 }),
    Promise.all((['toevoegen', 'aanpassen', 'verwijderen', 'instellingen'] as Actie[]).map(async (a) => [a, !!(await magIk('agenda', a))] as const)),
    admin.from('user_roles').select('user_id').eq('role', 'admin'),
    bedrijfRijen,
    // Dagelijkse controle: enkel voor de controleur; voor iedereen anders null.
    import('@/lib/agenda/controle-server').then((m) => m.controleVoor(admin, k.persoonId)).catch(() => null),
    // De takenlijst van elk bedrijf (2 dec 2026): standaard bij Nieuwe taak in de weergave Media of Solutions.
    Promise.all([lijstVoor(admin, 'nextgenmedia'), lijstVoor(admin, 'nextgensolutions')]).catch(() => [null, null] as (string | null)[]),
  ])
  // De ClickUp-bronnen toont geen enkel scherm nog: daarop mag de agenda niet dichtblijven.
  stopBijLeesfout(klanten, kleuren, rollen)
  // Eén van de drie niet gelezen: dan bij niemand een bedrijf (die staan overal), anders lijkt een klant van beide er maar bij één te horen.
  const klantBedrijf = bd.some((r) => r.error) ? {} : enkelBedrijfPerKlant(bd.flatMap((r) => (r.data ?? []) as { client_id: string | null; bedrijf: string | null }[]))
  // Vast aan één bedrijf: enkel de klanten van dat bedrijf in de keuzelijsten.
  const mijnKlanten = k.vast ? await klantenVoor(k.userId, k.vast as 'nextgensolutions') : null
  const vanMij = <T,>(o: Record<string, T>) => (mijnKlanten ? Object.fromEntries(Object.entries(o).filter(([id]) => mijnKlanten.has(id))) : o)
  const admins = new Set(((rollen.data ?? []) as { user_id: string }[]).map((r) => r.user_id))
  return {
    ik: k.persoonId, isAdmin: k.isAdmin, ...b, personen, labels,
    zaakvoerders: personen.filter((p) => p.user_id && admins.has(p.user_id)).map((p) => p.id),
    klanten: ((klanten.data ?? []) as { id: string; company_name: string | null; archived_at: string | null }[])
      .filter((x) => !mijnKlanten || mijnKlanten.has(x.id))
      .map((x) => ({ id: x.id, naam: x.company_name ?? 'Klant', gearchiveerd: !!x.archived_at })),
    bedrijfVast: k.vast ?? null,
    bedrijfLijsten: {
      nextgenmedia: bedrijfsLijsten[0] && z.zichtbaar.lijsten.has(bedrijfsLijsten[0]) ? bedrijfsLijsten[0] : null,
      nextgensolutions: bedrijfsLijsten[1] && z.zichtbaar.lijsten.has(bedrijfsLijsten[1]) ? bedrijfsLijsten[1] : null,
    },
    klantKleuren: vanMij(Object.fromEntries(((kleuren.data ?? []) as { client_id: string; kleur: string }[]).map((x) => [x.client_id, x.kleur]))),
    klantBedrijf: vanMij(klantBedrijf),
    // Niet gelezen = null: het scherm bewaart telkens de hele lijst, dus dan valt er niets aan te passen.
    deelIkMet: delen.error ? null : ((delen.data ?? []) as { eigenaar_id: string; kijker_id: string }[]).filter((d) => d.eigenaar_id === k.persoonId).map((d) => d.kijker_id),
    zieIkVan: ((delen.data ?? []) as { eigenaar_id: string; kijker_id: string }[]).filter((d) => d.kijker_id === k.persoonId).map((d) => d.eigenaar_id),
    // Nooit een token naar het scherm: enkel wie, welke fase en hoe ver.
    clickup: ((bronnen.data ?? []) as { id: string; sleutel: string; persoon_id: string | null; clickup_naam: string | null; actief: boolean; fase: string; volledig_op: string | null; laatste_sync_op: string | null; bezig_sinds: string | null; tellers: Record<string, number>; fout: string | null }[])
      .map((x) => ({ ...x, eigen: x.persoon_id === k.persoonId, gedeeld: x.sleutel === 'gedeeld' })),
    mailVoorstellen: mail.count ?? 0,
    meetings: await magMeetings(),
    // De Shoot planner is van NextGenMedia: wie aan het andere bedrijf vastzit, krijgt de keuze niet.
    shoots: k.vast !== 'nextgensolutions' && !!(await magIk('shoots', 'toevoegen')),
    // Shoots afvinken en wie erbij is kiezen in de agenda (3 dec 2026).
    shootAanpassen: !!(await magIk('shoots', 'aanpassen')),
    // Agenda → Pipeline (4 dec 2026): een kaart maken vanuit een taak, of een taak aan een kaart hangen.
    pipeline: {
      nieuw: !!(await magIk('opdrachten', 'toevoegen')),
      koppelen: !!(await magIk('opdrachten', 'toevoegen')) || !!(await magIk('opdrachten', 'aanpassen')),
    },
    rechten: Object.fromEntries(rechten),
    controle,
  }
}

async function bereik(admin: Admin, k: Kijker, van: string | null, tot: string | null, team = false) {
  if (!isIso(van) || !isIso(tot) || Date.parse(tot) <= Date.parse(van) || Date.parse(tot) - Date.parse(van) > 70 * 86_400_000) throw new Error('Ongeldige periode')
  const [z, ruw, mt, shoots, beschikbaarheid] = await Promise.all([
    laadZicht(admin, k),
    itemsInBereik(admin, van, tot),
    magMeetings().then(async (ja) => (ja ? meetingsInBereik(admin, van, tot, await emailNaarPersoon(admin)) : { items: [] as Item[], clickupIds: new Set<string>(), perClickup: new Map<string, string>() })),
    // Shoots uit de Shoot planner (enkel met recht op de Shoot planner).
    magIk('shoots', 'bekijken').then(async (ja) => { if (!ja) return [] as Item[]; const p = await personenKaart(admin); return shootsInBereik(admin, van, tot, p.email, p.gebruiker) }),
    team ? laadBeschikbaarheid(admin) : Promise.resolve(null),
  ])
  // Een meeting uit de Meeting Inplanner staat ook in ClickUp: één keer tonen, die van de Meeting Inplanner
  // (af als het dubbel in ClickUp af is).
  // Teamweergave: wat je niet mag zien maar tijd inneemt, als "Bezet" (zonder titel).
  const bezet: Bezet[] | undefined = team ? [] : undefined
  const [items, reeksen, afwezig] = await Promise.all([
    metToegewezen(admin, ruw.filter((r) => !r.clickup_id || !mt.clickupIds.has(r.clickup_id)), z, { subtaken: true, bijlagen: true, bezet }),
    // Vaste blokken en herhalende afspraken of taken (enkel de keren in deze periode).
    reeksenInBereik(admin, z, van, tot, bezet),
    // Goedgekeurd verlof als Bezet, ziekte als Afwezig (versie 3, fase 4), zonder wat of waarom.
    team ? afwezigheidInBereik(admin, van, tot) : Promise.resolve([]),
  ])
  if (bezet) bezet.push(...afwezig)
  const alleMeetings = metMeetingStatus(mt.items, ruw.filter((r) => r.clickup_id && mt.clickupIds.has(r.clickup_id)), mt.perClickup)
  // Vast aan één bedrijf: enkel meetings van dat bedrijf, of waar hij zelf op staat.
  const meetings = meetingsVoorKijker(k, alleMeetings)
  // Teamweergave: een meeting van een collega die niet van zijn bedrijf is, staat er als Bezet (geen titel, geen klant).
  if (k.vast && bezet) {
    for (const m of alleMeetings) {
      if (meetings.includes(m) || !m.start_op || !m.eind_op || m.heel_dag || !m.toegewezen.length) continue
      bezet.push({ start_op: m.start_op, eind_op: m.eind_op, personen: m.toegewezen })
    }
  }
  const eigenShoots = k.vast ? shoots.filter((s) => s.bedrijf === k.vast || s.toegewezen.includes(k.persoonId)) : shoots
  // Alles op locatie: de rijtijd vanaf Corda Campus (uit het geheugen van ag_reistijden). Wat nog nooit
  // berekend werd, staat in reisTeBerekenen: het scherm vraagt dat apart (reistijd.bereken) en ververst.
  const alle = [...items, ...meetings, ...eigenShoots, ...reeksen]
  const reis = await metReistijd(admin, alle).catch(() => ({ items: alle, teBerekenen: [] as string[] }))
  return { items: reis.items, ...(reis.teBerekenen.length ? { reisTeBerekenen: reis.teBerekenen } : {}), ...(team ? { bezet, beschikbaarheid } : {}) }
}

async function container(admin: Admin, k: Kijker, soort: string, id: string | null) {
  // All tasks: elke open taak (zonder subtaken) uit alles wat je ziet. Afgevinkte niet: dat zijn er
  // duizenden en die staan in Completed. Wie je ziet, beslist itemZichtbaar zoals overal.
  if (soort === 'alles') {
    const z = await laadZicht(admin, k)
    const ruw = await alleRijen<RuwItem>((a, b) => admin.from('ag_items').select(ITEM_VELDEN).is('verwijderd_op', null).is('parent_id', null).neq('status', 'klaar').not('lijst_id', 'is', null).order('id').range(a, b), 5000)
    return { items: await metToegewezen(admin, ruw, z, { subtaken: true }) }
  }
  if (!isUuid(id) || !['lijst', 'map', 'space'].includes(soort)) throw new Error('Ongeldige lijst')
  const z = await laadZicht(admin, k)
  let lijsten: string[] = []
  if (soort === 'lijst') lijsten = z.zichtbaar.lijsten.has(id) ? [id] : []
  if (soort === 'map') {
    const onder = new Set([id])
    for (let i = 0; i < 5; i++) for (const m of z.mappen) if (m.parent_id && onder.has(m.parent_id)) onder.add(m.id)
    lijsten = z.lijsten.filter((l) => l.map_id && onder.has(l.map_id) && z.zichtbaar.lijsten.has(l.id)).map((l) => l.id)
  }
  if (soort === 'space') lijsten = z.lijsten.filter((l) => l.space_id === id && z.zichtbaar.lijsten.has(l.id)).map((l) => l.id)
  if (!lijsten.length) return { items: [] }
  const ruw: RuwItem[] = []
  for (let i = 0; i < lijsten.length; i += 100) {
    ruw.push(...await alleRijen<RuwItem>((a, b) => admin.from('ag_items').select(ITEM_VELDEN).is('verwijderd_op', null).in('lijst_id', lijsten.slice(i, i + 100)).order('id').range(a, b)))
  }
  return { items: await metToegewezen(admin, ruw, z, { subtaken: true, bijlagen: ruw.length <= 3000 }) }
}

type DocPlek = { space_id: string | null; map_id: string | null; lijst_id: string | null; prive: boolean; eigenaar_id: string | null; kijkers: string[] | null; clickup_parent_id?: string | null }

async function eenItem(admin: Admin, k: Kijker, id: string) {
  if (!isUuid(id)) throw new Error('Onbekend item')
  // Alles wat niet van elkaar afhangt tegelijk: zicht, de taak, subtaken, bijlagen en docs.
  // Wat je niet mag zien, wordt daarna weggefilterd (bijlagen en docs enkel als je de taak ziet).
  const haalItem = async () => {
    const r = await admin.from('ag_items').select(`${ITEM_VELDEN}, beschrijving, beschrijving_json, velden, gemaakt_door, created_at, in_app_gewijzigd_op`).eq('id', id).maybeSingle()
    if (r.error && /beschrijving_json/.test(r.error.message)) return rijOfFout(await admin.from('ag_items').select(`${ITEM_VELDEN}, beschrijving, velden, gemaakt_door, created_at, in_app_gewijzigd_op`).eq('id', id).maybeSingle())
    return rijOfFout(r)
  }
  const [z, data, subs, bijlagen, docs, pipeline] = await Promise.all([
    laadZicht(admin, k),
    haalItem(),
    admin.from('ag_items').select(ITEM_VELDEN).eq('parent_id', id).is('verwijderd_op', null).order('created_at').limit(300),
    leesBijlagen(admin, id),
    admin.from('ag_docs').select('id, titel, updated_at, bijgewerkt_door, space_id, map_id, lijst_id, prive, eigenaar_id, kijkers').eq('item_id', id).is('verwijderd_op', null).order('created_at'),
    // Bij welke kaart in de Pipeline de taak hoort (enkel voor wie de Pipeline ziet en die kaart mag zien).
    magIk('opdrachten', 'bekijken').then(async (ja) => {
      if (!ja) return null
      const kaart = await kaartVanItem(admin, id)
      return kaart && (await magKaartZien(k.userId, kaart.id)) ? kaart : null
      // Niet gelezen = het veld blijft weg: anders biedt het venster een nieuwe kaart aan voor een taak die er al een heeft.
    }).catch(() => undefined),
  ])
  stopBijLeesfout(subs, bijlagen, docs)
  if (!data) throw new Error('Dit item bestaat niet meer.')
  const ouderId = (data as unknown as { parent_id?: string | null }).parent_id ?? null
  const [[item], subtaken, ouders] = await Promise.all([
    metToegewezen(admin, [data as unknown as RuwItem], z, { subtaken: true }),
    metToegewezen(admin, (subs.data ?? []) as unknown as RuwItem[], z),
    ouderId
      ? admin.from('ag_items').select(ITEM_VELDEN).eq('id', ouderId).maybeSingle().then(({ data: o }) => (o ? metToegewezen(admin, [o as unknown as RuwItem], z) : []))
      : Promise.resolve([] as Item[]),
  ])
  if (!item) throw new Error('Je kan dit item niet zien.')
  const ouder = ouders[0] ? { id: ouders[0].id, titel: ouders[0].titel } : null
  const extra = data as unknown as { gemaakt_door: string | null; created_at: string }
  // Een privé doc bij een taak: enkel voor wie het mag openen, ook de titel.
  const mijnDocs = ((docs.data ?? []) as (DocPlek & { id: string; titel: string; updated_at: string; bijgewerkt_door: string | null })[])
    .filter((d) => !d.prive || docZichtbaar(d, z)).map((d) => ({ id: d.id, titel: d.titel, updated_at: d.updated_at, bijgewerkt_door: d.bijgewerkt_door }))
  const opmaak = (data as unknown as { beschrijving_json?: DocNode | null }).beschrijving_json ?? null
  return { item, beschrijving_json: opmaak, subtaken, ouder, gemaakt_door: extra.gemaakt_door, gemaakt_op: extra.created_at, bijlagen: bijlagen.data ?? [], docs: mijnDocs, pipeline }
}

async function afgevinkt(admin: Admin, k: Kijker, persoon: string | null, na: string | null, zoek: string | null) {
  const t = (zoek ?? '').trim().replace(/[%_,()"\\]/g, ' ').slice(0, 80)
  const z = await laadZicht(admin, k)
  const uit: Item[] = []
  let cursor = isIso(na) ? new Date(na).toISOString() : null
  // Per 400 tot er 150 zichtbare zijn (de meeste mag je zien, dus meestal één ronde).
  for (let ronde = 0; ronde < 6 && uit.length < 150; ronde++) {
    let q = admin.from('ag_items').select(ITEM_VELDEN).is('verwijderd_op', null).eq('status', 'klaar').not('afgerond_op', 'is', null).order('afgerond_op', { ascending: false }).limit(400)
    if (cursor) q = q.lt('afgerond_op', cursor)
    if (t.length >= 2) q = q.ilike('titel', `%${t}%`)
    const rijen = await lijstOfFout(q) as unknown as RuwItem[]
    if (!rijen.length) break
    let items = await metToegewezen(admin, rijen, z)
    if (isUuid(persoon)) items = items.filter((i) => i.toegewezen.includes(persoon))
    uit.push(...items)
    cursor = rijen[rijen.length - 1].afgerond_op
    if (rijen.length < 400) { cursor = null; break }
  }
  return { items: uit.slice(0, 150), volgende: uit.length >= 150 ? uit[149].afgerond_op : cursor }
}

async function eenDoc(admin: Admin, k: Kijker, id: string) {
  if (!isUuid(id)) throw new Error('Onbekend document')
  const z = await laadZicht(admin, k)
  const { data, error: leesFout } = await admin.from('ag_docs').select('id, titel, inhoud, inhoud_json, space_id, map_id, lijst_id, item_id, prive, eigenaar_id, kijkers, clickup_parent_id, bijgewerkt_door, updated_at, created_at, verwijderd_op').eq('id', id).maybeSingle()
  nietTeLezen(leesFout)
  if (!data || !(await zichtbareDocs(admin, [data], z)).length) throw new Error('Dit document bestaat niet of je kan het niet zien.')
  return { doc: data }
}

/** Een afbeelding in een document: enkel voor wie het document ziet, via een link van een uur. */
async function docBeeldOpenen(admin: Admin, k: Kijker, pad: string) {
  const m = pad.match(BEELD_PAD)
  if (!m) return fout('Onbekende afbeelding', 404)
  const { data: d, error: dFout } = await admin.from('ag_docs').select('id, space_id, map_id, lijst_id, item_id, prive, eigenaar_id, kijkers, clickup_parent_id').eq('id', m[1]).maybeSingle()
  nietTeLezen(dFout)
  const z = await laadZicht(admin, k)
  if (!d || !(await zichtbareDocs(admin, [d], z)).length) return fout('Geen toegang', 403)
  const { data, error } = await admin.storage.from(BIJLAGE_BUCKET).createSignedUrl(`docs/${pad}`, 3600)
  if (error || !data?.signedUrl) return fout('De afbeelding kon niet geladen worden.', 404)
  const r = NextResponse.redirect(data.signedUrl)
  r.headers.set('Cache-Control', 'private, max-age=3000')
  return r
}

/** Een bijlage bekijken of downloaden: een kortlevende link, enkel voor wie de taak ziet. */
async function bijlageOpenen(admin: Admin, k: Kijker, id: string) {
  if (!isUuid(id)) return fout('Onbekende bijlage')
  const { data: b, error: bFout } = await admin.from('ag_bijlagen').select('*').eq('id', id).is('verwijderd_op', null).maybeSingle()
  nietTeLezen(bFout)
  if (!b) return fout('Deze bijlage bestaat niet meer.', 404)
  const z = await laadZicht(admin, k)
  await zichtbaarItem(admin, z, b.item_id)
  // Een link: nog eens nagekeken (enkel http(s)) en dan erheen.
  if (!b.pad) {
    const url = leesLink(b.url)
    return url ? NextResponse.redirect(url) : fout('Deze link is niet geldig.', 400)
  }
  const { data, error } = await admin.storage.from(BIJLAGE_BUCKET).createSignedUrl(b.pad, 120, { download: false })
  if (error || !data?.signedUrl) return fout('De bijlage kon niet geopend worden.', 500)
  return NextResponse.redirect(data.signedUrl)
}

async function prullenbak(admin: Admin, k: Kijker) {
  const z = await laadZicht(admin, k, { metVerwijderd: true })
  type MetV = { id: string; naam: string; verwijderd_op: string | null; verwijderd_door: string | null }
  const weg = <T extends MetV>(l: T[], zicht: Set<string>) => l.filter((x) => x.verwijderd_op && zicht.has(x.id)).map((x) => ({ id: x.id, naam: x.naam, verwijderd_op: x.verwijderd_op, verwijderd_door: x.verwijderd_door }))
  const spaces = weg(z.spaces as unknown as MetV[], z.zichtbaar.spaces)
  const mappen = weg(z.mappen as unknown as MetV[], z.zichtbaar.mappen)
  const lijsten = weg(z.lijsten as unknown as MetV[], z.zichtbaar.lijsten)
  const [it, dc, bs] = await Promise.all([
    admin.from('ag_items').select(`${ITEM_VELDEN}, verwijderd_op, verwijderd_door`).not('verwijderd_op', 'is', null).order('verwijderd_op', { ascending: false }).limit(500),
    admin.from('ag_docs').select('id, titel, space_id, map_id, lijst_id, item_id, prive, eigenaar_id, kijkers, clickup_parent_id, verwijderd_op, verwijderd_door').not('verwijderd_op', 'is', null).order('verwijderd_op', { ascending: false }).limit(300),
    admin.from('ag_bestanden').select('id, naam, space_id, map_id, lijst_id, verwijderd_op, verwijderd_door').not('verwijderd_op', 'is', null).order('verwijderd_op', { ascending: false }).limit(300),
  ])
  stopBijLeesfout(it, dc, bs)
  const ruw = (it.data ?? []) as unknown as (RuwItem & { verwijderd_door: string | null })[]
  const [zichtbaar, mijnDocs] = await Promise.all([
    metToegewezen(admin, ruw, z),
    zichtbareDocs(admin, (dc.data ?? []) as (DocPlek & { id: string; titel: string; item_id: string | null; verwijderd_op: string; verwijderd_door: string | null })[], z),
  ])
  const per = new Map(ruw.map((r) => [r.id, r]))
  return {
    spaces, mappen, lijsten,
    items: zichtbaar.map((i) => ({ id: i.id, titel: i.titel, soort: i.soort, lijst_id: i.lijst_id, verwijderd_op: per.get(i.id)?.verwijderd_op ?? null, verwijderd_door: per.get(i.id)?.verwijderd_door ?? null })),
    docs: mijnDocs.map((d) => ({ id: d.id, titel: d.titel, verwijderd_op: d.verwijderd_op, verwijderd_door: d.verwijderd_door })),
    bestanden: bs.error ? [] : ((bs.data ?? []) as { id: string; naam: string; space_id: string | null; map_id: string | null; lijst_id: string | null; verwijderd_op: string; verwijderd_door: string | null }[])
      .filter((f) => bestandZichtbaar(f, z)).map((f) => ({ id: f.id, naam: f.naam, verwijderd_op: f.verwijderd_op, verwijderd_door: f.verwijderd_door })),
  }
}

async function mailVoorstellen(admin: Admin, k: Kijker) {
  if (!k.isAdmin) return { voorstellen: [] }
  const voorstellen = await lijstOfFout(admin.from('ag_mail_voorstellen')
    .select('id, mailbox, van, van_naam, onderwerp, ontvangen_op, titel, start_op, eind_op, locatie, meet_url, platform, deelnemers, organisator, beschrijving, bron, status, item_id, geannuleerd, vervangt_item_id, beslist_door, beslist_op')
    .or(`status.eq.voorstel,beslist_op.gte."${new Date(Date.now() - 14 * 86_400_000).toISOString()}"`)
    .order('start_op', { ascending: true }).limit(200))
  return { voorstellen }
}

async function zoek(admin: Admin, k: Kijker, tekst: string) {
  const t = tekst.trim().replace(/[%_,()"\\]/g, ' ').slice(0, 80)
  if (t.length < 2) return { items: [] }
  const z = await laadZicht(admin, k)
  const rijen = await lijstOfFout(admin.from('ag_items').select(ITEM_VELDEN).is('verwijderd_op', null).ilike('titel', `%${t}%`).order('eind_op', { ascending: false, nullsFirst: false }).limit(120))
  return { items: (await metToegewezen(admin, rijen as unknown as RuwItem[], z)).slice(0, 50) }
}

// ── POST ────────────────────────────────────────────────────────────────────

const ACTIE_RECHT: Record<string, Actie> = {
  'item.nieuw': 'toevoegen', 'item.wijzig': 'aanpassen', 'item.verplaats': 'aanpassen', 'item.verwijder': 'verwijderen', 'item.herstel': 'verwijderen',
  'container.nieuw': 'toevoegen', 'container.wijzig': 'aanpassen', 'container.verwijder': 'verwijderen', 'container.herstel': 'verwijderen',
  'doc.nieuw': 'toevoegen', 'doc.wijzig': 'aanpassen', 'doc.beeld': 'aanpassen', 'doc.verwijder': 'verwijderen', 'doc.herstel': 'verwijderen',
  'label.bewaar': 'instellingen', 'label.verwijder': 'instellingen', 'klantkleur': 'instellingen',
  'delen': 'bekijken', 'clickup.koppel': 'bekijken', 'clickup.ontkoppel': 'bekijken', 'clickup.nu': 'bekijken',
  'mail.plan': 'toevoegen', 'mail.negeer': 'bekijken', 'mail.terug': 'bekijken',
  'bijlage.upload': 'aanpassen', 'bijlage.bewaar': 'aanpassen', 'bijlage.verwijder': 'aanpassen', 'bijlage.link': 'aanpassen',
  // Bestanden in een space, map of lijst (5 dec 2026): opladen = toevoegen, weghalen zoals een doc.
  'bestand.upload': 'toevoegen', 'bestand.bewaar': 'toevoegen', 'bestand.link': 'toevoegen', 'bestand.wijzig': 'aanpassen', 'bestand.verwijder': 'verwijderen', 'bestand.herstel': 'verwijderen',
  'inspreek.lees': 'toevoegen',
  'meeting.klaar': 'aanpassen',
  // Shoots uit de Shoot planner (3 dec 2026): afvinken en wie erbij is, zoals bij een meeting.
  'shoot.klaar': 'aanpassen', 'shoot.wie': 'aanpassen', 'shoot.lijst': 'aanpassen',
  // "Dit heb ik nog nodig" op een taak waar je op staat (2 dec 2026): enkel lezen-recht nodig.
  'item.nodig': 'bekijken',
  // Een taak dupliceren (6 dec 2026) = een nieuwe taak toevoegen.
  'item.dupliceer': 'toevoegen',
  // Agenda → Pipeline (4 dec 2026): de taak moet je zien; het recht op de Pipeline controleert pipelineKoppel.
  'pipeline.koppel': 'bekijken',
  // Reistijd (6 dec 2026): de adressen die de agenda nog niet kent uitrekenen (enkel adressen, hoogstens 12).
  'reistijd.bereken': 'bekijken',
}

export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
  const actie = String(b.actie ?? '')
  const recht = ACTIE_RECHT[actie]
  if (!recht) return fout('Onbekende actie')
  const c = await toegang(recht)
  if (c instanceof NextResponse) return c
  try {
    if (actie.startsWith('item.')) return NextResponse.json(await itemActie(c, actie, b))
    if (actie.startsWith('container.')) return NextResponse.json(await containerActie(c, actie, b))
    if (actie.startsWith('doc.')) return NextResponse.json(await docActie(c, actie, b))
    if (actie.startsWith('label.') || actie === 'klantkleur') return NextResponse.json(await instellingActie(c, actie, b))
    if (actie === 'delen') return NextResponse.json(await delen(c, b))
    if (actie.startsWith('clickup.')) return NextResponse.json(await clickupActie(c, actie, b))
    if (actie.startsWith('mail.')) return NextResponse.json(await mailActie(c, actie, b))
    if (actie.startsWith('bijlage.')) return NextResponse.json(await bijlageActie(c, actie, b))
    if (actie.startsWith('bestand.')) return NextResponse.json(await bestandActie(c, actie, b))
    if (actie === 'inspreek.lees') return NextResponse.json(await inspreekLees(c, b))
    if (actie === 'meeting.klaar') return NextResponse.json(await meetingKlaar(c, b))
    if (actie === 'shoot.klaar' || actie === 'shoot.wie' || actie === 'shoot.lijst') return NextResponse.json(await shootActie(c, actie, b))
    if (actie === 'pipeline.koppel') return await pipelineKoppel(c, b)
    if (actie === 'reistijd.bereken') {
      const adressen = (Array.isArray(b.adressen) ? b.adressen : []).filter((a): a is string => typeof a === 'string').slice(0, 20)
      return NextResponse.json(await berekenReistijden(c.admin, adressen))
    }
    return fout('Onbekende actie')
  } catch (e) {
    const m = safeMessage(e, `agenda.${actie}`)
    return fout(m, m.startsWith('Conflict:') ? 409 : 400)
  }
}

async function zichtbaarItem(admin: Admin, z: Zicht, id: unknown, metVerwijderd = false): Promise<RuwItem> {
  if (!isUuid(id)) throw new Error('Onbekend item')
  let q = admin.from('ag_items').select(`${ITEM_VELDEN}, verwijderd_op`).eq('id', id)
  if (!metVerwijderd) q = q.is('verwijderd_op', null)
  const { data, error: leesFout } = await q.maybeSingle()
  nietTeLezen(leesFout)
  if (!data) throw new Error('Dit item bestaat niet meer.')
  const r = data as unknown as RuwItem
  const tw = await lijstOfFout(admin.from('ag_toegewezen').select('persoon_id').eq('item_id', id))
  if (!itemZichtbaar(r, (tw as { persoon_id: string }[]).map((x) => x.persoon_id), z)) throw new Error('Je kan dit item niet zien.')
  return r
}

/** Enkel personen die bestaan. Lukt het lezen niet, dan een fout (nooit "niemand"). */
async function geldigePersonen(admin: Admin, ids: string[]): Promise<string[]> {
  if (!ids.length) return []
  const { data, error } = await admin.from('ag_personen').select('id').in('id', ids)
  if (error) throw new Error('De personen konden niet gelezen worden. Probeer het opnieuw.')
  return ((data ?? []) as { id: string }[]).map((p) => p.id)
}

/** Wie erop staat. Eerst erbij, dan pas eraf: gaat er iets mis, dan staat er nooit niemand meer op. */
async function zetToegewezen(admin: Admin, itemId: string, personen: string[]) {
  const ids = await geldigePersonen(admin, personen)
  const bij = ids.length ? (await admin.from('ag_toegewezen').upsert(ids.map((p) => ({ item_id: itemId, persoon_id: p })), { onConflict: 'item_id,persoon_id', ignoreDuplicates: true })).error : null
  const weg = admin.from('ag_toegewezen').delete().eq('item_id', itemId)
  const af = bij ? null : (await (ids.length ? weg.not('persoon_id', 'in', `(${ids.join(',')})`) : weg)).error
  if (bij || af) throw new Error('Wie erop staat kon niet bewaard worden. Probeer het opnieuw.')
}

/** Bij een nieuw item, dat al bewaard is: nog één keer proberen en het anders zeggen (geen fout, dat zou een tweede taak geven). */
async function wijsNieuweToe(admin: Admin, itemId: string, personen: string[]): Promise<{ waarschuwing?: string }> {
  for (let i = 0; i < 2; i++) {
    try { await zetToegewezen(admin, itemId, personen); return {} } catch (e) { console.error('[agenda:toewijzen]', e instanceof Error ? e.message : e) }
  }
  return { waarschuwing: 'Het staat in de agenda, maar wie erop staat kon niet bewaard worden. Open het en kies de personen opnieuw.' }
}

async function itemActie(c: Ctx, actie: string, b: Record<string, unknown>) {
  const { admin, k } = c
  const z = await laadZicht(admin, k)
  // Meerdere items in één keer naar een andere dag (Naar vandaag en Ongedaan maken).
  // Enkel de datums; wat je niet ziet of niet meer bestaat, slaat de server over.
  if (actie === 'item.verplaats') {
    const lijst = Array.isArray(b.wijzigingen) ? (b.wijzigingen as Record<string, unknown>[]).filter((w) => w && isUuid(w.id)) : []
    if (!lijst.length) throw new Error('Niets om te verplaatsen.')
    if (lijst.length > MAX_VERPLAATS) throw new Error(`Hoogstens ${MAX_VERPLAATS} taken tegelijk.`)
    const ids = [...new Set(lijst.map((w) => w.id as string))]
    const [rijen, tw] = await Promise.all([
      lijstOfFout(admin.from('ag_items').select(ITEM_VELDEN).in('id', ids).is('verwijderd_op', null)),
      lijstOfFout(admin.from('ag_toegewezen').select('item_id, persoon_id').in('item_id', ids)),
    ])
    const wie = new Map<string, string[]>()
    for (const t of tw as { item_id: string; persoon_id: string }[]) wie.set(t.item_id, [...(wie.get(t.item_id) ?? []), t.persoon_id])
    const mag = new Set((rijen as unknown as RuwItem[]).filter((r) => itemZichtbaar(r, wie.get(r.id) ?? [], z)).map((r) => r.id))
    const updates: { id: string; velden: Record<string, unknown> }[] = []
    for (const w of lijst) {
      if (!mag.has(w.id as string)) continue
      const datums = Object.fromEntries((['start_op', 'eind_op', 'heel_dag', 'deadline_op'] as const).filter((x) => x in w).map((x) => [x, w[x]]))
      const { velden, fout: f } = controleerItem(datums, false)
      if (f) throw new Error(f)
      updates.push({ id: w.id as string, velden })
    }
    let verplaatst = 0
    for (let n = 0; n < updates.length; n += 10) {
      const res = await Promise.all(updates.slice(n, n + 10).map((u) => admin.from('ag_items').update({ ...u.velden, in_app_gewijzigd_op: nu(), updated_at: nu() }).eq('id', u.id)))
      verplaatst += res.filter((r) => !r.error).length
    }
    return { ok: true, verplaatst, overgeslagen: lijst.length - verplaatst }
  }
  if (actie === 'item.nieuw' || actie === 'item.wijzig') {
    const nieuw = actie === 'item.nieuw'
    const { velden, toegewezen, fout: f } = controleerItem(b, nieuw)
    if (f) throw new Error(f)
    if (typeof velden.lijst_id === 'string' && !z.zichtbaar.lijsten.has(velden.lijst_id)) throw new Error('Die lijst bestaat niet of je kan ze niet zien.')
    if (typeof velden.parent_id === 'string') await zichtbaarItem(admin, z, velden.parent_id)
    if ('status' in velden) {
      velden.afgerond_op = velden.status === 'klaar' ? nu() : null
      velden.afgerond_door = velden.status === 'klaar' ? k.naam : null
    }
    if (nieuw) {
      const rij = {
        ...velden, eigenaar_id: k.persoonId, gemaakt_door: k.naam, in_app_gewijzigd_op: nu(),
        heel_dag: velden.heel_dag ?? false, labels: velden.labels ?? [],
      }
      let { data, error } = await admin.from('ag_items').insert(rij).select('id').single()
      // Vóór de migratie: zonder de opmaak (de tekst staat er wel).
      if (error && /beschrijving_json/.test(error.message)) { delete (rij as Record<string, unknown>).beschrijving_json; ({ data, error } = await admin.from('ag_items').insert(rij).select('id').single()) }
      if (error || !data) throw new Error(error?.message ?? 'Bewaren mislukt')
      return { ok: true, id: data.id, ...(await wijsNieuweToe(admin, data.id, toegewezen ?? [k.persoonId])) }
    }
    const bestaand = await zichtbaarItem(admin, z, b.id)
    // Wie het tegelijk aanpaste, wint niet stil: met `versie` (updated_at zoals gezien) controleren we.
    if (typeof b.versie === 'string' && bestaand.updated_at && Date.parse(b.versie) !== Date.parse(bestaand.updated_at)) throw new Error('Conflict: iemand anders paste dit item intussen aan. Herlaad en probeer opnieuw.')
    if ('status' in velden && velden.status === bestaand.status) { delete velden.afgerond_op; delete velden.afgerond_door }
    // Tekst aangepast buiten de editor (bv. een notitie bij Dag afsluiten): kwam er enkel iets
    // onderaan bij, dan komt dat ook onder de opmaak; anders geldt de nieuwe tekst.
    if ('beschrijving' in velden && !('beschrijving_json' in velden)) {
      const { data: oud, error: e0 } = await admin.from('ag_items').select('beschrijving, beschrijving_json').eq('id', bestaand.id).maybeSingle()
      // Niet gelezen = niets bewaren: anders staat de nieuwe tekst niet in de opmaak, en die toont het taakvenster.
      if (e0 && !/beschrijving_json/.test(e0.message)) throw new Error('De taak kon niet gelezen worden. Probeer het opnieuw.')
      const r = oud as { beschrijving: string | null; beschrijving_json: DocNode | null } | null
      if (r?.beschrijving_json) velden.beschrijving_json = vulDocAan(r.beschrijving_json, r.beschrijving, velden.beschrijving as string | null)
    }
    // De beschrijving bewaart vanzelf terwijl je typt. Staat er intussen een andere tekst dan het venster kent (een collega,
    // "Nog nodig", de app zelf), dan overschrijven we die niet. Een andere datum of status is geen conflict.
    let gelezen: string | null = null
    if (Array.isArray(b.beschrijving_gezien) && 'beschrijving_json' in velden) {
      const nuTekst = rijOfFout<{ beschrijving: string | null; updated_at: string } | null>(await admin.from('ag_items').select('beschrijving, updated_at').eq('id', bestaand.id).maybeSingle())
      if (!nuTekst) throw new Error('Dit item bestaat niet meer.')
      const kaal = (x: unknown) => String(x ?? '').trim()
      if (![...b.beschrijving_gezien.slice(0, 5), velden.beschrijving].some((x) => kaal(x) === kaal(nuTekst.beschrijving))) throw new Error('Conflict: iemand anders paste deze beschrijving intussen aan.')
      gelezen = nuTekst.updated_at
    }
    // Eerst wie erop staat: lukt dat niet, dan is er niets bewaard en probeer je gewoon opnieuw.
    if (toegewezen) await zetToegewezen(admin, bestaand.id, toegewezen)
    // Boekhouding & Fiscaal (20 dec 2026): afgevinkt of terug open in de agenda = de fiscale status volgt. Ook die gaat
    // eerst: anders is de taak hier af en staat ze daar nog open zonder dat iemand het weet.
    const andereStatus = 'status' in velden && velden.status !== bestaand.status
    if (andereStatus) await naAgendaStatus(admin, bestaand.id, velden.status === 'klaar', k.naam)
    const wijziging = { ...velden, in_app_gewijzigd_op: nu(), updated_at: nu() }
    const schrijf = () => { const q = admin.from('ag_items').update(wijziging).eq('id', bestaand.id); return (gelezen ? q.eq('updated_at', gelezen) : q).select('updated_at').single() }
    let { data: upd, error } = await schrijf()
    if (error && /beschrijving_json/.test(error.message)) { delete (wijziging as Record<string, unknown>).beschrijving_json; ({ data: upd, error } = await schrijf()) }
    if (error) throw new Error(error.message)
    // Terug open = ook weer open op de pipelinekaart, bij de deal en in Taken.
    if (andereStatus && velden.status !== 'klaar') await heropenKoppeling(admin, bestaand.id).catch((e) => console.error('[agenda:heropenen]', e))
    return { ok: true, id: bestaand.id, versie: upd?.updated_at ?? null, ...('beschrijving' in velden ? { beschrijving: velden.beschrijving } : {}) }
  }
  if (actie === 'item.dupliceer') {
    // Een kopie van de taak (6 dec 2026): zelfde titel, beschrijving, datums, lijst, klant, labels,
    // wie, herhaling, bestanden en links, docs en open subtaken. Altijd open, zonder ClickUp-id,
    // zonder koppeling met de Pipeline of een reeks. Het origineel blijft zoals het was.
    const r = await zichtbaarItem(admin, z, b.id)
    const { data: vol, error: e1 } = await admin.from('ag_items').select('*').eq('id', r.id).maybeSingle()
    if (e1 || !vol) throw new Error('Dit item bestaat niet meer.')
    const o = vol as Record<string, unknown>
    const KOPIE = ['soort', 'titel', 'beschrijving', 'beschrijving_json', 'urgent', 'prioriteit', 'start_op', 'eind_op', 'deadline_op', 'heel_dag', 'lijst_id', 'client_id', 'labels', 'kleur', 'locatie', 'meet_url', 'prive', 'herhaling']
    const kopieVan = (x: Record<string, unknown>, extra: Record<string, unknown>) => {
      const rij: Record<string, unknown> = {}
      for (const v of KOPIE) if (v in x) rij[v] = x[v]
      // Enkel eigen velden (ClickUp-velden, notities); niet wat bij het origineel hoort (sync, "nodig").
      const velden = x.velden && typeof x.velden === 'object' ? { ...(x.velden as Record<string, unknown>) } : null
      if (velden) { delete velden.content_sync; delete velden.nodig; rij.velden = velden }
      return { ...rij, ...extra, status: 'open', labels: Array.isArray(x.labels) ? x.labels : [], eigenaar_id: k.persoonId, gemaakt_door: k.naam, in_app_gewijzigd_op: nu() }
    }
    const voeg = async (rij: Record<string, unknown>) => {
      let { data, error } = await admin.from('ag_items').insert(rij).select('id').single()
      if (error && /beschrijving_json|herhaling/.test(error.message)) { delete rij.beschrijving_json; delete rij.herhaling; ({ data, error } = await admin.from('ag_items').insert(rij).select('id').single()) }
      if (error || !data) throw new Error(error?.message ?? 'Dupliceren mislukt')
      return data.id as string
    }
    const gelezen = await Promise.all([
      admin.from('ag_toegewezen').select('persoon_id').eq('item_id', r.id),
      admin.from('ag_items').select('*').eq('parent_id', r.id).is('verwijderd_op', null).neq('status', 'klaar').order('created_at').limit(100),
      admin.from('ag_bijlagen').select('*').eq('item_id', r.id).is('verwijderd_op', null),
      admin.from('ag_docs').select('titel, inhoud, inhoud_json, space_id, map_id, lijst_id, prive, kijkers, eigenaar_id, clickup_parent_id').eq('item_id', r.id).is('verwijderd_op', null),
    ])
    stopBijLeesfout(...gelezen)
    const [{ data: tw }, { data: subs }, bijl, { data: docs }] = gelezen
    // Enkel wat je zelf mag zien: een privé subtaak of doc van een collega gaat niet mee in jouw kopie.
    const mijnSubs = new Map((await metToegewezen(admin, (subs ?? []) as unknown as RuwItem[], z)).map((s) => [s.id, s.toegewezen]))
    const nieuwId = await voeg(kopieVan(o, { parent_id: o.parent_id ?? null }))
    // Loopt het kopiëren halfweg mis, dan gaat de halve kopie (met haar subtaken) naar de prullenbak en hoor je het.
    const halveKopieWeg = (e: unknown): Promise<never> => Promise.all(['parent_id', 'id'].map((kol) =>
      admin.from('ag_items').update({ verwijderd_op: nu(), verwijderd_door: k.naam }).eq(kol, nieuwId))).then(() => { throw e })
    const wie = ((tw ?? []) as { persoon_id: string }[]).map((x) => x.persoon_id)
    if (wie.length) await bewaard(admin.from('ag_toegewezen').insert(wie.map((p) => ({ item_id: nieuwId, persoon_id: p })))).catch(halveKopieWeg)
    // Bestanden en links: dezelfde bestanden in de opslag (weghalen haalt enkel de rij weg, nooit het bestand).
    const bijlagen = ((bijl.data ?? []) as Record<string, unknown>[]).map(({ id: _i, item_id: _t, created_at: _c, verwijderd_op: _v, verwijderd_door: _d, ...x }) => { void _i; void _t; void _c; void _v; void _d; return { ...x, item_id: nieuwId } })
    if (bijlagen.length) await bewaard(admin.from('ag_bijlagen').insert(bijlagen)).catch(halveKopieWeg)
    const nieuweDocs = ((docs ?? []) as (DocPlek & Record<string, unknown>)[]).filter((d) => !d.prive || docZichtbaar(d, z))
      .map(({ clickup_parent_id: _p, ...d }) => ({ ...d, item_id: nieuwId, eigenaar_id: k.persoonId, bijgewerkt_door: k.naam }))
    if (nieuweDocs.length) await bewaard(admin.from('ag_docs').insert(nieuweDocs)).catch(halveKopieWeg)
    let subtaken = 0
    for (const sub of ((subs ?? []) as Record<string, unknown>[]).filter((s) => mijnSubs.has(s.id as string))) {
      const id = await voeg(kopieVan(sub, { parent_id: nieuwId })).catch(halveKopieWeg)
      subtaken++
      const sw = mijnSubs.get(sub.id as string) ?? []
      if (sw.length) await bewaard(admin.from('ag_toegewezen').insert(sw.map((p) => ({ item_id: id, persoon_id: p })))).catch(halveKopieWeg)
    }
    return { ok: true, id: nieuwId, subtaken, bijlagen: bijlagen.length + nieuweDocs.length }
  }
  if (actie === 'item.nodig') {
    // Wat je nog nodig hebt (bv. een login, een document): onderaan de beschrijving en in velden.nodig,
    // zodat wie de taak gaf een melding krijgt. De taak zelf blijft open.
    const r = await zichtbaarItem(admin, z, b.id)
    const tekst = String(b.tekst ?? '').replace(/\s+\n/g, '\n').trim().slice(0, 1000)
    if (!tekst) throw new Error('Schrijf wat je nog nodig hebt.')
    const { data: oud, error: leesFout } = await admin.from('ag_items').select('beschrijving, beschrijving_json, velden').eq('id', r.id).maybeSingle()
    // Niet gelezen = niets schrijven: anders bleef van de beschrijving en de velden enkel deze regel over.
    if (leesFout || !oud) throw new Error('De taak kon niet gelezen worden. Probeer het opnieuw.')
    const o = oud as { beschrijving?: string | null; beschrijving_json?: DocNode | null; velden?: Record<string, unknown> | null }
    const beschrijving = nodigErbij(o.beschrijving ?? null, tekst, k.naam)
    const patch: Record<string, unknown> = { beschrijving, velden: { ...(o.velden ?? {}), nodig: { tekst, door: k.naam, op: nu() } }, in_app_gewijzigd_op: nu(), updated_at: nu() }
    if (o.beschrijving_json) patch.beschrijving_json = vulDocAan(o.beschrijving_json, o.beschrijving ?? null, beschrijving)
    let { error } = await admin.from('ag_items').update(patch).eq('id', r.id)
    if (error && /beschrijving_json/.test(error.message)) { delete patch.beschrijving_json; ({ error } = await admin.from('ag_items').update(patch).eq('id', r.id)) }
    if (error) throw new Error(error.message)
    return { ok: true }
  }
  if (actie === 'item.verwijder') {
    const r = await zichtbaarItem(admin, z, b.id)
    await bewaard(admin.from('ag_items').update({ verwijderd_op: nu(), verwijderd_door: k.naam, in_app_gewijzigd_op: nu() }).eq('id', r.id))
    return { ok: true }
  }
  if (actie === 'item.herstel') {
    const r = await zichtbaarItem(admin, z, b.id, true)
    const { error } = await admin.from('ag_items').update({ verwijderd_op: null, verwijderd_door: null, in_app_gewijzigd_op: nu() }).eq('id', r.id)
    // Een taak die de app zelf zette (facturen, akkoorden, fiscaal) kwam er intussen opnieuw.
    if (error) throw new Error(error.code === '23505' ? 'Hiervoor staat er al een nieuwe taak in de agenda.' : error.message)
    return { ok: true }
  }
  throw new Error('Onbekende actie')
}

const TABEL = { space: 'ag_spaces', map: 'ag_mappen', lijst: 'ag_lijsten' } as const
type Soort = keyof typeof TABEL

async function containerActie(c: Ctx, actie: string, b: Record<string, unknown>) {
  const { admin, k } = c
  const soort = String(b.soort ?? '') as Soort
  if (!(soort in TABEL)) throw new Error('Onbekende soort')
  const z = await laadZicht(admin, k, { metVerwijderd: actie === 'container.herstel' })
  const zicht = soort === 'space' ? z.zichtbaar.spaces : soort === 'map' ? z.zichtbaar.mappen : z.zichtbaar.lijsten
  const naam = typeof b.naam === 'string' ? b.naam.trim().slice(0, 200) : ''
  // Zonder leden ziet iedereen het. Daarom bij privé eerst de leden erbij en dan pas de rest eraf,
  // en bij "voor iedereen" pas als allerlaatste: valt er iets uit, dan staat er nooit iets privé open.
  const zetLeden = async (id: string, leden: string[]) => {
    const stap = async (q: PromiseLike<{ error: unknown }>) => { if ((await q).error) throw new Error('Wie dit ziet kon niet bewaard worden. Probeer het opnieuw.') }
    const rest = () => admin.from('ag_leden').delete().eq('soort', soort).eq('doel_id', id)
    if (!leden.length) {
      await stap(admin.from(TABEL[soort]).update({ prive: false }).eq('id', id))
      return stap(rest())
    }
    const ids = await geldigePersonen(admin, leden.slice(0, 30))
    if (!ids.length) throw new Error('Kies wie dit mag zien.')
    await stap(admin.from('ag_leden').upsert(ids.map((p) => ({ soort, doel_id: id, persoon_id: p })), { onConflict: 'soort,doel_id,persoon_id', ignoreDuplicates: true }))
    await stap(rest().not('persoon_id', 'in', `(${ids.join(',')})`))
    await stap(admin.from(TABEL[soort]).update({ prive: true }).eq('id', id))
  }
  const verantwoordelijke = soort === 'space' && 'verantwoordelijke_id' in b ? (isUuid(b.verantwoordelijke_id) ? b.verantwoordelijke_id : null) : undefined
  const leden = Array.isArray(b.leden) ? (b.leden as unknown[]).filter(isUuid) : []
  if (actie === 'container.nieuw') {
    if (!naam) throw new Error('Geef een naam.')
    const rij: Record<string, unknown> = { naam, kleur: isKleur(b.kleur) ? b.kleur : null, volgorde: Date.now() / 1e10 + 1000, ...(verantwoordelijke !== undefined ? { verantwoordelijke_id: verantwoordelijke } : {}) }
    if (soort !== 'space') {
      if (!isUuid(b.space_id) || !z.zichtbaar.spaces.has(b.space_id)) throw new Error('Kies een space.')
      rij.space_id = b.space_id
      if (soort === 'map' && isUuid(b.parent_id)) { if (!z.zichtbaar.mappen.has(b.parent_id)) throw new Error('Onbekende map.'); rij.parent_id = b.parent_id }
      if (soort === 'lijst' && isUuid(b.map_id)) { if (!z.zichtbaar.mappen.has(b.map_id)) throw new Error('Onbekende map.'); rij.map_id = b.map_id }
      if (isUuid(b.client_id)) rij.client_id = b.client_id
    }
    const { data, error } = await admin.from(TABEL[soort]).insert(rij).select('id').single()
    if (error || !data) throw new Error(error?.message ?? 'Bewaren mislukt')
    // Privé: ik, de verantwoordelijke en wie erbij gekozen werd.
    if (b.prive === true) await zetLeden(data.id, [...new Set([k.persoonId, ...leden, ...(verantwoordelijke ? [verantwoordelijke] : [])])])
    return { ok: true, id: data.id }
  }
  if (!isUuid(b.id) || !zicht.has(b.id)) throw new Error('Die bestaat niet of je kan ze niet zien.')
  const id = b.id
  // Alles nakijken voor er iets geschreven wordt. Komt mee wie hem ziet, dan telt enkel een echte wijziging. `gezien` = wie het
  // venster toonde: wie een collega intussen toevoegde of weghaalde, blijft zo.
  const wat = actie === 'container.wijzig' ? 'wijzig' as const : actie === 'container.verwijder' ? 'verwijder' as const : 'herstel' as const
  const ledenNu = z.leden.get(`${soort}:${id}`) ?? []
  const gekozen = Array.isArray(b.gezien) && ledenNu.length ? samenIds(ledenNu, b.gezien.filter(isUuid), leden) : leden
  const wie = wat === 'wijzig' && 'prive' in b ? nieuweLeden(z, soort, id, b.prive === true, gekozen) : undefined
  const sluitAf = soort !== 'space' && !k.isAdmin && !!wie?.leden.length && !ledenNu.length
  const verplaatst = wat === 'wijzig' && soort !== 'space' && ('map_id' in b || 'space_id' in b || 'parent_id' in b)
  const doelMap = soort === 'map' ? b.parent_id : b.map_id
  const naarPrive = verplaatst && !k.isAdmin && gaatNaarPrive(z, soort, id, isUuid(doelMap) ? { map_id: doelMap } : { space_id: isUuid(b.space_id) ? b.space_id : null })
  const reden = redenContainerNiet(z, k, soort, id, { wat, leden: wie, werkVanAnderen: (sluitAf || naarPrive) && await werkVanAnderen(admin, z, soort, id), verantwoordelijke, verplaatst, naarPrive })
  if (reden) throw new Error(reden)
  if (actie === 'container.wijzig') {
    const upd: Record<string, unknown> = { updated_at: nu() }
    if ('naam' in b) { if (!naam) throw new Error('Geef een naam.'); upd.naam = naam }
    if ('kleur' in b) upd.kleur = isKleur(b.kleur) ? b.kleur : null
    if ('client_id' in b && soort !== 'space') upd.client_id = isUuid(b.client_id) ? b.client_id : null
    // Bedrijf van een map (en alles eronder): NextGenMedia, NextGenSolutions, algemeen of leeg = vanzelf.
    if ('bedrijf' in b && soort === 'map') upd.bedrijf = ['nextgenmedia', 'nextgensolutions', 'algemeen'].includes(String(b.bedrijf)) ? String(b.bedrijf) : null
    if (verantwoordelijke !== undefined) upd.verantwoordelijke_id = verantwoordelijke
    // Verplaatsen (slepen in de boom). De ClickUp-import zet het daarna niet terug (`plaats_vast`).
    if (soort === 'lijst' && ('map_id' in b || 'space_id' in b)) {
      if (isUuid(b.map_id)) {
        const m = z.mappen.find((x) => x.id === b.map_id)
        if (!m || !z.zichtbaar.mappen.has(m.id)) throw new Error('Onbekende map.')
        upd.map_id = m.id; upd.space_id = m.space_id
      } else if (isUuid(b.space_id)) {
        if (!z.zichtbaar.spaces.has(b.space_id)) throw new Error('Onbekende space.')
        upd.map_id = null; upd.space_id = b.space_id
      }
      upd.plaats_vast = true
    }
    if (soort === 'map' && ('parent_id' in b || 'space_id' in b)) {
      const onder = mappenOnder(z, id)
      let spaceId: string
      if (isUuid(b.parent_id)) {
        if (onder.has(b.parent_id)) throw new Error('Een map kan niet in zichzelf of in een eigen submap.')
        const ouder = z.mappen.find((x) => x.id === b.parent_id)
        if (!ouder || !z.zichtbaar.mappen.has(ouder.id)) throw new Error('Onbekende map.')
        upd.parent_id = ouder.id; spaceId = ouder.space_id
      } else {
        if (!isUuid(b.space_id) || !z.zichtbaar.spaces.has(b.space_id)) throw new Error('Onbekende space.')
        upd.parent_id = null; spaceId = b.space_id
      }
      upd.space_id = spaceId; upd.plaats_vast = true
      // Alles eronder volgt naar de nieuwe space.
      const sub = [...onder].filter((x) => x !== id)
      if (sub.length) await bewaard(admin.from('ag_mappen').update({ space_id: spaceId, plaats_vast: true }).in('id', sub))
      await bewaard(admin.from('ag_lijsten').update({ space_id: spaceId, plaats_vast: true }).in('map_id', [...onder]))
    }
    const { error: fw } = await admin.from(TABEL[soort]).update(upd).eq('id', id)
    if (fw) throw new Error(fw.message)
    if (wie?.anders) {
      await zetLeden(id, wie.leden)
      // In de app privé (of niet meer) gezet: de ClickUp-import laat dat voortaan staan.
      await bewaard(admin.from(TABEL[soort]).update({ leden_vast: true }).eq('id', id))
    }
    return { ok: true }
  }
  if (actie === 'container.verwijder') {
    await bewaard(admin.from(TABEL[soort]).update({ verwijderd_op: nu(), verwijderd_door: k.naam }).eq('id', id))
    return { ok: true }
  }
  if (actie === 'container.herstel') {
    await bewaard(admin.from(TABEL[soort]).update({ verwijderd_op: null, verwijderd_door: null }).eq('id', id))
    // De bovenliggende map en space mee terug, anders blijft het onzichtbaar.
    const lijst = soort === 'lijst' ? z.lijsten.find((l) => l.id === id) : null
    const map = soort === 'map' ? z.mappen.find((m) => m.id === id) : lijst?.map_id ? z.mappen.find((m) => m.id === lijst.map_id) : null
    const ouders: string[] = []
    for (let m = map, i = 0; m && i < 6; m = m.parent_id ? z.mappen.find((x) => x.id === m!.parent_id) : undefined, i++) ouders.push(m.id)
    if (ouders.length) await bewaard(admin.from('ag_mappen').update({ verwijderd_op: null, verwijderd_door: null }).in('id', ouders))
    const spaceId = lijst?.space_id ?? map?.space_id
    if (spaceId) await bewaard(admin.from('ag_spaces').update({ verwijderd_op: null, verwijderd_door: null }).eq('id', spaceId))
    return { ok: true }
  }
  throw new Error('Onbekende actie')
}

async function docActie(c: Ctx, actie: string, b: Record<string, unknown>) {
  const { admin, k } = c
  const z = await laadZicht(admin, k)
  if (actie === 'doc.nieuw') {
    const titel = typeof b.titel === 'string' && b.titel.trim() ? b.titel.trim().slice(0, 300) : 'Nieuw document'
    const rij: Record<string, unknown> = { titel, inhoud: typeof b.inhoud === 'string' ? b.inhoud.slice(0, 500_000) : '', eigenaar_id: k.persoonId, bijgewerkt_door: k.naam, prive: b.prive === true, in_app_gewijzigd_op: nu() }
    if (isUuid(b.item_id)) {
      // Een doc bij een taak: wie de taak ziet, ziet het doc (zichtbareDocs). Dus ook bij een privé
      // taak niet zelf privé, anders verdwijnt het voor wie er mee op staat.
      const it = await zichtbaarItem(admin, z, b.item_id)
      rij.item_id = it.id
      rij.lijst_id = it.lijst_id
    } else if (isUuid(b.lijst_id)) { if (!z.zichtbaar.lijsten.has(b.lijst_id)) throw new Error('Onbekende lijst.'); rij.lijst_id = b.lijst_id }
    else if (isUuid(b.map_id)) { if (!z.zichtbaar.mappen.has(b.map_id)) throw new Error('Onbekende map.'); rij.map_id = b.map_id }
    else if (isUuid(b.space_id)) { if (!z.zichtbaar.spaces.has(b.space_id)) throw new Error('Onbekende space.'); rij.space_id = b.space_id }
    const { data, error } = await admin.from('ag_docs').insert(rij).select('id, updated_at').single()
    if (error || !data) throw new Error(error?.message ?? 'Bewaren mislukt')
    return { ok: true, id: data.id, versie: data.updated_at }
  }
  if (!isUuid(b.id)) throw new Error('Onbekend document')
  const { data: d, error: dFout } = await admin.from('ag_docs').select('id, space_id, map_id, lijst_id, item_id, prive, eigenaar_id, kijkers, clickup_parent_id, updated_at, verwijderd_op').eq('id', b.id).maybeSingle()
  nietTeLezen(dFout)
  if (!d || !(await zichtbareDocs(admin, [d], z)).length) throw new Error('Dit document bestaat niet of je kan het niet zien.')
  if (actie === 'doc.wijzig') {
    if (typeof b.versie === 'string' && Date.parse(b.versie) !== Date.parse(d.updated_at)) throw new Error('Conflict: iemand anders paste dit document intussen aan. Herlaad om de laatste versie te zien.')
    const upd: Record<string, unknown> = { updated_at: nu(), in_app_gewijzigd_op: nu(), bijgewerkt_door: k.naam }
    if (typeof b.titel === 'string') upd.titel = b.titel.trim().slice(0, 300) || 'Naamloos document'
    if (typeof b.inhoud === 'string') upd.inhoud = b.inhoud.slice(0, 500_000)
    // Verplaatsen naar een space, map of lijst (slepen in de boom).
    if (b.naar && typeof b.naar === 'object') {
      const naar = b.naar as Record<string, unknown>
      if (d.item_id) throw new Error('Dit document hoort bij een taak. Open de taak om het te beheren.')
      if (isUuid(naar.lijst_id)) { if (!z.zichtbaar.lijsten.has(naar.lijst_id)) throw new Error('Onbekende lijst.'); Object.assign(upd, { lijst_id: naar.lijst_id, map_id: null, space_id: null }) }
      else if (isUuid(naar.map_id)) { if (!z.zichtbaar.mappen.has(naar.map_id)) throw new Error('Onbekende map.'); Object.assign(upd, { lijst_id: null, map_id: naar.map_id, space_id: null }) }
      else if (isUuid(naar.space_id)) { if (!z.zichtbaar.spaces.has(naar.space_id)) throw new Error('Onbekende space.'); Object.assign(upd, { lijst_id: null, map_id: null, space_id: naar.space_id }) }
      else throw new Error('Waarheen?')
    }
    // De opmaak (koppen, lijsten, tabellen, afbeeldingen …): nagekeken, links en afbeeldingen enkel veilige adressen.
    if ('inhoud_json' in b) {
      const json = b.inhoud_json === null ? null : schoonDocJson(b.inhoud_json, d.id)
      if (b.inhoud_json !== null && !json) throw new Error('Deze opmaak kan niet bewaard worden.')
      upd.inhoud_json = json
    }
    // Privé maken en kiezen wie het mag zien. Wie het privé maakt, blijft het zelf altijd zien.
    if ('prive' in b || 'kijkers' in b) {
      if (d.prive && d.eigenaar_id && d.eigenaar_id !== k.persoonId) throw new Error('Enkel de eigenaar kan aanpassen wie dit document ziet.')
      const prive = 'prive' in b ? b.prive === true : d.prive
      upd.prive = prive
      let eigenaar = d.eigenaar_id as string | null
      if (prive && !eigenaar) { eigenaar = k.persoonId; upd.eigenaar_id = eigenaar }
      let kijkers = 'kijkers' in b && Array.isArray(b.kijkers) ? [...new Set((b.kijkers as unknown[]).filter(isUuid))].slice(0, 50) : ((d.kijkers ?? []) as string[])
      if (prive && eigenaar !== k.persoonId && !kijkers.includes(k.persoonId)) kijkers = [...kijkers, k.persoonId]
      kijkers = await geldigePersonen(admin, kijkers)
      upd.kijkers = kijkers.filter((x) => x !== eigenaar)
    }
    const { data, error } = await admin.from('ag_docs').update(upd).eq('id', d.id).select('updated_at').single()
    if (error) throw new Error(error.message)
    return { ok: true, versie: data?.updated_at }
  }
  // Een afbeelding in het document: de browser laadt rechtstreeks op (link met handtekening).
  if (actie === 'doc.beeld') {
    const type = typeof b.type === 'string' ? b.type.toLowerCase() : ''
    const ext = BEELD_TYPES[type]
    const grootte = Number(b.grootte)
    if (!ext) throw new Error('Enkel foto\'s: png, jpg, gif of webp.')
    if (!Number.isFinite(grootte) || grootte <= 0) throw new Error('Leeg bestand.')
    if (grootte > MAX_BEELD) throw new Error('De afbeelding is groter dan 10 MB.')
    const naam = `${d.id}/${crypto.randomUUID()}.${ext}`
    const { data, error } = await admin.storage.from(BIJLAGE_BUCKET).createSignedUploadUrl(`docs/${naam}`)
    if (error || !data?.token) throw new Error(error?.message ?? 'Uploadlink maken mislukt')
    return { ok: true, pad: `docs/${naam}`, token: data.token, bucket: BIJLAGE_BUCKET, src: `/api/admin/agenda?docbeeld=${naam}` }
  }
  if (actie === 'doc.verwijder') { await bewaard(admin.from('ag_docs').update({ verwijderd_op: nu(), verwijderd_door: k.naam }).eq('id', d.id)); return { ok: true } }
  if (actie === 'doc.herstel') { await bewaard(admin.from('ag_docs').update({ verwijderd_op: null, verwijderd_door: null }).eq('id', d.id)); return { ok: true } }
  throw new Error('Onbekende actie')
}

async function instellingActie(c: Ctx, actie: string, b: Record<string, unknown>) {
  const { admin } = c
  if (actie === 'label.bewaar') {
    const naam = typeof b.naam === 'string' ? b.naam.trim().slice(0, 60) : ''
    if (!naam && ('naam' in b || !isUuid(b.id))) throw new Error('Geef het label een naam.')
    const kleur = isKleur(b.kleur) ? b.kleur : '#6e6e6e'
    if (isUuid(b.id)) {
      // Een bestaand label: enkel wat meekomt (de naam of de kleur).
      const { error } = await admin.from('ag_labels').update({ ...(naam ? { naam } : {}), ...('kleur' in b ? { kleur } : {}) }).eq('id', b.id)
      if (error) throw new Error(error.code === '23505' ? 'Dat label bestaat al.' : error.message)
      return { ok: true, id: b.id }
    }
    const { data, error } = await admin.from('ag_labels').insert({ naam, kleur, volgorde: Math.floor(Date.now() / 1000) % 100000 }).select('id').single()
    if (error) throw new Error(error.code === '23505' ? 'Dat label bestaat al.' : error.message)
    return { ok: true, id: data?.id }
  }
  if (actie === 'label.verwijder') {
    if (!isUuid(b.id)) throw new Error('Onbekend label')
    await bewaard(admin.from('ag_labels').delete().eq('id', b.id))
    return { ok: true }
  }
  if (actie === 'klantkleur') {
    if (!isUuid(b.client_id)) throw new Error('Onbekende klant')
    await bewaard(isKleur(b.kleur)
      ? admin.from('ag_klant_kleuren').upsert({ client_id: b.client_id, kleur: b.kleur }, { onConflict: 'client_id' })
      : admin.from('ag_klant_kleuren').delete().eq('client_id', b.client_id))
    return { ok: true }
  }
  throw new Error('Onbekende actie')
}

/** Met wie deel ik mijn eigen agenda (mijn privélijsten en privé-items)? */
async function delen(c: Ctx, b: Record<string, unknown>) {
  const { admin, k } = c
  const kijkers = Array.isArray(b.kijkers) ? [...new Set(b.kijkers.filter(isUuid))].filter((x) => x !== k.persoonId).slice(0, 50) : []
  const ids = await geldigePersonen(admin, kijkers)
  const bij = ids.length ? (await admin.from('ag_delen').upsert(ids.map((x) => ({ eigenaar_id: k.persoonId, kijker_id: x })), { onConflict: 'eigenaar_id,kijker_id', ignoreDuplicates: true })).error : null
  const weg = admin.from('ag_delen').delete().eq('eigenaar_id', k.persoonId)
  const af = bij ? null : (await (ids.length ? weg.not('kijker_id', 'in', `(${ids.join(',')})`) : weg)).error
  if (bij || af) throw new Error('Met wie je deelt kon niet bewaard worden. Probeer het opnieuw.')
  return { ok: true, kijkers: ids }
}

async function clickupActie(c: Ctx, actie: string, b: Record<string, unknown>) {
  const { admin, k } = c
  const { koppelToken, importeerClickup, importeerPriveMappen } = await import('@/lib/agenda/clickup-import')
  const { CLICKUP_UIT } = await import('@/lib/clickup')
  if (actie === 'clickup.koppel') {
    if (typeof b.token !== 'string') throw new Error('Plak je persoonlijke ClickUp-token.')
    const r = await koppelToken(admin, k.persoonId, b.token)
    // ClickUp staat uit: enkel je eigen privémap ophalen, na het antwoord.
    if (CLICKUP_UIT) waitUntil(importeerPriveMappen(admin, { toepassen: true, persoonId: k.persoonId, budgetMs: 50_000 }).catch(() => undefined))
    return { ok: true, naam: r.naam }
  }
  if (actie === 'clickup.ontkoppel') {
    // Het token gaat weg; wat al overgenomen is, blijft staan.
    await bewaard(admin.from('ag_clickup_bronnen').update({ actief: false, token: null }).eq('sleutel', `persoon:${k.persoonId}`))
    return { ok: true }
  }
  if (actie === 'clickup.nu' && CLICKUP_UIT) {
    const r = await importeerPriveMappen(admin, { toepassen: true, persoonId: k.persoonId, budgetMs: 50_000 })
    return { ok: true, prive: r.map((x) => ({ map: x.map, toegang: x.toegang, bewaard: x.bewaard, taken: x.lijsten.reduce((n, l) => n + l.taken, 0), fout: x.fout })) }
  }
  if (actie === 'clickup.nu') {
    const { data: bron } = await admin.from('ag_clickup_bronnen').select('id').eq('sleutel', k.isAdmin && b.alle === true ? 'gedeeld' : `persoon:${k.persoonId}`).maybeSingle()
    const r = await importeerClickup(admin, { budgetMs: 45_000, enkel: k.isAdmin && b.alle === true ? undefined : bron?.id ?? '00000000-0000-0000-0000-000000000000' })
    return { ok: true, bronnen: r.map((x) => ({ fase: x.fase, klaar: x.klaar, tellers: x.tellers, fout: x.fout })) }
  }
  throw new Error('Onbekende actie')
}

async function mailActie(c: Ctx, actie: string, b: Record<string, unknown>) {
  const { admin, k } = c
  if (!k.isAdmin) throw new Error('Enkel de zaakvoerders zien de uitnodigingen uit de mail.')
  if (!isUuid(b.id)) throw new Error('Onbekend voorstel')
  const { data: v, error: vFout } = await admin.from('ag_mail_voorstellen').select('*').eq('id', b.id).maybeSingle()
  nietTeLezen(vFout)
  if (!v) throw new Error('Dit voorstel bestaat niet meer.')
  if (actie === 'mail.negeer' || actie === 'mail.terug') {
    const status = actie === 'mail.negeer' ? 'genegeerd' : 'voorstel'
    await bewaard(admin.from('ag_mail_voorstellen').update({ status, beslist_door: actie === 'mail.negeer' ? k.naam : null, beslist_op: actie === 'mail.negeer' ? nu() : null }).eq('id', v.id))
    return { ok: true }
  }
  // Inplannen: voorwaardelijk op de status, zodat twee klikken één item geven.
  if (v.status !== 'voorstel') throw new Error('Dit voorstel werd al behandeld.')
  const z = await laadZicht(admin, k)
  if (v.geannuleerd) {
    if (v.vervangt_item_id) await bewaard(admin.from('ag_items').update({ verwijderd_op: nu(), verwijderd_door: k.naam, in_app_gewijzigd_op: nu() }).eq('id', v.vervangt_item_id))
    await bewaard(admin.from('ag_mail_voorstellen').update({ status: 'ingepland', beslist_door: k.naam, beslist_op: nu(), item_id: v.vervangt_item_id }).eq('id', v.id).eq('status', 'voorstel'))
    return { ok: true }
  }
  const invoer = {
    titel: b.titel ?? v.titel, start_op: b.start_op ?? v.start_op, eind_op: b.eind_op ?? v.eind_op, heel_dag: false, soort: 'meeting',
    locatie: v.locatie, meet_url: v.meet_url,
    beschrijving: [v.beschrijving, deelnemersTekst(v.organisator, v.deelnemers)].filter(Boolean).join('\n\n'),
    ...(b.lijst_id !== undefined ? { lijst_id: b.lijst_id } : {}), ...(b.client_id !== undefined ? { client_id: b.client_id } : {}),
    ...(b.labels !== undefined ? { labels: b.labels } : {}), ...(b.prive !== undefined ? { prive: b.prive } : {}),
  }
  const { velden, toegewezen, fout: f } = controleerItem({ ...invoer, toegewezen: b.toegewezen }, true)
  if (f) throw new Error(f)
  if (typeof velden.lijst_id === 'string' && !z.zichtbaar.lijsten.has(velden.lijst_id)) throw new Error('Die lijst bestaat niet of je kan ze niet zien.')
  const { data: claim, error: claimFout } = await admin.from('ag_mail_voorstellen').update({ status: 'ingepland', beslist_door: k.naam, beslist_op: nu() }).eq('id', v.id).eq('status', 'voorstel').select('id')
  if (claimFout) throw new Error('Inplannen lukte niet. Probeer het opnieuw.')
  if (!claim?.length) throw new Error('Dit voorstel werd al behandeld.')
  // Lukt het niet, dan staat het voorstel weer open: je kan gewoon opnieuw klikken.
  const terug = async (e: unknown) => {
    const { error } = await admin.from('ag_mail_voorstellen').update({ status: 'voorstel', beslist_door: null, beslist_op: null }).eq('id', v.id)
    // Lukt dat ook niet, dan staat het op ingepland zonder meeting: opnieuw klikken kan dan niet meer.
    if (error) throw new Error('De agenda is niet aangepast en de uitnodiging staat niet meer open. Zet de meeting zelf juist in de agenda.')
    throw e
  }
  let itemId: string | null = null
  let extra: { waarschuwing?: string } = {}
  if (v.vervangt_item_id) try {
    const oud = rijOfFout<{ id: string; status: string } | null>(await admin.from('ag_items').select('id, status').eq('id', v.vervangt_item_id).maybeSingle())
    if (oud) {
      // Was ze al afgevinkt en ligt het nieuwe moment nog voor ons, dan staat ze weer open: anders zie je ze die dag niet in de kalender.
      const weerOpen = oud.status === 'klaar' && Date.parse(String(velden.eind_op ?? velden.start_op)) > Date.now()
      await bewaard(admin.from('ag_items').update({
        titel: velden.titel, start_op: velden.start_op, eind_op: velden.eind_op, locatie: velden.locatie, meet_url: velden.meet_url, verwijderd_op: null, in_app_gewijzigd_op: nu(), updated_at: nu(),
        ...(weerOpen ? { status: 'open', afgerond_op: null, afgerond_door: null } : {}),
      }).eq('id', oud.id))
      if (weerOpen) await heropenKoppeling(admin, oud.id).catch((e) => console.error('[agenda:heropenen]', e))
      itemId = oud.id
    }
  } catch (e) { await terug(e) }
  if (!itemId) {
    const { data, error } = await admin.from('ag_items').insert({ ...velden, labels: velden.labels ?? [], eigenaar_id: k.persoonId, gemaakt_door: k.naam, in_app_gewijzigd_op: nu() }).select('id').single()
    if (error || !data) { await terug(new Error(error?.message ?? 'Inplannen mislukt')); throw error }
    itemId = data.id
    extra = await wijsNieuweToe(admin, data.id, toegewezen ?? [k.persoonId])
  }
  // Zonder die verwijzing hoort een latere wijziging of annulering per mail voor de app niet bij deze meeting.
  const { error: zonder } = await admin.from('ag_mail_voorstellen').update({ item_id: itemId }).eq('id', v.id)
  if (zonder) extra = { waarschuwing: [extra.waarschuwing, 'De meeting staat in de agenda, maar een latere wijziging of annulering per mail herkent de app niet. Volg ze zelf op.'].filter(Boolean).join(' ') }
  return { ok: true, id: itemId, ...extra }
}

function deelnemersTekst(org: unknown, deelnemers: unknown): string | null {
  const o = org && typeof org === 'object' ? org as { naam?: string | null; email?: string | null } : null
  const d = Array.isArray(deelnemers) ? deelnemers as { naam?: string | null; email?: string }[] : []
  const regels: string[] = []
  if (o?.email || o?.naam) regels.push(`Organisator: ${[o.naam, o.email ? `<${o.email}>` : null].filter(Boolean).join(' ')}`)
  if (d.length) regels.push(`Deelnemers: ${d.map((x) => x.naam ? `${x.naam} <${x.email}>` : x.email).join(', ')}`)
  return regels.length ? regels.join('\n') : null
}

// ── Bijlagen bij een taak (pdf, xml, Word, Excel, foto's …) ─────────────────

const BIJLAGE_BUCKET = 'agenda'
const MAX_BIJLAGE = MAX_BIJLAGE_MB * 1024 * 1024
// Geen programma's, scripts of webpagina's.
const VERBODEN = VERBODEN_BESTAND

/** Bijlagen van een taak; zonder de kolom url (vóór de migratie) gewoon zonder links. */
async function leesBijlagen(admin: Admin, itemId: string) {
  const r = await admin.from('ag_bijlagen').select('id, naam, type, grootte, geupload_door, created_at, url').eq('item_id', itemId).is('verwijderd_op', null).order('created_at')
  if (!r.error || !/url/.test(r.error.message)) return r
  return admin.from('ag_bijlagen').select('id, naam, type, grootte, geupload_door, created_at').eq('item_id', itemId).is('verwijderd_op', null).order('created_at')
}
const veiligeNaam = (n: string) => n.normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').slice(-120) || 'bestand'

async function bijlageActie(c: Ctx, actie: string, b: Record<string, unknown>) {
  const { admin, k } = c
  const z = await laadZicht(admin, k)
  if (actie === 'bijlage.upload') {
    const item = await zichtbaarItem(admin, z, b.item_id)
    const naam = typeof b.naam === 'string' ? b.naam.trim() : ''
    const grootte = Number(b.grootte)
    if (!naam) throw new Error('Geen bestandsnaam.')
    if (VERBODEN.test(naam)) throw new Error('Dit soort bestand kan niet als bijlage (geen programma\'s of webpagina\'s).')
    if (!Number.isFinite(grootte) || grootte <= 0) throw new Error('Leeg bestand.')
    if (grootte > MAX_BIJLAGE) throw new Error('Het bestand is groter dan 50 MB.')
    const pad = `taken/${item.id}/${crypto.randomUUID()}/${veiligeNaam(naam)}`
    const { data, error } = await admin.storage.from(BIJLAGE_BUCKET).createSignedUploadUrl(pad)
    if (error || !data?.token) throw new Error(error?.message ?? 'Uploadlink maken mislukt')
    return { ok: true, pad, token: data.token, bucket: BIJLAGE_BUCKET }
  }
  if (actie === 'bijlage.bewaar') {
    const item = await zichtbaarItem(admin, z, b.item_id)
    const pad = typeof b.pad === 'string' && b.pad.startsWith(`taken/${item.id}/`) && /^taken\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/[^/]+$/i.test(b.pad) ? b.pad : null
    if (!pad) throw new Error('Laad het bestand eerst op.')
    // Staat het er echt? (de browser laadde rechtstreeks op)
    const map = pad.split('/').slice(0, 3).join('/')
    const { data: lijst } = await admin.storage.from(BIJLAGE_BUCKET).list(map, { limit: 5 })
    const bestand = (lijst ?? []).find((f) => `${map}/${f.name}` === pad)
    if (!bestand) throw new Error('Het bestand is niet (volledig) opgeladen. Probeer opnieuw.')
    const naam = typeof b.naam === 'string' && b.naam.trim() ? b.naam.trim().slice(0, 200) : pad.split('/').pop()!
    const { data, error } = await admin.from('ag_bijlagen').insert({
      item_id: item.id, pad, naam, type: typeof b.type === 'string' ? b.type.slice(0, 120) : null,
      grootte: Number((bestand.metadata as { size?: number } | null)?.size ?? b.grootte) || null, persoon_id: k.persoonId, geupload_door: k.naam,
    }).select('id').single()
    if (error) throw new Error(error.message)
    await admin.from('ag_items').update({ in_app_gewijzigd_op: nu(), updated_at: nu() }).eq('id', item.id)
    return { ok: true, id: data?.id }
  }
  if (actie === 'bijlage.link') {
    // Een link naar een website (Drive, WeTransfer, Figma, een webpagina …): enkel http(s).
    const item = await zichtbaarItem(admin, z, b.item_id)
    const url = leesLink(b.url)
    if (!url) throw new Error('Dat is geen geldige link. Begin met https:// of www.')
    const { data, error } = await admin.from('ag_bijlagen').insert({
      item_id: item.id, pad: null, url, naam: linkTitel(url, b.naam), type: 'link', grootte: null, persoon_id: k.persoonId, geupload_door: k.naam,
    }).select('id').single()
    if (error) throw new Error(/url|pad/.test(error.message) ? 'Links bij taken zijn nog niet klaar in de databank.' : error.message)
    await admin.from('ag_items').update({ in_app_gewijzigd_op: nu(), updated_at: nu() }).eq('id', item.id)
    return { ok: true, id: data?.id }
  }
  if (actie === 'bijlage.verwijder') {
    if (!isUuid(b.id)) throw new Error('Onbekende bijlage')
    const { data: bl, error: blFout } = await admin.from('ag_bijlagen').select('id, item_id').eq('id', b.id).is('verwijderd_op', null).maybeSingle()
    nietTeLezen(blFout)
    if (!bl) throw new Error('Deze bijlage bestaat niet meer.')
    await zichtbaarItem(admin, z, bl.item_id)
    // Uit de taak, het bestand zelf blijft bewaard.
    await bewaard(admin.from('ag_bijlagen').update({ verwijderd_op: nu(), verwijderd_door: k.naam }).eq('id', bl.id))
    return { ok: true }
  }
  throw new Error('Onbekende actie')
}

// ── Bestanden in een space, map of lijst (5 dec 2026): de boom als mapjes ──

type Plek = { space_id: string | null; map_id: string | null; lijst_id: string | null }

/** Waar een bestand komt: een space, map of lijst die je ziet (anders een fout). */
function plekVan(soort: unknown, id: unknown, z: Zicht): Plek {
  if (!isUuid(id) || (soort !== 'space' && soort !== 'map' && soort !== 'lijst')) throw new Error('Kies een space, map of lijst.')
  const plek: Plek = { space_id: soort === 'space' ? id : null, map_id: soort === 'map' ? id : null, lijst_id: soort === 'lijst' ? id : null }
  if (!bestandZichtbaar(plek, z)) throw new Error('Deze plek bestaat niet (meer) of je ziet ze niet.')
  return plek
}

async function zichtbaarBestand(admin: Admin, z: Zicht, id: unknown, metVerwijderd = false) {
  if (!isUuid(id)) throw new Error('Onbekend bestand')
  let q = admin.from('ag_bestanden').select('id, naam, pad, url, space_id, map_id, lijst_id, verwijderd_op').eq('id', id)
  if (!metVerwijderd) q = q.is('verwijderd_op', null)
  const { data, error: leesFout } = await q.maybeSingle()
  nietTeLezen(leesFout)
  const f = data as ({ id: string; naam: string; pad: string | null; url: string | null; verwijderd_op: string | null } & Plek) | null
  if (!f || !bestandZichtbaar(f, z)) throw new Error('Dit bestand bestaat niet meer.')
  return f
}

/** Een bestand openen: een link van 2 minuten, enkel voor wie de plek ziet. */
async function bestandOpenen(admin: Admin, k: Kijker, id: string, download: boolean) {
  if (!isUuid(id)) return fout('Onbekend bestand')
  const z = await laadZicht(admin, k)
  let f
  try { f = await zichtbaarBestand(admin, z, id) } catch (e) { if (e instanceof Error && e.message === 'Dit bestand bestaat niet meer.') return fout(e.message, 404); throw e }
  if (!f.pad) {
    const url = leesLink(f.url)
    return url ? NextResponse.redirect(url) : fout('Deze link is niet geldig.', 400)
  }
  const { data, error } = await admin.storage.from(BIJLAGE_BUCKET).createSignedUrl(f.pad, 120, download ? { download: f.naam } : undefined)
  if (error || !data?.signedUrl) return fout('Het bestand kon niet geopend worden.', 500)
  return NextResponse.redirect(data.signedUrl)
}

async function bestandActie(c: Ctx, actie: string, b: Record<string, unknown>) {
  const { admin, k } = c
  const z = await laadZicht(admin, k)
  if (actie === 'bestand.upload') {
    plekVan(b.soort, b.id, z)
    const naam = typeof b.naam === 'string' ? b.naam.trim() : ''
    const grootte = Number(b.grootte)
    if (!naam) throw new Error('Geen bestandsnaam.')
    if (VERBODEN.test(naam)) throw new Error('Dit soort bestand kan niet (geen programma\'s of webpagina\'s).')
    if (!Number.isFinite(grootte) || grootte <= 0) throw new Error('Leeg bestand.')
    if (grootte > MAX_BIJLAGE) throw new Error(`Het bestand is groter dan ${MAX_BIJLAGE_MB} MB.`)
    const pad = `bestanden/${crypto.randomUUID()}/${veiligeNaam(naam)}`
    const { data, error } = await admin.storage.from(BIJLAGE_BUCKET).createSignedUploadUrl(pad)
    if (error || !data?.token) throw new Error(error?.message ?? 'Uploadlink maken mislukt')
    return { ok: true, pad, token: data.token, bucket: BIJLAGE_BUCKET }
  }
  if (actie === 'bestand.bewaar') {
    const plek = plekVan(b.soort, b.id, z)
    const pad = typeof b.pad === 'string' && /^bestanden\/[0-9a-f-]{36}\/[^/]+$/i.test(b.pad) ? b.pad : null
    if (!pad) throw new Error('Laad het bestand eerst op.')
    // Nooit twee keer hetzelfde bestand bewaren.
    const [al] = await lijstOfFout(admin.from('ag_bestanden').select('id').eq('pad', pad).limit(1))
    if (al) return { ok: true, id: (al as { id: string }).id }
    const map = pad.split('/').slice(0, 2).join('/')
    const { data: lijst } = await admin.storage.from(BIJLAGE_BUCKET).list(map, { limit: 5 })
    const bestand = (lijst ?? []).find((f) => `${map}/${f.name}` === pad)
    if (!bestand) throw new Error('Het bestand is niet (volledig) opgeladen. Probeer opnieuw.')
    const naam = typeof b.naam === 'string' && b.naam.trim() ? b.naam.trim().slice(0, 200) : pad.split('/').pop()!
    const { data, error } = await admin.from('ag_bestanden').insert({
      ...plek, pad, naam, type: typeof b.type === 'string' && b.type ? b.type.slice(0, 120) : null,
      grootte: Number((bestand.metadata as { size?: number } | null)?.size ?? b.grootte) || null, persoon_id: k.persoonId, geupload_door: k.naam,
    }).select('id').single()
    if (error) throw new Error(/ag_bestanden/.test(error.message) ? 'Bestanden in mappen zijn nog niet klaar in de databank.' : error.message)
    return { ok: true, id: data?.id }
  }
  if (actie === 'bestand.link') {
    const plek = plekVan(b.soort, b.id, z)
    const url = leesLink(b.url)
    if (!url) throw new Error('Dat is geen geldige link. Begin met https:// of www.')
    const { data, error } = await admin.from('ag_bestanden').insert({
      ...plek, pad: null, url, naam: linkTitel(url, b.naam), type: 'link', grootte: null, persoon_id: k.persoonId, geupload_door: k.naam,
    }).select('id').single()
    if (error) throw new Error(error.message)
    return { ok: true, id: data?.id }
  }
  if (actie === 'bestand.wijzig') {
    // Naam aanpassen of naar een andere space, map of lijst slepen.
    const f = await zichtbaarBestand(admin, z, b.bestand_id)
    const upd: Record<string, unknown> = { updated_at: nu() }
    if (typeof b.naam === 'string') {
      const n = b.naam.replace(/\s+/g, ' ').trim().slice(0, 200)
      if (!n) throw new Error('Geef het bestand een naam.')
      upd.naam = n
    }
    if (b.soort !== undefined || b.id !== undefined) Object.assign(upd, plekVan(b.soort, b.id, z))
    await bewaard(admin.from('ag_bestanden').update(upd).eq('id', f.id))
    return { ok: true, vorige: { soort: f.lijst_id ? 'lijst' : f.map_id ? 'map' : 'space', id: f.lijst_id ?? f.map_id ?? f.space_id } }
  }
  if (actie === 'bestand.verwijder') {
    // Uit de map; het bestand zelf blijft bewaard (terug te zetten in de prullenbak).
    const f = await zichtbaarBestand(admin, z, b.bestand_id)
    await bewaard(admin.from('ag_bestanden').update({ verwijderd_op: nu(), verwijderd_door: k.naam }).eq('id', f.id))
    return { ok: true }
  }
  if (actie === 'bestand.herstel') {
    const f = await zichtbaarBestand(admin, z, b.bestand_id, true)
    await bewaard(admin.from('ag_bestanden').update({ verwijderd_op: null, verwijderd_door: null }).eq('id', f.id))
    return { ok: true }
  }
  throw new Error('Onbekende actie')
}

/**
 * Een ingesproken taak lezen: enkel een voorstel voor het formulier. Er wordt
 * niets bewaard; enkel de tekst, de namen van het team en de namen van de
 * lijsten die jij ziet gaan naar de AI.
 */
async function inspreekLees(c: Ctx, b: Record<string, unknown>) {
  const { admin, k } = c
  const zin = typeof b.tekst === 'string' ? b.tekst.trim().slice(0, 4000) : ''
  if (zin.length < 3) throw new Error('Spreek of typ eerst wat er moet gebeuren.')
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new Error('Het lezen van de tekst is niet beschikbaar. Vul het formulier zelf in.')
  if (!(await rateLimit(`inspreken:${k.userId}`, { limit: 30, windowSec: 60 })).allowed) throw new Error('Even te veel na elkaar. Wacht een minuutje of vul het formulier zelf in.')
  const z = await laadZicht(admin, k)
  const personen = await laadPersonen(admin)
  const mapPer = new Map(z.mappen.map((m) => [m.id, m]))
  const spacePer = new Map(z.spaces.map((sp) => [sp.id, sp.naam]))
  const lijsten = z.lijsten.filter((l) => z.zichtbaar.lijsten.has(l.id)).slice(0, 400).map((l) => {
    const m = l.map_id ? mapPer.get(l.map_id) : null
    const ouder = m?.parent_id ? mapPer.get(m.parent_id)?.naam : null
    return { id: l.id, label: [spacePer.get(l.space_id ?? ''), ouder, m?.naam, l.naam].filter(Boolean).join(' › ') }
  })
  const ctx: InspreekContext = {
    vandaag: vandaag(),
    personen: personen.map((p) => ({ id: p.id, naam: p.naam, actief: p.actief, metAccount: !!p.user_id })),
    lijsten,
  }
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: process.env.BLOG_AI_MODEL || 'claude-sonnet-4-6', max_tokens: 900, messages: [{ role: 'user', content: inspreekPrompt(zin, ctx, k.naam) }] }),
  }).catch(() => null)
  if (!res || !res.ok) throw new Error('De tekst kon nu niet gelezen worden. Probeer opnieuw of vul het formulier zelf in.')
  const json = await res.json().catch(() => null) as { content?: { text?: string }[] } | null
  const text = (json?.content ?? []).map((x) => x.text ?? '').join('')
  const a = text.indexOf('{'), e = text.lastIndexOf('}')
  let ruw: unknown = null
  try { ruw = a >= 0 && e > a ? JSON.parse(text.slice(a, e + 1)) : null } catch { ruw = null }
  const voorstel = leesInspreekVoorstel(ruw, ctx)
  if (!voorstel) throw new Error('Ik kon er geen taak uit halen. Zeg minstens wat er moet gebeuren.')
  return { voorstel }
}

/**
 * Een meeting uit de Meeting Inplanner afvinken in de agenda (of terug open).
 * Enkel een vinkje voor de agenda: de meeting zelf (Google, herinnering, mail)
 * verandert niet. Het dubbel in ClickUp volgt mee.
 */
/** Een shoot afvinken of zeggen wie erbij is. Recht: shoots aanpassen (de Shoot planner blijft de bron). */
async function shootActie(c: Ctx, actie: string, b: Record<string, unknown>) {
  if (!(await magIk('shoots', 'aanpassen'))) throw new Error('Je kan shoots niet aanpassen.')
  // Shoots zijn van NextGenMedia: wie aan het andere bedrijf vastzit, past enkel aan waar hij zelf bij is (zoals hij ze ook ziet).
  if (c.k.vast && c.k.vast !== 'nextgenmedia') {
    const s = isUuid(b.id) ? rijOfFout(await c.admin.from('shoot_briefings').select('created_by, betrokkenen').eq('id', b.id).maybeSingle()) : null
    if (!s || !meetingVanKijker(c.k, { bedrijf: 'nextgenmedia', created_by: s.created_by, deelnemers: s.betrokkenen })) throw new Error('Deze shoot bestaat niet meer.')
  }
  try {
    if (actie === 'shoot.klaar') return { ok: true, ...(await vinkShootAf(c.admin, b.id, b.klaar === true, b.status, c.k.naam)) }
    // De lijst in de agenda (3 dec 2026): enkel een lijst die je zelf ziet.
    if (actie === 'shoot.lijst') {
      if (b.lijst_id && !(isUuid(b.lijst_id) && (await laadZicht(c.admin, c.k)).zichtbaar.lijsten.has(b.lijst_id))) throw new Error('Deze lijst kan je niet kiezen.')
      await zetShootLijst(c.admin, b.id, b.lijst_id ?? null, c.k.naam)
      return { ok: true }
    }
    return { ok: true, ...(await zetShootTeam(c.admin, b.id, b.toegewezen, c.k.naam, b.gezien)) }
  } catch (e) {
    if (e instanceof ShootFout && e.status === 409) throw new Error(`Conflict: ${e.message}`)
    throw e
  }
}

async function meetingKlaar(c: Ctx, b: Record<string, unknown>) {
  const { admin, k } = c
  if (!(await magMeetings())) throw new Error('Je kan meetings niet aanpassen.')
  if (!isUuid(b.id)) throw new Error('Onbekende meeting')
  const klaar = b.klaar === true
  const { data: m, error: mFout } = await admin.from('klant_meetings').select('id, clickup_task_id, bedrijf, created_by, created_by_email, organisator_email, deelnemers, klant_ontvangers').eq('id', b.id).maybeSingle()
  nietTeLezen(mFout)
  if (!m || !meetingVanKijker(k, m)) throw new Error('Deze meeting bestaat niet meer.')
  const { error } = await admin.from('klant_meetings').update({ afgevinkt_op: klaar ? nu() : null, afgevinkt_door: klaar ? k.naam : null }).eq('id', m.id)
  if (error) throw new Error(error.message.includes('afgevinkt') ? 'Afvinken kan nog niet (de databank wordt bijgewerkt).' : error.message)
  if (m.clickup_task_id) {
    await admin.from('ag_items').update({ status: klaar ? 'klaar' : 'open', afgerond_op: klaar ? nu() : null, afgerond_door: klaar ? k.naam : null, in_app_gewijzigd_op: nu() }).eq('clickup_id', m.clickup_task_id)
  }
  return { ok: true }
}

// ── Agenda → Pipeline (4 dec 2026) ──────────────────────────────────────────

/** Een agendataak of interne meeting aan een kaart in de Pipeline hangen (de kaart maakt het scherm eerst via de Pipeline). */
async function pipelineKoppel(c: Ctx, b: Record<string, unknown>) {
  const { admin, k } = c
  const [nieuw, aanpassen] = await Promise.all([magIk('opdrachten', 'toevoegen'), magIk('opdrachten', 'aanpassen')])
  if (!nieuw && !aanpassen) return fout('Je hebt geen toegang tot de Pipeline.', 403)
  if (!isUuid(b.opdracht_id)) return fout('Kies een kaart in de Pipeline.')
  const opdrachtId = b.opdracht_id as string
  if (!(await magKaartZien(k.userId, opdrachtId))) return fout('Die kaart bestaat niet (meer) in de Pipeline.', 404)
  const z = await laadZicht(admin, k)
  const r = await zichtbaarItem(admin, z, b.id)
  const uit = await koppelItemAanKaart(admin, { itemId: r.id, opdrachtId, door: { id: k.userId, email: c.persoon.email ?? null, naam: k.naam } })
  return NextResponse.json({ ok: true, ...uit })
}
