import 'server-only'
import { btwStand } from '@/lib/facturen/factuur-document'
import { betaaltermijnVan } from '@/lib/bedrijven/betaaltermijn-server'
import { randomUUID } from 'node:crypto'
import { MERK_STIJL, mailMerkVan, type MailMerk } from '@/lib/merk-mail'
import { OFFERTE_BUCKET, type Offerte } from '@/lib/offertes'
import { OfferteFout, maakOfferte, leesOfferte, verwijderOfferte } from '@/lib/offertes-server'
import { leesPipelineKeuze } from '@/lib/opdrachten-keuze'
import { kaartBijWijziging, kaartVoorOfferte, ruimKaartVanConceptOp } from '@/lib/opdrachten-offertes'
import { controleerPipelineKeuze } from '@/lib/opdrachten-keuze-server'
import {
  leesInhoud, controleerOpmaak, berekenPrijs, volgendOffertenummer, isVerantwoordelijke, verantwoordelijkeNaam, FICHE_NAAR_DIENST,
  type OfferteInhoud, type Verantwoordelijke,
} from '@/lib/offerte-fiche'
import {
  OFFERTE_INSTELLINGEN_SLEUTEL, leesOfferteInstellingen, controleerOfferteInstellingen, offerteBedrijf, contactUitPersoneel,
  type OfferteInstellingen, type OfferteContact,
} from '@/lib/offerte-afzender'
import { maakOffertePdf } from '@/lib/offerte-pdf'
import { laadCatalogus } from '@/lib/bedrijven/server'
import { STANDAARD_CATALOGUS } from '@/lib/bedrijven/model'
import { minimumCheck, controleerReden } from '@/lib/financieel/fase7'
import { rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { alleRijen } from '@/lib/alle-rijen'

/**
 * Offertes opmaken in de app (serverkant). Een opgemaakte offerte is een
 * gewone offerte (zelfde tabel, link, mail, geopend, akkoord en kaart op
 * Projecten); enkel de pdf maakt de server zelf uit de invulfiches.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any; storage: { from: (b: string) => any } }

const nu = () => new Date().toISOString()
const vandaagBrussel = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ── Instellingen (contacten per verantwoordelijke, betalingstermijn) ────────

/** Niet te lezen = een fout: anders staat er een andere betalingstermijn op de offerte dan jullie instelden. */
export async function offerteInstellingen(admin: Admin): Promise<OfferteInstellingen> {
  const data = rijOfFout<{ value?: unknown } | null>(await admin.from('app_settings').select('value').eq('key', OFFERTE_INSTELLINGEN_SLEUTEL).maybeSingle())
  return leesOfferteInstellingen(data?.value)
}

/** De betalingstermijn op een offerte: die van het bedrijf, anders de instelling bij Offertes (de terugval). */
export async function offerteTermijn(admin: Admin, merk: MailMerk, oi?: OfferteInstellingen): Promise<number> {
  const terugval = (oi ?? await offerteInstellingen(admin)).betalingstermijn
  return betaaltermijnVan(admin, merk, terugval)
}

/** Termijn per bedrijf (voor Offertes → Instellingen). */
export async function offerteTermijnen(admin: Admin): Promise<Record<MailMerk, number>> {
  const oi = await offerteInstellingen(admin)
  const [media, solutions] = await Promise.all([offerteTermijn(admin, 'nextgenmedia', oi), offerteTermijn(admin, 'nextgensolutions', oi)])
  return { nextgenmedia: media, nextgensolutions: solutions }
}

export async function bewaarOfferteInstellingen(admin: Admin, b: unknown, door: string | null): Promise<OfferteInstellingen> {
  const v = controleerOfferteInstellingen(b)
  if (!v.ok) throw new OfferteFout(v.fout)
  const { error } = await admin.from('app_settings').upsert({ key: OFFERTE_INSTELLINGEN_SLEUTEL, value: v.waarde, updated_at: nu(), updated_by_email: door }, { onConflict: 'key' })
  if (error) throw new Error(error.message)
  return v.waarde
}

// ── Contactpersoon uit Personeel ────────────────────────────────────────────

const PERSONEEL_BUCKET = 'personeel'

/** Niet te lezen = een fout: anders krijgt de klant een offerte zonder de telefoon en het mailadres van zijn contactpersoon. */
async function personeelVan(admin: Admin, wie: Verantwoordelijke) {
  const { data, error } = await admin.from('personeel').select('voornaam, achternaam, functie, telefoon, email, profielfoto_pad, actief').ilike('voornaam', wie).order('actief', { ascending: false }).limit(1)
  stopBijLeesfout({ error })
  return ((data ?? [])[0] ?? null) as { voornaam: string | null; achternaam: string | null; functie: string | null; telefoon: string | null; email: string | null; profielfoto_pad: string | null } | null
}

/** Marco, Bram en Chiara zoals ze op de offerte komen (zonder foto), voor het formulier. */
export async function offerteContacten(admin: Admin): Promise<Record<Verantwoordelijke, OfferteContact>> {
  const [marco, bram, chiara] = await Promise.all((['marco', 'bram', 'chiara'] as const).map((wie) => personeelVan(admin, wie)))
  return { marco: contactUitPersoneel('marco', marco), bram: contactUitPersoneel('bram', bram), chiara: contactUitPersoneel('chiara', chiara) }
}

/** De contactpersoon met profielfoto (jpg of png) voor de pdf. Geen foto = initialen. */
async function contactMetFoto(admin: Admin, wie: Verantwoordelijke): Promise<{ contact: OfferteContact; foto: Uint8Array | null }> {
  const p = await personeelVan(admin, wie)
  let foto: Uint8Array | null = null
  if (p?.profielfoto_pad && /\.(jpe?g|png)$/i.test(p.profielfoto_pad)) {
    try {
      const { data } = await admin.storage.from(PERSONEEL_BUCKET).download(p.profielfoto_pad)
      if (data) foto = new Uint8Array(await (data as Blob).arrayBuffer())
    } catch { foto = null }
  }
  return { contact: contactUitPersoneel(wie, p), foto }
}

// ── Nummer ──────────────────────────────────────────────────────────────────

export async function volgendNummer(admin: Admin): Promise<string> {
  const jaar = Number(vandaagBrussel().slice(0, 4))
  // Alles: de databank geeft er per keer hoogstens 1000, en een mislukte lezing mag niet opnieuw bij 001 beginnen.
  const rijen = await alleRijen<{ offertenummer: string | null }>((van, tot) => admin.from('offertes').select('offertenummer').ilike('offertenummer', `OF-${jaar}-%`).order('id').range(van, tot))
  return volgendOffertenummer(rijen.map((r) => r.offertenummer), jaar)
}

async function nummerVrij(admin: Admin, nummer: string, behalve: string | null): Promise<boolean> {
  const r = await admin.from('offertes').select('id').ilike('offertenummer', nummer.replace(/[%_]/g, '')).limit(5)
  stopBijLeesfout(r)
  return !((r.data ?? []) as { id: string }[]).some((x) => x.id !== behalve)
}

// ── Klant ───────────────────────────────────────────────────────────────────

type KlantPdf = { naam: string; contact: string | null; email: string | null; telefoon: string | null; adres: string | null; btw: string | null; /** Geen Belgische btw: verlegd (EU) of niet onderworpen (buiten de EU). */ geenBtw?: 'verlegd' | 'buiten_eu' | null }

async function klantVoorPdf(admin: Admin, clientId: string | null, vrij: string | null): Promise<KlantPdf | null> {
  if (!clientId) return vrij ? { naam: vrij, contact: null, email: null, telefoon: null, adres: null, btw: null } : null
  const k = rijOfFout(await admin.from('clients').select('company_name, contact_name, email, telefoon, adres_straat, adres_postcode, adres_gemeente, adres_land, btw_nummer').eq('id', clientId).maybeSingle()) as Record<string, string | null> | null
  if (!k) return null
  const adres = [k.adres_straat, [k.adres_postcode, k.adres_gemeente].filter(Boolean).join(' ')].filter(Boolean).join(', ') || null
  const s = btwStand({ naam: k.company_name, btw: k.btw_nummer, land: k.adres_land })
  return { naam: k.company_name ?? vrij ?? 'Klant', contact: k.contact_name, email: k.email, telefoon: k.telefoon, adres, btw: k.btw_nummer, geenBtw: s.nul ? (s.regime === 'buiten_eu' ? 'buiten_eu' : 'verlegd') : null }
}

// ── Pdf ─────────────────────────────────────────────────────────────────────

export type PdfVraag = {
  inhoud: OfferteInhoud; merk: MailMerk; verantwoordelijke: Verantwoordelijke; nummer: string
  klant: KlantPdf; handtekening?: { png: Uint8Array; naam: string; op: string } | null; akkoord?: { naam: string; op: string } | null; voorbeeld?: boolean
}

export async function bouwOffertePdf(admin: Admin, v: PdfVraag): Promise<Uint8Array> {
  const [c, oi, b] = await Promise.all([
    contactMetFoto(admin, v.verantwoordelijke), offerteInstellingen(admin),
    admin.from('bedrijven').select('handelsnaam').eq('slug', v.merk).maybeSingle(),
  ])
  const bd = rijOfFout(b) as { handelsnaam?: string | null } | null
  // De betaaltermijn volgt het bedrijf (Instellingen → Diensten → Bedrijven); die van Offertes is enkel de terugval (versie 3, fase 6a).
  const termijn = await offerteTermijn(admin, v.merk, oi)
  // De handelsnaam van het bedrijf van de offerte ("NextGen Agency BV, handelsnaam NextGenSolutions").
  const bedrijf = { ...offerteBedrijf(MERK_STIJL[v.merk]), ...(bd?.handelsnaam?.trim() ? { handelsnaam: bd.handelsnaam.trim() } : {}) }
  return maakOffertePdf({
    merk: v.merk, bedrijf, contact: c.contact, foto: c.foto,
    betalingstermijn: termijn, klant: v.klant, inhoud: v.inhoud, nummer: v.nummer,
    handtekening: v.handtekening ?? null, akkoord: v.akkoord ?? null, voorbeeld: v.voorbeeld,
  })
}

/** Voorbeeld uit het formulier, zonder iets te bewaren. */
export async function voorbeeldPdf(admin: Admin, b: Record<string, unknown>): Promise<Uint8Array> {
  const inhoud = leesInhoud(b.inhoud)
  const clientId = typeof b.client_id === 'string' && UUID.test(b.client_id) ? b.client_id : null
  const klant = (await klantVoorPdf(admin, clientId, String(b.klant_naam ?? '').trim() || null)) ?? { naam: 'Klant', contact: null, email: null, telefoon: null, adres: null, btw: null }
  if (klant.geenBtw) inhoud.prijs.btw = '0'
  const verantwoordelijke = isVerantwoordelijke(b.verantwoordelijke) ? b.verantwoordelijke : 'bram'
  const nummer = String(inhoud.algemeen.offertenummer ?? '') || await volgendNummer(admin)
  return bouwOffertePdf(admin, { inhoud, merk: mailMerkVan(b.merk), verantwoordelijke, nummer, klant, voorbeeld: true })
}

async function bewaarPdf(admin: Admin, bytes: Uint8Array, nummer: string, klant: string): Promise<{ pad: string; naam: string }> {
  const naam = `Offerte ${nummer} ${klant}`.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._ -]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 100)
  const pad = `offertes/${randomUUID()}/${naam.replace(/\s+/g, '-') || 'offerte'}.pdf`
  const { error } = await admin.storage.from(OFFERTE_BUCKET).upload(pad, bytes, { contentType: 'application/pdf', upsert: false })
  if (error) throw new Error(`Pdf bewaren mislukt: ${error.message}`)
  return { pad, naam: `${naam}.pdf` }
}

