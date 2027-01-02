// Een verkoopfactuur via Peppol versturen met Recommand (https://docs.recommand.eu) — PUUR.
//
// Recommand is een erkend Peppol-toegangspunt. We sturen de factuur als JSON
// (Recommand maakt en valideert er de Peppol BIS 3-UBL van) met onze eigen pdf
// als bijlage. Peppol is in België verplicht tussen btw-plichtige ondernemingen;
// de app stuurt daarom enkel naar een Belgische klant met een geldig btw-nummer
// (Peppol-adres 0208:<ondernemingsnummer>). Al de rest krijgt de pdf.
// Getest in tests/factuur-pdf.test.ts.

import { berekenRegel, type FactuurRegel } from '@/lib/facturen/regels'
import { isValidBelgianBtw, normalizeBtw } from '@/lib/btw'
import { FACTUUR_AFZENDER, datumBe, docWoord, type BtwRegime, type FactuurDocument } from '@/lib/facturen/factuur-document'

/** Het Peppol-adres van een Belgische onderneming: 0208 + ondernemingsnummer (10 cijfers). */
export function peppolAdres(btw: string | null | undefined): string | null {
  const n = normalizeBtw(btw)
  return isValidBelgianBtw(n) ? `0208:${n.slice(2)}` : null
}

/** Waarom deze factuur niet via Peppol kan (null = het kan). */
export function waaromGeenPeppol(doc: { klant: { landCode: string | null; btwRuw: string | null }; regime: BtwRegime }): string | null {
  if (doc.regime !== 'binnenland' || doc.klant.landCode !== 'BE') return 'Peppol is enkel voor Belgische ondernemingen. Stuur deze factuur als pdf.'
  if (!doc.klant.btwRuw) return 'De klant heeft geen btw-nummer. Peppol is enkel voor ondernemingen; stuur deze factuur als pdf.'
  if (!peppolAdres(doc.klant.btwRuw)) return 'Het btw-nummer van de klant klopt niet. Kijk het na bij de klant.'
  return null
}

/** Eenheden van de app naar de codes van Peppol (UN/ECE Rec 20). */
const EENHEID: Record<string, string> = { uur: 'HUR', dag: 'DAY', maand: 'MON', km: 'KMT', stuk: 'C62', forfait: 'C62' }
export const peppolEenheid = (e: string) => EENHEID[e] ?? 'C62'

/** Getal als tekst met 2 decimalen, of meer (tot 4) als het moet. */
export function decimaal(n: number, max = 4): string {
  const twee = n.toFixed(2)
  if (Math.abs(Number(twee) - n) < 1e-9) return twee
  return String(Number(n.toFixed(max)))
}

/** Eén regel zoals Recommand ze verwacht; een korting wordt een korting op de regel. */
export function peppolRegel(r: FactuurRegel, i: number) {
  const netto = berekenRegel(r).excl
  const bruto = Math.round(r.aantal * r.prijs_excl * 100) / 100
  const korting = Math.round((bruto - netto) * 100) / 100
  const omschrijving = r.omschrijving && r.omschrijving !== r.artikel ? r.omschrijving : null
  return {
    id: String(i + 1),
    name: (r.artikel || r.omschrijving || `Regel ${i + 1}`).slice(0, 200),
    ...(omschrijving ? { description: omschrijving.slice(0, 1000) } : {}),
    quantity: decimaal(r.aantal),
    unitCode: peppolEenheid(r.eenheid),
    netPriceAmount: decimaal(r.prijs_excl),
    ...(korting >= 0.01 ? { discounts: [{ reasonCode: '95', reason: 'Korting', amount: korting.toFixed(2) }] } : {}),
    netAmount: netto.toFixed(2),
    vat: { category: 'S', percentage: r.btw_pct.toFixed(2) },
  }
}

/**
 * Bijlagen die Peppol toelaat (BIS Billing 3.0): pdf, png, jpeg, csv, xlsx en ods.
 * Andere bestanden (Word, zip …) gaan niet mee via Peppol.
 */
