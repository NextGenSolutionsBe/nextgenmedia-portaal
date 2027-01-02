import 'server-only'
import { vormenVanPdf } from '@/lib/contracten/velden-uitlijnen-server'
import { lijnVeldenUit, lijnZoneUit } from '@/lib/contracten/velden-uitlijnen'
import { zelfdeVelden } from '@/lib/contracten/ons-velden'
import { stopBijLeesfout } from '@/lib/leesfout'
import { handtekeningenOns, zoneOfNull, type AlgemeenContract, type Zone } from './model'
import { leesAcVeldenAntwoord, leesVeldWaarden, naarZone, veldenNaAanpassing, type AcVeld, type VeldWaarden } from './velden'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = any

const MODEL = () => process.env.BLOG_AI_MODEL || 'claude-sonnet-4-6'
const AC_BUCKET = 'algemene-contracten'
/** De AI aanvaardt ±32 MB per vraag; base64 maakt het een derde groter. */
const MAX_LEZEN = 15 * 1024 * 1024

export class VeldFout extends Error {
  constructor(message: string, public status = 400) { super(message) }
}

/**
 * Velden en wat er al ingevuld is. Vóór de migratie: leeg (de rest van de module werkt gewoon).
 * Lukt het lezen niet, dan een fout: anders tekent iemand een document zonder zijn velden.
 */
export async function laadVelden(admin: Admin, id: string): Promise<{ velden: AcVeld[]; waarden: VeldWaarden; gezocht: boolean }> {
  const { data, error } = await admin.from('algemene_contracten').select('velden, veld_waarden, velden_gezocht_op').eq('id', id).maybeSingle()
  try { stopBijLeesfout({ error }) } catch (e) {
    console.error('[ac-velden:lezen]', e)
    throw new VeldFout('De velden konden niet gelezen worden. Probeer het zo opnieuw.', 503)
  }
  if (error || !data) return { velden: [], waarden: { ons: {}, partij: {} }, gezocht: false }
  const { saneerVelden } = await import('@/lib/contracten/ons-velden')
  return { velden: saneerVelden(data.velden), waarden: leesVeldWaarden(data.veld_waarden), gezocht: !!data.velden_gezocht_op }
}

function prompt(partijTekent: boolean): string {
  return `Je analyseert een document (contract, formulier, volmacht, verklaring, polis …) dat NextGen Agency BV ondertekent (handelsnamen NextGenMedia en NextGenSolutions, Hasselt; zaakvoerders Marco Castermans, Bram Reinquin en Chiara Walmagh)${partijTekent ? ', samen met een andere partij' : ''}. Zoek de invulvelden en de plaatsen voor de handtekeningen, en zet ze exact.

Geef UITSLUITEND geldige JSON:
{
  "fields": [
    { "label": "Datum", "type": "date", "page_number": 2, "x": 14, "y": 71.5, "width": 120, "height": 14, "required": true, "confidence": 0.9, "wie": "ons" }
  ],
  "handtekening_ons": { "page": 2, "x": 10, "y": 75, "width": 200, "height": 60 },
  "handtekening_partij": null
}

POSITIONERING, met meerdere ankers en niet enkel het labelwoord:
- Kijk naar (1) het label of de tekst, (2) de invullijn, puntjes of het kader, (3) de witruimte waar getypt moet worden.
- x,y = het BEGIN van de witte invulzone (net na het label of op de lijn), NIET op het labelwoord zelf; y = de bovenkant van waar de tekst hoort, op de invullijn.
- x en y in procent van links en van boven (0-100, decimalen mogen), width en height in punten, page_number vanaf 1.

Regels:
- type ∈ text | email | phone | date | number | checkbox
- "wie": "ons" = in te vullen door NextGen Agency BV of de zaakvoerder die tekent (naam, functie, datum, plaats, "opgemaakt te", btw- of ondernemingsnummer, adres van ons bedrijf, "gelezen en goedgekeurd"); "partij" = door de andere partij. Staat er maar één ondertekenaar en is dat NextGen Agency BV of "de ondergetekende", dan "ons". Bij twijfel "${partijTekent ? 'partij' : 'ons'}".
- Velden die al ingevuld zijn in het document: niet opnemen. Een handtekening is geen veld.
- "handtekening_ons" = waar NextGen Agency BV tekent; "handtekening_partij" = waar de andere partij tekent; null als er geen is.
- "confidence" = hoe zeker je bent van de POSITIE (0-1). Bij twijfel een lage confidence in plaats van een wilde gok.`
}

/**
 * De velden in de pdf laten zoeken (AI) en recht op de lijnen zetten (pdf zelf).
 * Wat al op de pdf staat blijft exact; de plaats van de handtekeningen enkel als
 * er nog geen gekozen was. `vanzelf` = het scherm begon zelf te zoeken: dan blijft ook
 * wat een collega intussen bewaarde. Enkel zaakvoerders (de route controleert).
 */