// ── Bewaren ─────────────────────────────────────────────────────────────────

type Invoer = { inhoud: OfferteInhoud; merk: MailMerk; verantwoordelijke: Verantwoordelijke; clientId: string | null; klantNaam: string | null; opdrachtId: string | null; nummer: string }

async function leesInvoer(admin: Admin, b: Record<string, unknown>, behalve: string | null): Promise<Invoer> {
  const inhoud = leesInhoud(b.inhoud)
  const clientId = typeof b.client_id === 'string' && UUID.test(b.client_id) ? b.client_id : null
  const klantNaam = String(b.klant_naam ?? '').replace(/\s+/g, ' ').trim().slice(0, 160) || null
  const fouten = controleerOpmaak(inhoud, { klant: !!(clientId || klantNaam), verantwoordelijke: b.verantwoordelijke, vandaag: vandaagBrussel() })
  if (fouten.length) throw new OfferteFout(fouten[0].fout)
  if (!inhoud.algemeen.datum) inhoud.algemeen.datum = vandaagBrussel()
  // Een onderneming in het buitenland: zoals op de factuur, zonder Belgische btw.
  if ((await klantVoorPdf(admin, clientId, klantNaam))?.geenBtw) inhoud.prijs.btw = '0'
  let nummer = String(inhoud.algemeen.offertenummer ?? '').toUpperCase()
  if (!nummer) nummer = await volgendNummer(admin)
  if (!(await nummerVrij(admin, nummer, behalve))) throw new OfferteFout(`Offertenummer ${nummer} bestaat al. Het volgende vrije is ${await volgendNummer(admin)}.`, 409)
  inhoud.algemeen.offertenummer = nummer
  return {
    inhoud, merk: mailMerkVan(b.merk), verantwoordelijke: b.verantwoordelijke as Verantwoordelijke, clientId, klantNaam,
    opdrachtId: typeof b.opdracht_id === 'string' && UUID.test(b.opdracht_id) ? b.opdracht_id : null, nummer,
  }
}

