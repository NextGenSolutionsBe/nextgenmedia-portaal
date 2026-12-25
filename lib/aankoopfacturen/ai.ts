import 'server-only'
import { AI_MAX_MS, TijdOp, leesLezing, type Lezing } from './model'
import { soortenVoorAi } from './beroepskosten'
import { schoneJson } from '@/lib/schone-json'

// Een pdf uit de mail (of opgeladen) lezen: is het een factuur aan een van onze
// twee bedrijven, en zo ja wat staat erop, voor wie, en welke soort beroepskost.
// Enkel lezen; nakijken van het antwoord in leesLezing (lib/aankoopfacturen/model.ts).

const MODEL = () => process.env.BLOG_AI_MODEL || 'claude-sonnet-4-6'

export class AiFout extends Error {}

/**
 * `signal`: de ronde (afgebroken = TijdOp, de volgende ronde leest opnieuw).
 * `limietMs`: hoelang deze vraag mag duren (hoogstens AI_MAX_MS). Kreeg de pdf
 * de volle minuut en was hij nog niet gelezen, dan TijdOp met `zwaar`.
 */
export async function leesAankoopFactuur(pdf: Uint8Array, o: { onderwerp: string | null; van: string | null; bestandsnaam: string; vandaag: string; opgeladen?: boolean; uitMail?: boolean; signal?: AbortSignal; limietMs?: number }): Promise<Lezing | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new AiFout('AI niet geconfigureerd: ANTHROPIC_API_KEY ontbreekt in deze omgeving.')
  const herkomst = o.opgeladen
    ? `We laadden deze pdf zelf op ("${o.bestandsnaam.slice(0, 120)}").`
    : o.uitMail
      ? `Deze pdf is de tekst van een mail zonder bijlage (onderwerp "${(o.onderwerp ?? '').slice(0, 200)}", van ${o.van ?? 'onbekend'}). Het telt enkel als factuur als de mail ZELF de factuur of het ontvangstbewijs is: met een bedrag, een datum en van wie (bv. "Je factuur van Apple", een receipt van een abonnement). Nee als de mail enkel meldt dat er ergens anders een factuur klaarstaat (Peppol, een portaal, "bekijk of download je factuur via de link"), een bevestiging van een bestelling of abonnement zonder bedrag, een betalingsherinnering of een nieuwsbrief.`
      : `Mail: onderwerp "${(o.onderwerp ?? '').slice(0, 200)}", van ${o.van ?? 'onbekend'}, bestand "${o.bestandsnaam.slice(0, 120)}".`
  const prompt = `Wij zijn twee bedrijven, samen een marketingbureau in Hasselt:
- NextGen Agency BV, btw BE1044.961.303 (handelsnamen NextGenMedia en NextGenSolutions)
- de eenmanszaak van Bram Reinquin (NextGenMedia), btw BE1016.637.895
Vandaag is het ${o.vandaag}. ${herkomst}

Vraag 1: is dit een factuur of creditnota van een leverancier AAN een van onze twee bedrijven (die wij moeten betalen of al betaalden, voor de boekhouding)?
- Ja: een factuur, creditnota, of een kasticket/ontvangstbewijs met btw van een aankoop door ons (software, hosting, abonnement, materiaal, onderaanneming, huur …). Ook een factuur tussen onze twee bedrijven onderling.
- Nee: een factuur die WIJ uitschreven aan een klant (leverancier is NextGenMedia, NextGenSolutions, NextGen Agency of Bram Reinquin), een offerte, bestelbon, contract, algemene voorwaarden, brochure, nieuwsbrief, betalingsherinnering zonder de factuur zelf, rekeninguittreksel, loonbrief, of iets anders.

Vraag 2, enkel als het een factuur is:
- leverancier: de naam van het bedrijf dat factureert, kort (bv. "Level27", "Google Ireland", "Adobe")
- leverancier_btw: het btw-nummer van de leverancier zoals op de factuur, anders null
- klant_naam: aan wie de factuur gericht is (de klant of "Bill to"), zoals op de factuur
- klant_btw: het btw- of ondernemingsnummer van die klant zoals op de factuur (bv. "BE1044.961.303"), anders null. Neem nooit het nummer van de leverancier.
- omschrijving: één korte Nederlandse zin wat we kochten, met de periode als die er staat (bv. "Hosting en domeinen, december 2026", "Google Workspace-licenties november 2026")
- factuurnummer zoals op de factuur
- factuurdatum en vervaldatum: JJJJ-MM-DD (Belgische facturen schrijven dag/maand/jaar). Vervaldatum enkel als ze er staat of als er een betaaltermijn staat (bv. "30 dagen" na de factuurdatum: reken ze uit). Anders null.
- bedrag_incl en bedrag_excl: het totaal incl. en excl. btw als getal (bv. 1234.5), negatief bij een creditnota
- munt: drie letters (EUR, USD …)
- creditnota: true of false
- al_betaald: true als op de factuur staat dat ze al betaald is of vanzelf betaald wordt: "Paid", "Betaald", "Amount paid", "Payment received", betaald met kaart of PayPal, domiciliëring of automatische afschrijving, saldo 0, of een ontvangstbewijs (receipt)
- btw_verlegd: true als er geen btw aangerekend is omdat de btw verlegd is (bv. "reverse charge", "btw verlegd", "autoliquidation", "Article 196", of een leverancier uit een ander EU-land of buiten de EU zonder btw op de factuur)
- kost_soort: welke soort beroepskost dit is, één sleutel uit deze lijst:
${soortenVoorAi()}
  Twijfel je, kies "anders".
- kost_uitleg: één korte zin waarom die soort (bv. "Abonnement op muziek en beelden voor video's")
- zekerheid: 0 tot 1, hoe zeker je bent dat dit een factuur aan ons is

Verzin niets: wat er niet staat of niet leesbaar is = null.
Geef UITSLUITEND geldige JSON:
{"is_factuur": true, "leverancier": "Level27", "leverancier_btw": "BE0123456789", "klant_naam": "NextGen Agency BV", "klant_btw": "BE1044.961.303", "omschrijving": "Hosting en domeinen, december 2026", "factuurnummer": "F2026-12345", "factuurdatum": "2026-12-01", "vervaldatum": "2026-12-15", "bedrag_incl": 121.0, "bedrag_excl": 100.0, "munt": "EUR", "creditnota": false, "al_betaald": false, "btw_verlegd": false, "kost_soort": "software", "kost_uitleg": "Hosting van websites", "zekerheid": 0.95}
Geen factuur: {"is_factuur": false, "zekerheid": 0.9}`
  const data = Buffer.from(pdf).toString('base64')
  const limiet = Math.max(1_000, Math.min(AI_MAX_MS, o.limietMs ?? AI_MAX_MS))
  const eigen = AbortSignal.timeout(limiet)
  const signal = o.signal ? AbortSignal.any([o.signal, eigen]) : eigen
  // Afgebroken door de ronde of door de eigen limiet: geen storing van de AI, maar tijd op.
  const tijdOp = () => (o.signal?.aborted ? new TijdOp(false) : eigen.aborted ? new TijdOp(limiet >= AI_MAX_MS) : null)
  let res: Response
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      // Zonder halve tekens: een onderwerp kan midden in een emoji afgekapt zijn en dan weigert de AI de hele vraag.
      body: schoneJson(JSON.stringify({
        model: MODEL(), max_tokens: 1000,
        messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }, { type: 'text', text: prompt }] }],
      })),
      signal,
    })
  } catch (e) {
    throw tijdOp() ?? new AiFout(`Kan de AI-dienst niet bereiken: ${e instanceof Error ? e.message : 'netwerkfout'}`)
  }
  const json = await res.json().catch(() => null)
  // Afgebroken tijdens het lezen van het antwoord: nooit als "onleesbaar" tellen.
  const op = tijdOp()
  if (op) throw op
  if (!res.ok) {
    // Een pdf die de AI niet kan openen (beveiligd, te groot, te lang, kapot) is geen storing: die factuur bewaren we zonder lezing.
    const msg: string = json?.error?.message || `HTTP ${res.status}`
    if (res.status === 400 && /pdf|document|page|password|encrypt|too large|too long|size/i.test(msg)) return null
    throw new AiFout(`AI-fout (model ${MODEL()}): ${msg}`)
  }
  const text: string = (json?.content ?? []).map((b: { text?: string }) => b.text ?? '').join('')
  return leesLezing(text)
}
