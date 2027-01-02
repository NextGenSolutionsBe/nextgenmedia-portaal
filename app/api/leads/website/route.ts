import { NextRequest, NextResponse } from 'next/server'
import { createHash, timingSafeEqual } from 'node:crypto'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { voegNotitieToe } from '@/lib/opdrachten-notities'
import { raadDiensten, bedrijfVan, projectVerantwoordelijke, type DienstKey } from '@/lib/opdrachten-kanban'
import { vandaagISO } from '@/lib/opdrachten'
import { siteVan, dienstenVoorSite, domeinVoorSite } from '@/lib/sales/website-site'
import { leesInstellingen } from '@/lib/instellingen/laden'
import { eigenaarVanDomein } from '@/lib/werking/instellingen'
import { bevatAdres, klantVoorLead, zelfdeNaam } from '@/lib/leads/bestaand'

export const dynamic = 'force-dynamic'

/**
 * POST /api/leads/website — websiteaanvraag → kaart in Opvolging (Projecten), bron inbound.
 *
 * PUBLIEK, maar token-beveiligd. De website (of het formulier-platform) stuurt:
 *
 *   POST https://app.nextgenmedia.be/api/leads/website
 *   Headers:  Content-Type: application/json
 *             x-lead-token: <WEBSITE_LEAD_TOKEN>          (verplicht)
 *   Body:     { site, bedrijf, naam, email, telefoon, website, bericht, dienst,
 *               utm_source, utm_medium, utm_campaign, utm_term, utm_content, pagina }
 *
 * `site` (30 nov 2026): van welke website het formulier komt: "solutions",
 * "media" of "agency" (ook "nextgensolutions.be" e.d. mag). Solutions en Media
 * zetten de kaart meteen bij dat bedrijf, met de verantwoordelijke van dat domein
 * (Instellingen → Werking) als verantwoordelijke. Agency of zonder `site` = zoals
 * vroeger: het bedrijf volgt uit de dienst, geen verantwoordelijke (staat in Aanvullen).
 *
 * Alle velden zijn tekst en optioneel behalve: minstens een bedrijfsnaam OF een
 * naam, en minstens een e-mail OF een telefoonnummer. Het token staat in de
 * env-variabele WEBSITE_LEAD_TOKEN; ontbreekt die op de server, dan is deze
 * route dicht (503).
 *
 * Antwoord: { ok: true, opdrachtId, leadId (zelfde id, voor oudere formulieren),
 * bestaand: boolean }. `bestaand` = er was al een lopende kaart met dit
 * e-mailadres of deze bedrijfsnaam; die kreeg een notitie in plaats van een
 * dubbele kaart.
 *
 * Lichte ratelimiet per IP (in geheugen, per serverinstantie): 20 per 10 min.
 */

const LIMIET = 20
const VENSTER_MS = 10 * 60_000
const teller = new Map<string, { n: number; tot: number }>()

function overLimiet(ip: string): boolean {
  const nu = Date.now()
  const r = teller.get(ip)
  if (!r || r.tot < nu) { teller.set(ip, { n: 1, tot: nu + VENSTER_MS }); return false }
  r.n++
  if (teller.size > 5000) for (const [k, v] of teller) if (v.tot < nu) teller.delete(k)
  return r.n > LIMIET
}