const velden = (v: Invoer) => ({
  bron: 'opgemaakt', inhoud: v.inhoud, offertenummer: v.nummer, verantwoordelijke: v.verantwoordelijke,
  ontvanger_naam: String(v.inhoud.algemeen.contactpersoon ?? '') || undefined,
  ontvanger_email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v.inhoud.algemeen.email ?? '')) ? String(v.inhoud.algemeen.email) : undefined,
})

/**
 * De kaart op Projecten: diensten en verantwoordelijke uit de offerte. Een kaart
 * die deze offerte zelf aanmaakte, volgt altijd de gekozen diensten; een
 * bestaande kaart enkel als er nog geen diensten op staan.
 */
async function vulKaartAan(admin: Admin, opdrachtId: string | null, v: Invoer, offerteId?: string): Promise<void> {
  if (!opdrachtId) return
  const { data } = await admin.from('opdrachten').select('id, diensten, verantwoordelijke, aangemaakt_door_offerte').eq('id', opdrachtId).maybeSingle()
  const k = data as { diensten: string[] | null; verantwoordelijke: string | null; aangemaakt_door_offerte?: string | null } | null
  if (!k) return
  const patch: Record<string, unknown> = {}
  const eigen = !!offerteId && k.aangemaakt_door_offerte === offerteId
  if (eigen || !(k.diensten ?? []).length) patch.diensten = [...new Set(v.inhoud.diensten.map((d) => FICHE_NAAR_DIENST[d]))]
  if (!k.verantwoordelijke) patch.verantwoordelijke = verantwoordelijkeNaam(v.verantwoordelijke)
  if (Object.keys(patch).length) await admin.from('opdrachten').update({ ...patch, updated_at: nu() }).eq('id', opdrachtId)
}

