import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient, requireStaff } from '@/lib/supabase/server'
import { safeMessage } from '@/lib/api-error'
import { weigerActie } from '@/lib/uitvoering/rechten-server'
import { leesAdminIdentiteit } from '@/lib/admin-identiteit'
import { vastVoor, magKlantKoppelen } from '@/lib/bedrijven/afscherming-server'
import { BEDRIJF_VAN_PAD, isUitvoeringBedrijf, type UitvoeringBedrijf } from '@/lib/uitvoering/model'
import {
  UitvoeringFout, laadBord, kaartDetail, wijzigKaart, notitie, archiveer, kiesSoort, voegLopendeToe, bewaarFases,
} from '@/lib/uitvoering/server'
import {
  werkVan, openTakenPerKaart, bewaarBriefing, leesBriefing, uploadLink, bewaarBestand, bewaarLink, haalBijlageWeg, bijlageAdres,
  nieuweTaak, taakKlaar, nieuwProject,
} from '@/lib/uitvoering/werk-server'
import {
  laadTijd, mijnTimer, geldVoorTimer, startTimer, stopTimer, handUren, wijzigUren, haalUrenWeg, zetFacturatie, koppelFactuur,
  syncUrenFacturen, minutenPerKaart, facturatiePerKaart, overzicht, mijnDag, urenExport, contractKandidaten, koppelContract, type Ik,
} from '@/lib/uitvoering/tijd-server'
import { periodeVan, isPeriodeSoort } from '@/lib/uitvoering/uren-export'
import { dagInBrussel, isFacturatieSoort, leesBedrag, zonderBedragen } from '@/lib/uitvoering/tijd'
import { schrijfWerkmap } from '@/lib/excel/xlsx-schrijf'
import { xlsxAntwoord } from '@/lib/excel/antwoord'

export const dynamic = 'force-dynamic'

/**
 * Projecten (30 nov 2026): de borden met het werk na de Pipeline.
 *  GET ?bedrijf=media|solutions[&archief=1]  → het bord
 *  GET ?kaart=<id>                           → één kaart met tijdlijn, briefing, bestanden en taken
 *  GET ?bijlage=<id>                         → een bestand (link van 2 minuten) of de website
 *  POST { actie: wijzig | notitie | archiveer | kies | toevoegen | fases | nieuw | briefing |
 *         bijlage.upload | bijlage.bewaar | bijlage.link | bijlage.weg | taak.nieuw | taak.klaar, … }
 * Tijd en rendabiliteit (4 dec 2026, lib/uitvoering/tijd-server.ts):
 *  GET ?tijd=<kaart> · ?lopend=1 · ?mijndag=1 (Dag afsluiten: je eigen uren) · ?rendabiliteit=solutions (zaakvoerders)
 *  GET ?export=uren&periode=dag|week|maand&datum=<yyyy-mm-dd>[&wie=iedereen]  → de uren als Excel
 *      (je eigen uren; iedereen enkel voor zaakvoerders)
 *  POST tijd.start | tijd.stop | tijd.hand | tijd.wijzig | tijd.weg (wie op het project staat of zaakvoerder)
 *       project.facturatie | project.contract | factuur.koppel | factuur.los | uren.sync (enkel zaakvoerders)
 *  GET ?contracten=<kaart> → contracten om aan het project te koppelen (enkel zaakvoerders)
 *  De kost per uur komt uit het tarief in Personeel.
 * Werk geven (2 dec 2026): briefing, bestanden en links, taken in de agenda van wie ze krijgt
 * en een project zonder Pipeline (`nieuw`). Medewerkers zien standaard hun eigen projecten (`ik`).
 * Toegang (de middleware liet enkel projecten, ngs_levering of nextgensolutions door):
 * Media met het recht projecten, Solutions met een van de drie; wie aan één bedrijf
 * vastzit, ziet enkel dat bord. Fases aanpassen: enkel zaakvoerders.
 */
