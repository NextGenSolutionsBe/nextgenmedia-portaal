import { NextRequest, NextResponse } from 'next/server'
import { createAdminSupabaseClient } from '@/lib/supabase/server'
import { DATABANK_TIJDELIJK } from '@/lib/supabase/herkansing'
import { verwerkHerinneringen } from '@/lib/meetings/server'
import { cronToegang } from '@/lib/meetings/cron-toegang'
import { zorgVoorGsmMeldingen } from '@/lib/meetings/gsm-melding'
import { verwerkEvents } from '@/lib/events-server'
import { kopieerInstagramMedia, ontbrekendeMedia } from '@/lib/founders-media-server'
import { revalidatePath } from 'next/cache'
import { ruimOpleveringenOp } from '@/lib/opleveringen-server'
import { ruimAlgemeneContractenOp } from '@/lib/algemene-contracten/server'
import { zorgVoorDealKaarten } from '@/lib/sales/deal-kaarten-server'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * Herinneringsmails van meetings, elke vijf minuten. Daarna: de gsm-melding
 * (15 min vooraf) op komende afspraken die ze nog niet hebben, en Workshops &
 * events (herinnering 24 uur vooraf, hangende bevestigingen, gastenlijst in Google).
 *
 * Aangeroepen door pg_cron (job 'klantmeetings-herinneringen') met het geheim
 * uit cron_geheimen ('klantmeetings'); de Vercel-CRON_SECRET werkt als reserve.
 * Zonder geldig geheim gebeurt er niets.
 */