type Minimum = { reden: string; redenen: string[]; minimum: number; honorarium: number } | 'niet_nagekeken' | null

/**
 * Minimumprijs en minimale marge per dienst (verbeterplan fase 7, punt 82):
 * onder het minimum mag, maar enkel met een reden. Die reden komt in de
 * tijdlijn van de offerte. Zonder minimum in de catalogus verandert er niets.
 */
async function bewaakMinimum(admin: Admin, v: { inhoud: OfferteInhoud }, excl: number, b: Record<string, unknown>): Promise<Minimum> {
  // Lukt het lezen niet, dan geeft laadCatalogus de standaard terug, en die heeft geen minimums. Nog één keer proberen;
  // daarna mag bewaren toch, maar de tijdlijn zegt dat het minimum niet nagekeken is.
  let cat = await laadCatalogus(admin as never)
  if (cat === STANDAARD_CATALOGUS) cat = await laadCatalogus(admin as never)
  if (cat === STANDAARD_CATALOGUS) return 'niet_nagekeken'
  const c = minimumCheck(v.inhoud.diensten, { excl }, v.inhoud.prijs, cat.diensten)
  if (!c.onder) return null
  const reden = controleerReden(b.minimum_reden)
  if (!reden) throw new OfferteFout(`${c.redenen[0]} Geef een reden om toch door te gaan.`, 422)
  return { reden, redenen: c.redenen, minimum: c.minimum, honorarium: c.honorarium }
}
async function logMinimum(admin: Admin, offerteId: string, m: Minimum, door: string | null) {
  if (!m) return
  const rij = m === 'niet_nagekeken' ? { soort: 'minimum_niet_nagekeken', meta: { door } } : { soort: 'onder_minimum', meta: { ...m, door } }
  try { await admin.from('offerte_events').insert({ offerte_id: offerteId, ...rij }) } catch { /* logboek is een extra */ }
}