function tokenKlopt(req: NextRequest): boolean | null {
  const verwacht = process.env.WEBSITE_LEAD_TOKEN?.trim()
  if (!verwacht) return null
  const gegeven = (req.headers.get('x-lead-token') ?? '').trim()
  // Bytes vergelijken, geen tekens: "é" telt voor twee, en dan gooit timingSafeEqual een fout (500 in plaats van 401).
  const a = Buffer.from(gegeven, 'utf8'), b = Buffer.from(verwacht, 'utf8')
  if (!gegeven || a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

const NIET_BEWAARD = 'De aanvraag kon niet bewaard worden. Probeer het opnieuw.'

const tekst = (v: unknown, max = 300): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Een vast id uit de inhoud van de aanvraag. */
const kaartId = (delen: (string | null | undefined)[]): string => {
  const h = createHash('sha256').update(JSON.stringify(delen)).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

export async function POST(req: NextRequest) {
  const klopt = tokenKlopt(req)
  if (klopt === null) return NextResponse.json({ error: 'Websiteaanvragen staan niet ingesteld (WEBSITE_LEAD_TOKEN).' }, { status: 503 })
  if (!klopt) return NextResponse.json({ error: 'Geen toegang' }, { status: 401 })

  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'onbekend'
  if (overLimiet(ip)) return NextResponse.json({ error: 'Te veel aanvragen, probeer het zo opnieuw.' }, { status: 429 })

  try {
    const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (!b || typeof b !== 'object') return NextResponse.json({ error: 'Geen geldige JSON.' }, { status: 400 })

    const bedrijf = tekst(b.bedrijf, 200)
    const naam = tekst(b.naam, 120)
    const email = tekst(b.email, 200).toLowerCase()
    const telefoon = tekst(b.telefoon, 40)
    const website = tekst(b.website, 200)
    const bericht = tekst(b.bericht, 4000)
    const dienst = tekst(b.dienst, 120)
    if (!bedrijf && !naam) return NextResponse.json({ error: 'Bedrijf of naam is verplicht.' }, { status: 400 })
    if (!email && !telefoon) return NextResponse.json({ error: 'E-mail of telefoon is verplicht.' }, { status: 400 })
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: 'Het e-mailadres klopt niet.' }, { status: 400 })

    const aanvraag = {
      bedrijf, naam, email, telefoon, website, bericht, dienst,
      utm_source: tekst(b.utm_source), utm_medium: tekst(b.utm_medium), utm_campaign: tekst(b.utm_campaign),
      utm_term: tekst(b.utm_term), utm_content: tekst(b.utm_content), pagina: tekst(b.pagina, 500),
      ontvangen_op: new Date().toISOString(),
    }

    const admin = createAdminSupabaseClient()
    const contactRegels = [naam && `Contact: ${naam}`, email && `E-mail: ${email}`, telefoon && `Telefoon: ${telefoon}`, website && `Website: ${website}`].filter(Boolean) as string[]
    const siteNaam = { nextgensolutions: 'NextGenSolutions', nextgenmedia: 'NextGenMedia', agency: 'NextGen Agency' }[siteVan(b.site ?? b.merk ?? b.website_van) ?? 'agency']
    const maakNotitie = (contact: string[] = []) => [
      b.site || b.merk || b.website_van ? `Websiteaanvraag ontvangen via de website van ${siteNaam}` : 'Websiteaanvraag ontvangen',
      ...contact,
      dienst ? `Dienst: ${dienst}` : null,
      bericht || null,
      aanvraag.utm_source ? `UTM: ${[aanvraag.utm_source, aanvraag.utm_medium, aanvraag.utm_campaign].filter(Boolean).join(' / ')}` : null,
      aanvraag.pagina ? `Pagina: ${aanvraag.pagina}` : null,
    ].filter(Boolean).join('\n')

    // Ontdubbelen: wie al een lopende kaart heeft (Opvolging of Offerte gestuurd,
    // zelfde e-mail of bedrijfsnaam), krijgt een notitie in plaats van een tweede kaart.
    // Niet te lezen is niet "geen kaart": dan nog één keer. Weigeren doen we een aanvraag daar nooit voor.
    const lees = () => admin.from('opdrachten').select('id, status, klant_vrij, omschrijving, client_id')
      .in('status', ['open', 'voorstel_gevraagd', 'voorstel_bezig', 'voorstel_klaar', 'voorstel_voorgelegd', 'interesse'])
      .order('created_at', { ascending: false }).limit(500)
    let lopend = await lees()
    if (lopend.error) lopend = await lees()
    const bestaand = ((lopend.data ?? []) as { id: string; klant_vrij: string | null; omschrijving: string | null }[]).find((o) =>
      bevatAdres(o.omschrijving, email) || zelfdeNaam(o.klant_vrij, bedrijf))
    if (bestaand) {
      // Met wie het stuurde erbij: op de bestaande kaart staan die gegevens misschien niet.
      // De aanvraag staat enkel in deze notitie: niet bewaard = eerlijk een fout aan de website.
      if (!(await voegNotitieToe(admin, bestaand.id, maakNotitie(contactRegels), 'systeem', null))) throw new Error(NIET_BEWAARD)
      return NextResponse.json({ ok: true, leadId: bestaand.id, opdrachtId: bestaand.id, bestaand: true })
    }

    // Bestaande klant (zelfde e-mail of bedrijfsnaam)? Dan de kaart aan dat dossier. Twee keer niet te lezen: een kaart
    // zonder klant, en dat staat er op het bord bij.
    const zoekKlant = () => klantVoorLead(admin, { email, bedrijf })
    const clientId = await zoekKlant().catch(zoekKlant).catch(() => null)

    const site = siteVan(b.site ?? b.merk ?? b.website_van)
    const diensten = dienstenVoorSite<DienstKey>(site, raadDiensten(`${dienst} ${bericht}`), 'ngs' as DienstKey)
    const merk = site === 'nextgensolutions' || site === 'nextgenmedia' ? site : bedrijfVan(null, diensten)
    const domein = domeinVoorSite(site)
    const verantwoordelijke = domein ? projectVerantwoordelijke(await leesInstellingen().then((i) => eigenaarVanDomein(i.werking, domein)).catch(() => null)) : null
    // Dezelfde aanvraag twee keer tegelijk (dubbelklik, een website die opnieuw stuurt) = één kaart: zelfde inhoud binnen tien minuten, zelfde id.
    const rij: Record<string, unknown> = {
      id: kaartId([bedrijf, naam, email, telefoon, dienst, bericht, site ?? '', String(Math.floor(Date.now() / 600_000))]),
      client_id: clientId, klant_vrij: clientId ? null : (bedrijf || naam),
      titel: (dienst || 'Websiteaanvraag').slice(0, 200), omschrijving: contactRegels.join('\n') || null,
      status: 'open', status_bron: 'handmatig', status_gewijzigd_op: new Date().toISOString(),
      bron: 'inbound', diensten, merk, datum: vandaagISO(),
      ...(site === 'nextgensolutions' || site === 'nextgenmedia' ? { bedrijf: site } : {}),
      ...(verantwoordelijke ? { verantwoordelijke } : {}),
    }
    let { data: nieuw, error } = await admin.from('opdrachten').insert(rij).select('id').single()
    if (error && /merk|datum|bron|diensten|bedrijf|could not find|column/i.test(error.message)) {
      delete rij.merk; delete rij.datum; delete rij.bedrijf
      ;({ data: nieuw, error } = await admin.from('opdrachten').insert(rij).select('id').single())
    }
    // De andere zet het bericht er zelf bij.
    if (error?.code === '23505') return NextResponse.json({ ok: true, leadId: rij.id, opdrachtId: rij.id, bestaand: true })
    if (error) throw new Error(error.message)
    const id = String((nieuw as { id: string }).id)
    // De kaart staat er; het bericht zelf zit in de notitie. Opnieuw versturen komt dan op dezelfde kaart.
    if (!(await voegNotitieToe(admin, id, maakNotitie(), 'systeem', null))) throw new Error(NIET_BEWAARD)
    return NextResponse.json({ ok: true, leadId: id, opdrachtId: id, bestaand: false })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err, 'leads.website') }, { status: 500 })
  }
}