export async function POST(req: NextRequest) {
  const toegang = await cronToegang(req)
  if (toegang === 'onbereikbaar') {
    return NextResponse.json({ error: DATABANK_TIJDELIJK }, { status: 503, headers: { 'Retry-After': '30' } })
  }
  if (toegang === 'nee') return NextResponse.json({ error: 'Niet geautoriseerd' }, { status: 401 })
  try {
    const admin = createAdminSupabaseClient()
    const telling = await verwerkHerinneringen(admin)
    // Los van de mails: een haperende Google-agenda mag de herinneringen niet tegenhouden.
    const gsm = await zorgVoorGsmMeldingen(admin).catch((e) => {
      console.error('[cron:klantmeetings:gsm]', e)
      return { ingesteld: 0, mislukt: 0, fout: true }
    })
    const events = await verwerkEvents(admin).catch((e) => {
      console.error('[cron:klantmeetings:events]', e)
      return { fout: 1 }
    })
    // Opleveringen: bestanden die langer dan 3 dagen gedeeld zijn uit de opslag halen.
    const opleveringen = await ruimOpleveringenOp(admin).catch((e) => { console.error('[cron:klantmeetings:opleveringen]', e); return { fout: 1 } })
    // Branding: een goedgekeurde fase waarvan de factuur toen niet vrijkwam, alsnog bij Te factureren (vangnet).
    const branding = await import('@/lib/branding/server').then((m) => m.geefGoedgekeurdeBrandingVrij(admin)).catch((e) => { console.error('[cron:klantmeetings:branding]', e); return { fout: 1 } })
    // Facturen uit een getekend contract: wat bij het tekenen niet bewaard raakte, alsnog bij Te factureren (vangnet).
    const contractFacturen = await import('@/lib/facturatie/contract-plan-server').then((m) => m.planNietGelukteFacturen(admin)).catch((e) => { console.error('[cron:klantmeetings:contractfacturen]', e); return { fout: 1 } })
    // Getekende contracten: kwam het archief of de mail naar Legal er toen niet, dan alsnog, één keer per uur (vangnet).
    const ondertekeningen = new Date().getUTCMinutes() < 5
      ? await import('@/lib/contract-archief').then((m) => m.herstelOndertekeningen(admin)).catch((e) => { console.error('[cron:klantmeetings:ondertekeningen]', e); return { fout: 1 } })
      : null
    // Algemene contracten: bestanden zonder contract opruimen, één keer per uur.
    const algemeneContracten = new Date().getUTCMinutes() < 5
      ? await ruimAlgemeneContractenOp(admin).catch((e) => { console.error('[cron:klantmeetings:algemene-contracten]', e); return { fout: 1 } })
      : null
    // Contract-pdf's die gekozen werden maar nooit een contract werden (na twee dagen), ook één keer per uur.
    const vergetenPdfs = new Date().getUTCMinutes() < 5
      ? await import('@/lib/contracten/pdf-opgeladen-server').then((m) => m.ruimVergetenOpgeladenOp(admin)).catch((e) => { console.error('[cron:klantmeetings:opladen]', e); return { fout: 1 } })
      : null
    // Projecten per uur: het maanditem bij Te factureren bijhouden (vangnet naast de sync bij elke timer), één keer per uur.
    const uurprojecten = new Date().getUTCMinutes() < 5
      ? await import('@/lib/uitvoering/tijd-server').then((m) => m.syncAlleUurprojecten(admin)).catch((e) => { console.error('[cron:klantmeetings:uren]', e); return { fout: 1 } })
      : null
    // Boekhouding & Fiscaal: nieuwe periodes, de opvolging van vervallen verkoopfacturen en de agenda, één keer per uur.
    const fiscaal = new Date().getUTCMinutes() < 5
      ? await import('@/lib/fiscaal/server').then((m) => m.synchroniseer(admin)).then((r) => ({ nieuw: r.nieuw, bijgewerkt: r.bijgewerkt, fouten: r.fouten.length })).catch((e) => { console.error('[cron:klantmeetings:fiscaal]', e); return { fout: 1 } })
      : null
    // Verkoopfacturen naar Clearfacts: een mislukte kopie opnieuw (hoogstens 5 keer), één keer per uur.
    const clearfactsVerkoop = new Date().getUTCMinutes() < 5
      ? await import('@/lib/facturen/clearfacts-verkoop-server').then((m) => m.clearfactsVerkoopRonde(admin)).catch((e) => { console.error('[cron:klantmeetings:clearfacts-verkoop]', e); return { fout: 1 } })
      : null
    // Koppelingen en gevoelige gegevens die nog leesbaar in de databank staan alsnog versleutelen, één keer per uur.
    const versleuteld = new Date().getUTCMinutes() < 5
      ? await import('@/lib/versleutel-rest-server').then((m) => m.versleutelRest(admin)).catch(() => { console.error('[cron:klantmeetings:versleutelen] mislukt'); return { fout: 1 } })
      : null
    // Facturen → Agenda: per factuurdatum een taak "Factuur sturen" (vangnet naast de ronde na elke wijziging), om het kwartier.
    const factuurTaken = new Date().getUTCMinutes() % 15 < 5
      ? await import('@/lib/facturatie/factuur-taken-server').then((m) => m.syncFactuurTaken(admin)).catch((e) => { console.error('[cron:klantmeetings:factuur-taken]', e); return { fout: 1 } })
      : null
    // Akkoorden en handtekeningen → Agenda: een privétaak bij wie moet tekenen of goedkeuren (vangnet naast de ronde na elke wijziging), om het kwartier.
    const minuut = new Date().getUTCMinutes() % 15
    const akkoordTaken = minuut >= 5 && minuut < 10
      ? await import('@/lib/agenda/akkoord-taken-server').then((m) => m.syncAkkoordTaken(admin as never)).catch((e) => { console.error('[cron:klantmeetings:akkoord-taken]', e); return { fout: 1 } })
      : null
    // Bellijsten → Agenda: elke lead die nog teruggebeld moet worden, heeft een taak bij wie moet terugbellen (vangnet), om het kwartier.
    const terugbelTaken = minuut >= 10
      ? await import('@/lib/bellijsten/server').then((m) => m.zorgVoorTerugbelTaken(admin)).catch((e) => { console.error('[cron:klantmeetings:terugbel-taken]', e); return { fout: 1 } })
      : null
    // Projecten = één overzicht: elke deal van NextGenSolutions heeft een kaart die de fase volgt (vangnet).
    const dealKaarten = await zorgVoorDealKaarten(admin).catch((e) => { console.error('[cron:klantmeetings:deal-kaarten]', e); return { fout: 1 } })
    // Contentkalenders → Agenda (lijst "… CONTENTKALENDER" van de klant), vangnet naast de sync na elke wijziging.
    const contentAgenda = await import('@/lib/content/agenda-sync-server')
      .then((m) => m.syncAlleContentkalenders(admin, 12_000))
      .then((r) => ({ klanten: r.klanten, zonderLijst: r.fouten.length }))
      .catch((e) => { console.error('[cron:klantmeetings:content-agenda]', e); return { fout: 1 } })
    // Founders of Flanders: Instagram-video's die nog niet in de eigen opslag staan (hoogstens 2 per ronde).
    // Als laatste: een trage video mag de andere stappen niet ophouden.
    const founders = await (async () => {
      const { data } = await admin.from('founders_videos').select('id, embed, media_video_pad, media_status, media_bezig_sinds, media_opgehaald_op').not('embed', 'is', null)
      const ids = ontbrekendeMedia((data ?? []) as Record<string, unknown>[]).slice(0, 2)
      const r = await Promise.all(ids.map((id) => kopieerInstagramMedia(admin, id).catch(() => ({ ok: false }))))
      if (r.some((x) => x.ok)) revalidatePath('/portal/founders')
      return { opgehaald: r.filter((x) => x.ok).length, mislukt: r.filter((x) => !x.ok).length }
    })().catch((e) => { console.error('[cron:klantmeetings:founders]', e); return { fout: 1 } })
    return NextResponse.json({ ok: true, ...telling, gsm, events, founders, opleveringen, branding, contractFacturen, ondertekeningen, algemeneContracten, vergetenPdfs, uurprojecten, fiscaal, clearfactsVerkoop, versleuteld, factuurTaken, akkoordTaken, terugbelTaken, dealKaarten, contentAgenda })
  } catch (e) {
    console.error('[cron:klantmeetings]', e)
    return NextResponse.json({ ok: false, error: 'Herinneringen niet verwerkt' }, { status: 500 })
  }
}

export const GET = POST