/** Nieuwe opgemaakte offerte (concept). Daarna versturen via de MailComposer, zoals elke offerte. */
export async function maakOpgemaakteOfferte(admin: Admin, b: Record<string, unknown>, door: { userId: string | null; email: string | null }): Promise<Offerte> {
  const v = await leesInvoer(admin, b, null)
  // Pipeline (21 dec 2026): eerst nakijken, vóór er een pdf gemaakt wordt.
  const keuze = leesPipelineKeuze(b.pipeline_soort, v.opdrachtId)
  if (keuze) {
    const fout = await controleerPipelineKeuze(admin, keuze, { clientId: v.clientId, voor: 'offerte' })
    if (fout) throw new OfferteFout(fout, 422)
  }
  const klant = await klantVoorPdf(admin, v.clientId, v.klantNaam)
  if (!klant) throw new OfferteFout('Die klant bestaat niet.')
  // Een verstuurde offerte aanpassen = een kopie. Is die voor een andere klant of een ander bedrijf, dan hoort ze niet op dezelfde kaart.
  const bron = typeof b.kopie_van === 'string' && UUID.test(b.kopie_van) ? await leesOfferte(admin, b.kopie_van) : null
  if (bron?.opdracht_id && bron.opdracht_id === v.opdrachtId && (await kaartBijWijziging(admin, bron, { client_id: v.clientId, klant_naam: klant.naam, merk: v.merk, titel: String(v.inhoud.algemeen.projectnaam) })).wat !== 'blijft') v.opdrachtId = null
  const prijs = berekenPrijs(v.inhoud.prijs, v.inhoud.extra)
  const minimum = await bewaakMinimum(admin, v, prijs.excl, b)
  const bytes = await bouwOffertePdf(admin, { inhoud: v.inhoud, merk: v.merk, verantwoordelijke: v.verantwoordelijke, nummer: v.nummer, klant })
  const pdf = await bewaarPdf(admin, bytes, v.nummer, klant.naam)
  const o = await maakOfferte(admin, {
    titel: String(v.inhoud.algemeen.projectnaam), bedrag_excl: prijs.excl || null, geldig_tot: v.inhoud.algemeen.geldig_tot, merk: v.merk,
    eigen_pad: pdf.pad, eigen_naam: pdf.naam, client_id: v.clientId, klant_naam: v.clientId ? null : v.klantNaam, opdracht_id: v.opdrachtId,
    ...(keuze ? { pipeline_soort: keuze.soort } : {}),
  }, door)
  const extra = velden(v)
  let { data, error } = await admin.from('offertes').update({ ...extra, updated_at: nu() }).eq('id', o.id).select('*').single()
  if (error && /duplicate|unique/i.test(error.message)) {
    // Iemand nam hetzelfde nummer net in gebruik: deze offerte weer weg, opnieuw proberen geeft een nieuw nummer.
    await verwijderOfferte(admin, o.id, null).catch(() => null)
    throw new OfferteFout(`Offertenummer ${v.nummer} werd net gebruikt. Bewaar opnieuw: je krijgt het volgende nummer.`, 409)
  }
  if (error && /column|could not find/i.test(error.message)) ({ data, error } = await admin.from('offertes').update({ updated_at: nu() }).eq('id', o.id).select('*').single())
  if (error) {
    // Zonder de fiches is het een lege offerte: weer weg, anders staat er na opnieuw bewaren een dubbele.
    await verwijderOfferte(admin, o.id, null).catch(() => null)
    throw new Error(error.message)
  }
  await vulKaartAan(admin, (data as Offerte).opdracht_id, v, o.id).catch(() => null)
  await logMinimum(admin, o.id, minimum, door.email)
  return data as Offerte
}