async function toegang() {
  const user = await requireStaff()
  if (!user) return null
  const ident = await leesAdminIdentiteit().catch(() => null)
  const zaakvoerder = ident?.role === 'admin'
  const modules = ident?.modules ?? []
  const vast = zaakvoerder ? null : await vastVoor(user.id) // kan het niet gelezen worden, dan een fout en nooit beide borden
  const media = zaakvoerder || (modules.includes('projecten') && vast !== 'nextgensolutions')
  const solutions = zaakvoerder || (['projecten', 'ngs_levering', 'nextgensolutions'].some((m) => modules.includes(m)) && vast !== 'nextgenmedia')
  const wie: Ik = { userId: user.id, email: ident?.email ?? user.email ?? null, naam: ident?.naam ?? null, zaakvoerder }
  return { user, door: ident?.naam || user.email || null, ik: ident?.naam ?? null, wie, zaakvoerder, mag: (b: UitvoeringBedrijf) => (b === 'nextgenmedia' ? media : solutions) }
}

const fout = (e: unknown, plek: string) => e instanceof UitvoeringFout
  ? NextResponse.json({ error: e.message }, { status: e.status })
  : NextResponse.json({ error: safeMessage(e, plek) }, { status: 500 })

export async function GET(req: NextRequest) {
  try {
    const t = await toegang()
    if (!t) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const sp = req.nextUrl.searchParams
    const bijlage = sp.get('bijlage')
    if (bijlage) {
      const b = await bijlageAdres(admin, bijlage)
      if (!b || b.doel.soort !== 'kaart') return NextResponse.json({ error: 'Dit bestand bestaat niet meer.' }, { status: 404 })
      const { kaart: k } = await kaartDetail(admin, b.doel.id)
      if (!t.mag(k.bedrijf)) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
      return NextResponse.redirect(b.adres)
    }
    if (sp.get('lopend') === '1') {
      const lopend = await mijnTimer(admin, t.user.id)
      // Wat de timer per uur waard is (losse timer): geld enkel voor de zaakvoerders.
      const geld = lopend && t.zaakvoerder ? await geldVoorTimer(admin, lopend.id, lopend.kaart_id) : null
      return NextResponse.json({ lopend, geld, zaakvoerder: t.zaakvoerder }, { headers: { 'Cache-Control': 'no-store' } })
    }
    if (sp.get('export') === 'uren') {
      // Uren als Excel (5 dec 2026): je eigen uren, of als zaakvoerder die van het team.
      const soort = sp.get('periode')
      const periode = periodeVan(isPeriodeSoort(soort) ? soort : 'dag', sp.get('datum') ?? '', dagInBrussel(Date.now()))
      const werkmap = await urenExport(admin, t.wie, periode, sp.get('wie') === 'iedereen', (b) => isUitvoeringBedrijf(b) && t.mag(b))
      const x = schrijfWerkmap(werkmap)
      return xlsxAntwoord(x.buffer, x.bestandsnaam, x.mime)
    }
    if (sp.get('mijndag') === '1') {
      // Dag afsluiten: enkel je eigen uren, en de projecten van de borden die je ziet.
      return NextResponse.json({ ...(await mijnDag(admin, t.wie, (b) => isUitvoeringBedrijf(b) && t.mag(b))), zaakvoerder: t.zaakvoerder }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const tijd = sp.get('tijd')
    if (tijd) {
      const { kaart: k } = await kaartDetail(admin, tijd)
      if (!t.mag(k.bedrijf)) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
      return NextResponse.json(await laadTijd(admin, tijd, t.wie), { headers: { 'Cache-Control': 'no-store' } })
    }
    const contracten = sp.get('contracten')
    if (contracten) {
      if (!t.zaakvoerder) return NextResponse.json({ error: 'Enkel voor de zaakvoerders.' }, { status: 403 })
      return NextResponse.json({ contracten: await contractKandidaten(admin, contracten) }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const rend = sp.get('rendabiliteit')
    if (rend) {
      if (!t.zaakvoerder) return NextResponse.json({ error: 'Enkel voor de zaakvoerders.' }, { status: 403 })
      const b = BEDRIJF_VAN_PAD[rend] ?? (isUitvoeringBedrijf(rend) ? rend : null)
      if (!b) return NextResponse.json({ error: 'Kies Media of Solutions.' }, { status: 400 })
      return NextResponse.json({ projecten: await overzicht(admin, b, t.wie) }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const kaart = sp.get('kaart')
    if (kaart) {
      const d = await kaartDetail(admin, kaart)
      if (!t.mag(d.kaart.bedrijf)) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
      const [werk, brief] = await Promise.all([werkVan(admin, { soort: 'kaart', id: kaart }), leesBriefing(admin, kaart)])
      // Uurtarief, projectwaarde en factuurbedragen staan in de systeemregels van de tijdlijn: geld enkel voor de zaakvoerders.
      const notities = t.zaakvoerder ? d.notities : d.notities.map((n) => (n.soort === 'systeem' ? { ...n, tekst: zonderBedragen(n.tekst) } : n))
      return NextResponse.json({ ...d, notities, ...werk, ...brief }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const bedrijf = BEDRIJF_VAN_PAD[sp.get('bedrijf') ?? ''] ?? (isUitvoeringBedrijf(sp.get('bedrijf')) ? sp.get('bedrijf') as UitvoeringBedrijf : null)
    if (!bedrijf) return NextResponse.json({ error: 'Kies Media of Solutions.' }, { status: 400 })
    if (!t.mag(bedrijf)) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const [bord, taken] = await Promise.all([laadBord(admin, bedrijf, { archief: sp.get('archief') === '1' }), openTakenPerKaart(admin).catch(() => new Map<string, number>())])
    const ids = bord.kaarten.map((k) => k.id)
    const [minuten, facturatie] = await Promise.all([
      minutenPerKaart(admin, ids).catch(() => new Map<string, number>()),
      // Per uur of vaste prijs (Solutions en sinds 21 dec 2026 ook Media); het uurtarief enkel voor de zaakvoerders.
      facturatiePerKaart(admin, ids).catch(() => new Map()),
    ])
    return NextResponse.json({ ...bord, kaarten: bord.kaarten.map((k) => {
      const f = facturatie.get(k.id) as { soort: string; uurtarief: number | null } | undefined
      return { ...k, taken: taken.get(k.id) ?? 0, minuten: minuten.get(k.id) ?? 0, ...(f ? { facturatie: f.soort, uurtarief: t.zaakvoerder ? f.uurtarief : null } : {}) }
    }), zaakvoerder: t.zaakvoerder, ik: t.ik }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return fout(e, 'projecten.GET')
  }
}

export async function POST(req: NextRequest) {
  try {
    const t = await toegang()
    if (!t) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const geenRecht = await weigerActie(['projecten', 'ngs_levering', 'nextgensolutions'], b.actie)
    if (geenRecht) return geenRecht
    const admin = createAdminSupabaseClient()
    const actie = String(b.actie ?? '')

    if (actie === 'fases') {
      if (!t.zaakvoerder) return NextResponse.json({ error: 'Enkel de zaakvoerders passen de fases aan.' }, { status: 403 })
      return NextResponse.json({ ok: true, fases: await bewaarFases(admin, b.soort, b.fases, b.gezien) })
    }
    if (actie === 'nieuw') {
      // Een project zonder Pipeline: werk geven aan iemand, met of zonder klant.
      const bedrijf = BEDRIJF_VAN_PAD[String(b.bedrijf ?? '')] ?? (isUitvoeringBedrijf(b.bedrijf) ? b.bedrijf : null)
      if (!bedrijf || !t.mag(bedrijf)) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
      // Per uur of vaste prijs meteen bij het maken (13 dec 2026, Media sinds 21 dec 2026): enkel de zaakvoerders.
      const soortF = t.zaakvoerder && isFacturatieSoort(b.facturatie_soort) ? b.facturatie_soort : null
      const bedragF = soortF === 'uren' ? b.uurtarief : b.projectwaarde
      if (soortF && leesBedrag(bedragF, soortF === 'uren' ? 10_000 : 1_000_000) === undefined) {
        return NextResponse.json({ error: soortF === 'uren' ? 'Dat uurtarief klopt niet.' : 'Die projectwaarde klopt niet.' }, { status: 400 })
      }
      if (typeof b.client_id === 'string' && !(await magKlantKoppelen(t.user.id, b.client_id))) return NextResponse.json({ error: 'Deze klant hoort bij het andere bedrijf.' }, { status: 403 })
      const id = await nieuwProject(admin, { ...b, bedrijf }, t.door)
      // Het project staat er al: een fout hierna is een waarschuwing, anders maakt een tweede klik het nog eens.
      let waarschuwing: string | null = null
      if (soortF) {
        try { await zetFacturatie(admin, id, { soort: soortF, [soortF === 'uren' ? 'uurtarief' : 'projectwaarde']: bedragF }, t.door) }
        catch (e) { safeMessage(e, 'projecten.nieuw'); waarschuwing = 'De facturatie (per uur of vaste prijs) kon niet bewaard worden. Kijk ze na in het project.' }
      }
      return NextResponse.json({ ok: true, id, ...(waarschuwing ? { waarschuwing } : {}) })
    }
    // Tijd: de timer en eigen uren (de server kijkt per kaart na of je erop staat).
    if (actie === 'tijd.stop') return NextResponse.json({ ok: true, gestopt: await stopTimer(admin, t.wie, b.minuten, b.notitie) })
    if (actie === 'tijd.wijzig') { await wijzigUren(admin, String(b.regel_id ?? ''), b, t.wie); return NextResponse.json({ ok: true }) }
    if (actie === 'tijd.weg') { await haalUrenWeg(admin, String(b.regel_id ?? ''), t.wie); return NextResponse.json({ ok: true }) }
    if (actie === 'toevoegen') {
      const bedrijf = BEDRIJF_VAN_PAD[String(b.bedrijf ?? '')] ?? (isUitvoeringBedrijf(b.bedrijf) ? b.bedrijf : null)
      if (!bedrijf || !t.mag(bedrijf)) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
      return NextResponse.json({ ok: true, nieuw: await voegLopendeToe(admin, bedrijf, b.ids, b.soort, t.door) })
    }

    // Acties op één kaart: eerst nakijken of je dat bord mag zien.
    const id = String(b.id ?? '')
    const { kaart } = await kaartDetail(admin, id)
    if (!t.mag(kaart.bedrijf)) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    if (actie === 'wijzig') return NextResponse.json({ ok: true, kaart: await wijzigKaart(admin, id, b, t.door) })
    if (actie === 'notitie') return NextResponse.json({ ok: true, notitie: await notitie(admin, id, b.tekst, t.door) })
    if (actie === 'archiveer') { await archiveer(admin, id, b.terug === true, t.door); return NextResponse.json({ ok: true }) }
    if (actie === 'kies') return NextResponse.json({ ok: true, kaart: await kiesSoort(admin, id, b.soort, t.door) })
    const doel = { soort: 'kaart' as const, id }
    if (actie === 'briefing') { await bewaarBriefing(admin, id, b.json, b.tekst, b.gezien); return NextResponse.json({ ok: true }) }
    if (actie === 'bijlage.upload') return NextResponse.json({ ok: true, ...(await uploadLink(admin, doel, b.naam, b.grootte)) })
    if (actie === 'bijlage.bewaar') return NextResponse.json({ ok: true, id: await bewaarBestand(admin, doel, b, t.door) })
    if (actie === 'bijlage.link') return NextResponse.json({ ok: true, id: await bewaarLink(admin, doel, b.url, b.naam, t.door) })
    if (actie === 'bijlage.weg') { await haalBijlageWeg(admin, doel, b.bijlage_id); return NextResponse.json({ ok: true }) }
    if (actie === 'taak.nieuw') return NextResponse.json({ ok: true, id: await nieuweTaak(admin, doel, b, { bedrijf: kaart.bedrijf, client_id: kaart.client_id, klant: kaart.klant_naam || kaart.titel, door: t.door }) })
    if (actie === 'taak.klaar') { await taakKlaar(admin, doel, b.taak_id, b.klaar !== false, t.door); return NextResponse.json({ ok: true }) }
    if (actie === 'tijd.start') return NextResponse.json({ ok: true, ...(await startTimer(admin, id, t.wie)) })
    if (actie === 'tijd.hand') return NextResponse.json({ ok: true, id: await handUren(admin, id, b, t.wie) })
    if (['project.facturatie', 'project.contract', 'factuur.koppel', 'factuur.los', 'uren.sync'].includes(actie)) {
      if (!t.zaakvoerder) return NextResponse.json({ error: 'Enkel de zaakvoerders.' }, { status: 403 })
      if (actie === 'project.facturatie') { await zetFacturatie(admin, id, b, t.door); return NextResponse.json({ ok: true }) }
      if (actie === 'project.contract') { await koppelContract(admin, id, b.contract_id ?? null, t.door); return NextResponse.json({ ok: true }) }
      if (actie === 'uren.sync') return NextResponse.json({ ...(await syncUrenFacturen(admin, id, t.door)), gelukt: true })
      await koppelFactuur(admin, id, b.invoice_id, actie === 'factuur.koppel', t.door)
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Onbekende actie.' }, { status: 400 })
  } catch (e) {
    return fout(e, 'projecten.POST')
  }
}