const PEPPOL_MIME: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ods: 'application/vnd.oasis.opendocument.spreadsheet',
}
/** Samen hoogstens 15 MB aan bijlagen naast de factuur zelf. */
export const PEPPOL_BIJLAGEN_MAX = 15 * 1024 * 1024
export function peppolMime(naam: string): string | null {
  const ext = (naam.split('.').pop() ?? '').toLowerCase()
  return PEPPOL_MIME[ext] ?? null
}
export type PeppolBijlageKeuze = { mee: { id: string; naam: string; mime: string; grootte: number }[]; niet: { naam: string; reden: string }[] }
/** Welke bijlagen van de factuur mee gaan via Peppol (in volgorde, tot het maximum). */
export function kiesPeppolBijlagen(rijen: { id: string; naam: string; grootte: number | null }[]): PeppolBijlageKeuze {
  const uit: PeppolBijlageKeuze = { mee: [], niet: [] }
  let totaal = 0
  for (const r of rijen) {
    const mime = peppolMime(r.naam)
    const grootte = Number(r.grootte) || 0
    if (!mime) { uit.niet.push({ naam: r.naam, reden: 'Peppol neemt enkel pdf, png, jpg, csv, xlsx en ods mee.' }); continue }
    if (totaal + grootte > PEPPOL_BIJLAGEN_MAX) { uit.niet.push({ naam: r.naam, reden: 'Samen meer dan 15 MB.' }); continue }
    totaal += grootte
    uit.mee.push({ id: r.id, naam: r.naam, mime, grootte })
  }
  return uit
}

/** De body voor POST /api/v1/{companyId}/send. De verkoper vult Recommand in uit het geregistreerde bedrijf. */
export function recommandFactuur(doc: FactuurDocument, pdf: { base64: string; bestandsnaam: string }, bijlagen: { naam: string; mime: string; base64: string }[] = []) {
  const adres = peppolAdres(doc.klant.btwRuw)
  if (!adres) throw new Error('Geen Peppol-adres voor deze klant.')
  const btw = normalizeBtw(doc.klant.btwRuw)
  const bestelling = doc.bestelbon ?? doc.referentie
  const note = [doc.bestelbon && doc.referentie ? `Uw referentie: ${doc.referentie}` : null, doc.opmerking, ...doc.vermeldingen].filter(Boolean).join('\n').slice(0, 1000)
  return {
    recipient: adres,
    documentType: 'invoice' as const,
    document: {
      invoiceNumber: doc.nummer,
      issueDate: doc.datum,
      dueDate: doc.vervaldatum,
      currency: 'EUR',
      ...(note ? { note } : {}),
      ...(bestelling ? { purchaseOrderReference: bestelling.slice(0, 200) } : {}),
      ...(doc.periodeVan && doc.periodeTot ? { billingPeriod: { startDate: doc.periodeVan, endDate: doc.periodeTot } } : {}),
      buyer: {
        name: doc.klant.naam,
        street: doc.klant.straat ?? '',
        city: doc.klant.gemeente ?? '',
        postalZone: doc.klant.postcode ?? '',
        country: 'BE',
        vatNumber: btw,
        enterpriseNumberScheme: '0208',
        enterpriseNumber: btw.slice(2),
      },
      paymentMeans: [{ paymentMethod: 'credit_transfer', reference: doc.mededeling ?? doc.nummer, iban: FACTUUR_AFZENDER.iban.replace(/\s+/g, '') }],
      paymentTerms: { note: `Te betalen binnen ${doc.betaaltermijn} dagen, uiterlijk op ${datumBe(doc.vervaldatum)}.` },
      lines: doc.regels.map(peppolRegel),
      attachments: [{
        id: doc.nummer.replace(/[^\x21-\x7E]/g, '').slice(0, 60) || 'factuur',
        mimeCode: 'application/pdf',
        filename: pdf.bestandsnaam.replace(/[^\x20-\x7E]/g, '_'),
        description: `${docWoord(doc)} ${doc.nummer}`,
        embeddedDocument: pdf.base64,
      }, ...bijlagen.map((b, i) => ({
        id: `BIJLAGE-${i + 1}`,
        mimeCode: b.mime,
        filename: b.naam.replace(/[^\x20-\x7E]/g, '_').slice(0, 200),
        description: b.naam.replace(/[^\x20-\x7E]/g, '_').slice(0, 100),
        embeddedDocument: b.base64,
      }))],
    },
  }
}