/** Een concept aanpassen: nieuwe pdf, zelfde link. Verstuurd = vast; maak dan een kopie. */
export async function wijzigOpgemaakteOfferte(admin: Admin, id: string, b: Record<string, unknown>, door: string | null = null): Promise<Offerte> {
  const o = await leesOfferte(admin, id)
  if (!o) throw new OfferteFout('Offerte niet gevonden.', 404)
  if (o.bron !== 'opgemaakt') throw new OfferteFout('Deze offerte is een pdf; die pas je niet aan in de app.', 409)
  if (o.status !== 'concept') throw new OfferteFout('Een verstuurde offerte verandert niet meer. Maak een kopie en pas die aan.', 409)
  // Een offerte half van de ene en half van de andere wil niemand: paste een collega ze intussen aan, dan eerst herladen.
  if (typeof b.versie === 'string' && Date.parse(b.versie) !== Date.parse(o.updated_at ?? '')) throw new OfferteFout('Dit werd intussen aangepast. Herlaad de pagina.', 409)
  const v = await leesInvoer(admin, { ...b, client_id: b.client_id ?? o.client_id, klant_naam: b.klant_naam ?? o.klant_naam, opdracht_id: o.opdracht_id }, id)
  const klant = await klantVoorPdf(admin, v.clientId, v.klantNaam)
  if (!klant) throw new OfferteFout('Die klant bestaat niet.')
  const prijs = berekenPrijs(v.inhoud.prijs, v.inhoud.extra)
  const minimum = await bewaakMinimum(admin, v, prijs.excl, b)
  const kaart = await kaartBijWijziging(admin, o, { client_id: v.clientId, klant_naam: klant.naam, merk: v.merk, titel: String(v.inhoud.algemeen.projectnaam) })
  const bytes = await bouwOffertePdf(admin, { inhoud: v.inhoud, merk: v.merk, verantwoordelijke: v.verantwoordelijke, nummer: v.nummer, klant })
  const pdf = await bewaarPdf(admin, bytes, v.nummer, klant.naam)
  const concept = admin.from('offertes').update({
    ...velden(v), titel: String(v.inhoud.algemeen.projectnaam).slice(0, 160), bedrag_excl: prijs.excl || null, geldig_tot: v.inhoud.algemeen.geldig_tot,
    merk: v.merk, client_id: v.clientId, klant_naam: klant.naam, pdf_pad: pdf.pad, pdf_naam: pdf.naam, updated_at: nu(),
    ...(kaart.wat === 'los' ? { opdracht_id: null } : {}),
  }).eq('id', id).eq('status', 'concept')
  const { data, error } = await (o.updated_at ? concept.eq('updated_at', o.updated_at) : concept.is('updated_at', null)).select('*')
  if (error) throw new Error(error.message)
  const na = ((data ?? [])[0] ?? null) as Offerte | null
  if (!na) {
    await admin.storage.from(OFFERTE_BUCKET).remove([pdf.pad]).catch(() => {})
    // De pdf maken duurt even: intussen kan een collega ze bewaard of verstuurd hebben.
    const nog = (await leesOfferte(admin, id))?.status === 'concept'
    throw new OfferteFout(nog ? 'Dit werd intussen aangepast. Herlaad de pagina.' : 'Deze offerte werd intussen verstuurd. Maak een kopie om ze aan te passen.', 409)
  }
  if (o.pdf_pad !== pdf.pad) await admin.storage.from(OFFERTE_BUCKET).remove([o.pdf_pad]).catch(() => {})
  // Van de vorige kaart af: die van de nieuwe klant, of een nieuwe. Lukt dat even niet, dan doet het bord het bij het openen.
  if (kaart.wat === 'los') {
    na.opdracht_id = (await kaartVoorOfferte(admin, id).catch(() => null))?.opdrachtId ?? null
    // Bestond de vorige kaart enkel voor deze offerte, dan blijft ze niet leeg achter.
    if (na.opdracht_id) await ruimKaartVanConceptOp(admin, id, o.opdracht_id).catch(() => null)
  }
  if (na.opdracht_id) {
    const { error: kaartFout } = await admin.from('opdrachten').update({ bedrag_excl: prijs.excl || null, ...kaart.velden, updated_at: nu() }).eq('id', na.opdracht_id).eq('aangemaakt_door_offerte', id)
    if (kaartFout && kaart.wat === 'volgt') throw new OfferteFout('De offerte is bewaard, maar de kaart in de Pipeline volgde niet. Pas de klant of het bedrijf aan op de kaart.', 500)
    await vulKaartAan(admin, na.opdracht_id, v, id).catch(() => null)
  }
  await logMinimum(admin, id, minimum, door)
  return na
}

/** De reden voor een prijs onder het minimum bij een kopie (de knop vraagt er geen): die van het origineel, anders dat de prijs nog na te kijken is. */
export function kopieReden(reden: unknown, bron: string): string {
  const vorige = String(reden ?? '').replace(/^(Kopie: )+/, '').trim()
  return vorige ? `Kopie: ${vorige}` : `Kopie van ${bron}, prijs nog na te kijken`
}

/** Kopie van een opgemaakte offerte: nieuw nummer, datum vandaag, geldig 30 dagen, als concept. */
export function kopieInhoud(inhoud: unknown, vandaag: string, geldigTot: string): OfferteInhoud {
  const i = leesInhoud(inhoud)
  return { ...i, algemeen: { ...i.algemeen, offertenummer: '', datum: vandaag, geldig_tot: geldigTot } }
}