export async function zoekVelden(admin: Admin, c: AlgemeenContract & { bestand_pad: string; paginas: number | null }, vanzelf = false): Promise<{ velden: AcVeld[]; ons: Zone | null; partij: Zone | null }> {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new VeldFout('AI niet geconfigureerd in deze omgeving.', 503)
  const { data: bestand, error } = await admin.storage.from(AC_BUCKET).download(c.bestand_pad)
  if (error || !bestand) throw new VeldFout('De PDF werd niet gevonden in de opslag.', 404)
  const bytes = new Uint8Array(await bestand.arrayBuffer())
  if (!bytes.length || bytes.length > MAX_LEZEN) throw new VeldFout('Deze PDF is te groot om te laten lezen. Voeg de velden zelf toe.')
  const paginas = c.paginas ?? 1

  let res: Response
  try {
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: MODEL(), max_tokens: 4000,
        messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: Buffer.from(bytes).toString('base64') } }, { type: 'text', text: prompt(c.partij_nodig) }] }],
      }),
    })
  } catch { throw new VeldFout('Kan de AI-dienst niet bereiken.', 502) }
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new VeldFout(`AI-fout: ${json?.error?.message || `HTTP ${res.status}`}`, 502)
  const text: string = (json?.content ?? []).map((b: { text?: string }) => b.text ?? '').join('')
  const ai = leesAcVeldenAntwoord(text, paginas)

  // De exacte plek uit de pdf zelf (lijnen, puntjes, kaders); lukt dat niet, dan die van de AI.
  let gevonden = ai.velden, onsIn = ai.ons, partijIn = ai.partij
  try {
    const nrs = [...new Set([...ai.velden.map((f) => f.page_number), ...(ai.ons ? [ai.ons.page] : []), ...(ai.partij ? [ai.partij.page] : [])])]
    if (nrs.length) {
      const vormen = await vormenVanPdf(bytes, nrs)
      gevonden = lijnVeldenUit(ai.velden, vormen)
      onsIn = lijnZoneUit(ai.ons, vormen)
      partijIn = lijnZoneUit(ai.partij, vormen)
    }
  } catch (e) { console.warn('[ac-velden:uitlijnen]', e instanceof Error ? e.message : e) }

  const huidig = await laadVelden(admin, c.id)
  // Vanzelf gestart, en een collega zocht of zette intussen al velden: die blijven.
  const blijft = vanzelf && (huidig.gezocht || huidig.velden.length > 0)
  let velden = blijft ? huidig.velden : veldenNaAanpassing(huidig.velden, gevonden, huidig.waarden, paginas)
  if (!blijft) {
    const q = admin.from('algemene_contracten').update({ velden, velden_gezocht_op: new Date().toISOString() }).eq('id', c.id)
    const { data: gelukt, error: e1 } = await (vanzelf ? q.is('velden_gezocht_op', null) : q).select('id')
    if (e1) throw new VeldFout(e1.message, 500)
    if (vanzelf && !(gelukt ?? []).length) velden = (await laadVelden(admin, c.id)).velden
  }

  // Plaats van de handtekeningen: enkel als er nog niets gekozen of getekend is.
  const ons = naarZone(onsIn)
  let partij = naarZone(partijIn)
  const onsVrij = !c.ons_zone && !Object.keys(c.ons_zones ?? {}).length && !handtekeningenOns(c).length
  if (ons && onsVrij) await admin.from('algemene_contracten').update({ ons_zone: ons }).eq('id', c.id).is('ons_zone', null)
  const partijVrij = !c.partij_zone && !c.partij_getekend_op
  if (partijVrij) {
    if (partij) await admin.from('algemene_contracten').update({ partij_zone: partij }).eq('id', c.id).is('partij_zone', null)
    // Koos een collega intussen de plaats voor de andere partij, dan geldt die.
    const { data: nu } = await admin.from('algemene_contracten').select('partij_zone').eq('id', c.id).maybeSingle()
    partij = zoneOfNull(nu?.partij_zone) ?? partij
  }
  return { velden, ons: onsVrij ? ons : null, partij: partijVrij ? partij : null }
}

/** De plaats voor de andere partij die niemand verzette (de standaardplaats): enkel als er nog geen gekozen is. */
export async function bewaarStandaardplaats(admin: Admin, id: string, plaats: unknown) {
  const zone = zoneOfNull(plaats)
  if (!zone) return
  const { error } = await admin.from('algemene_contracten').update({ partij_zone: zone }).eq('id', id).is('partij_zone', null)
  if (error) throw new VeldFout(error.message, 500)
}

/** `gezien` = de velden zoals het scherm ze toonde: paste een collega ze intussen aan, dan blijven die staan. */
export function bewaakVelden(huidig: AcVeld[], gezien: unknown) {
  if (gezien !== undefined && !zelfdeVelden(huidig, gezien)) throw new VeldFout('Dit werd intussen aangepast. Herlaad de pagina.', 409)
}

/** Velden zoals iemand ze verplaatste, toevoegde of weghaalde (wat al op de pdf staat, blijft). */
export async function bewaarVelden(admin: Admin, id: string, paginas: number, nieuw: unknown, gezien?: unknown): Promise<AcVeld[]> {
  const huidig = await laadVelden(admin, id)
  bewaakVelden(huidig.velden, gezien)
  const velden = veldenNaAanpassing(huidig.velden, nieuw, huidig.waarden, paginas)
  const { error } = await admin.from('algemene_contracten').update({ velden }).eq('id', id)
  if (error) throw new VeldFout(error.message, 500)
  return velden
}