/** De body voor een creditnota: dezelfde koper, regels en bijlagen, met een verwijzing naar de factuur en zonder betaling. */
export function recommandCreditnota(doc: FactuurDocument, pdf: { base64: string; bestandsnaam: string }, bijlagen: { naam: string; mime: string; base64: string }[] = []) {
  if (!doc.credit) throw new Error('Dit is geen creditnota.')
  const { recipient, document: f } = recommandFactuur(doc, pdf, bijlagen)
  return {
    recipient, documentType: 'creditNote' as const,
    document: {
      creditNoteNumber: f.invoiceNumber, issueDate: f.issueDate, currency: f.currency,
      note: [`Creditnota op factuur ${doc.credit.nummer} van ${datumBe(doc.credit.datum)}.`, doc.credit.reden ? `Reden: ${doc.credit.reden}` : null, 'note' in f ? f.note : null].filter(Boolean).join('\n').slice(0, 1000),
      invoiceReferences: [{ id: doc.credit.nummer, issueDate: doc.credit.datum }],
      ...('purchaseOrderReference' in f ? { purchaseOrderReference: f.purchaseOrderReference } : {}),
      ...('billingPeriod' in f ? { billingPeriod: f.billingPeriod } : {}),
      buyer: f.buyer, lines: f.lines, attachments: f.attachments,
    },
  }
}

/** Sleutel tegen dubbel versturen: dezelfde factuur (item + nummer) vertrekt nooit twee keer. */
export function verzendSleutel(itemId: string, nummer: string): string {
  return `ngm-factuur-${itemId}-${nummer}`.replace(/[^\x21-\x7E]/g, '_').slice(0, 255)
}

/** Zo lang wacht een verzending zonder uitkomst; daarna mag dezelfde factuur opnieuw, met dezelfde sleutel. */
export const PEPPOL_WACHT_MS = 3 * 60_000
/** Loopt deze verzending nog, of is het te vroeg voor een nieuwe poging? */
export const nogBezig = (v: { status: string; created_at: string; updated_at?: string | null } | null | undefined, nu = Date.now()): boolean =>
  v?.status === 'bezig' && nu - new Date(v.updated_at ?? v.created_at).getTime() < PEPPOL_WACHT_MS

/** De foutmeldingen van Recommand als lijst (elke melding noemt zelf het veld). */
export function recommandFouten(j: unknown): string[] {
  const o = (j && typeof j === 'object' ? j : {}) as { errors?: Record<string, unknown>; deliveries?: { failure?: { message?: string | null } | null }[] }
  const uit: string[] = []
  for (const v of Object.values(o.errors ?? {})) {
    for (const m of Array.isArray(v) ? v : [v]) if (typeof m === 'string' && m.trim()) uit.push(m.trim())
  }
  for (const d of o.deliveries ?? []) if (d?.failure?.message) uit.push(d.failure.message)
  return [...new Set(uit)].slice(0, 12)
}

export type LeverStatus = 'pending' | 'delivered' | 'failed'
export const LEVER_LABEL: Record<LeverStatus, string> = { pending: 'onderweg', delivered: 'afgeleverd', failed: 'niet afgeleverd' }
export const isLeverStatus = (v: unknown): v is LeverStatus => v === 'pending' || v === 'delivered' || v === 'failed'
