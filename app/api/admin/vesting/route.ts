import { leesGetal } from '@/lib/getal'
import { safeMessage } from '@/lib/api-error'
import { lijstOfFout, nietTeLezen, rijOfFout, stopBijLeesfout } from '@/lib/leesfout'
import { NextRequest, NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { createAdminSupabaseClient, requireAdmin } from '@/lib/supabase/server'
import { logAudit, requestMeta } from '@/lib/audit'
import { volgendNr, wamSchema, planTermijnSync, contractSchema, stelKoppelingenVoor, factuurUitRij, DIENSTEN, FREQUENTIES, herkomstVan, controleerVerdeling, type Frequentie, type BestaandeTermijn, type Contract, type GekoppeldeFactuur } from '@/lib/vesting'
import { inclFromExcl } from '@/lib/invoices'
import { akkoordVan, laadVestingData } from '@/lib/vesting-data-server'
import { metAkkoordTaken } from '@/lib/agenda/akkoord-taken-server'
import { dagBrussel } from '@/lib/personeel/tijd'

export const dynamic = 'force-dynamic'

/**
 * Vestigingsprincipe — contracten, WAM-portefeuille, kosten en instellingen.
 *
 * ADMIN-ONLY. Hier staat de aandelenverdeling tussen de zaakvoerders; dat is
 * niets voor een setter of een medewerker, ook niet om te lezen.
 *
 * Eén route met een `resource`-veld in plaats van vijf routes: de tabellen
 * hebben exact dezelfde levenscyclus (toevoegen, wijzigen, verwijderen) en één
 * scherm bedient ze allemaal. Elke resource heeft een eigen witte lijst van
 * velden — wat daar niet op staat, komt niet in de databank.
 *
 * WAM-facturatie: een WAM-klant heeft een facturatieschema (start, looptijd,
 * bedrag per factuur, frequentie). Daaruit worden TERMIJNEN afgeleid. Een
 * termijn die nog 'gepland' is volgt het schema; zodra er een factuur voor
 * bestaat (gefactureerd/betaald) raakt het schema er nooit meer aan.
 */

type Resource = 'contract' | 'wam' | 'kost' | 'instellingen' | 'termijn' | 'contracttermijn'
const TABEL: Record<Resource, string> = {
  contract: 'vesting_contracten', wam: 'vesting_wam', kost: 'vesting_wam_kosten',
  instellingen: 'vesting_instellingen', termijn: 'vesting_wam_termijnen',
  contracttermijn: 'vesting_contract_termijnen',
}

const STATUSSEN = ['actief', 'voltooid', 'stopgezet', 'niet_betaler']
const MODELLEN = ['maandcontract', 'eenmalig']
const TERMIJN_STATUSSEN = ['gepland', 'gefactureerd', 'betaald', 'geannuleerd']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const tekst = (v: unknown): string | null => { const s = String(v ?? '').trim(); return s || null }
const uuid = (v: unknown): string | null => { const s = tekst(v); return s && UUID.test(s) ? s : null }
const getal = (v: unknown): number | null => leesGetal(v)
const datum = (v: unknown): string | null => {
  const s = tekst(v); if (!s) return null
  const d = new Date(s.slice(0, 10) + 'T00:00:00')
  return Number.isFinite(d.getTime()) ? s.slice(0, 10) : null
}
const ja = (v: unknown): boolean => v === true || v === 'true' || v === 'ja' || v === 1 || v === '1'
const vandaag = () => dagBrussel(new Date())

type Admin = ReturnType<typeof createAdminSupabaseClient>

/** De velden van één resource uit het verzoek halen — en NIETS anders. */
function velden(resource: Resource, b: Record<string, unknown>, bijAanmaak: boolean): { rij: Record<string, unknown>; fout?: string } {
  const rij: Record<string, unknown> = {}
  const heeft = (k: string) => b[k] !== undefined

  if (resource === 'contract') {
    if (heeft('klant')) rij.klant = tekst(b.klant)
    if (heeft('client_id')) rij.client_id = uuid(b.client_id)
    if (heeft('contract_id')) rij.contract_id = uuid(b.contract_id)
    if (heeft('ondertekend_op')) rij.ondertekend_op = datum(b.ondertekend_op)
    if (heeft('start_dienst')) rij.start_dienst = datum(b.start_dienst)
    if (heeft('einde_dienst')) rij.einde_dienst = datum(b.einde_dienst)
    if (heeft('dienst')) rij.dienst = tekst(b.dienst)
    if (heeft('facturatiemodel')) rij.facturatiemodel = MODELLEN.includes(String(b.facturatiemodel)) ? b.facturatiemodel : 'maandcontract'
    if (heeft('maandbedrag')) rij.maandbedrag = getal(b.maandbedrag)
    if (heeft('duur_maanden')) rij.duur_maanden = getal(b.duur_maanden)
    if (heeft('handmatige_totaalwaarde')) rij.handmatige_totaalwaarde = getal(b.handmatige_totaalwaarde)
    if (heeft('uitgesloten_kosten')) rij.uitgesloten_kosten = getal(b.uitgesloten_kosten) ?? 0
    if (heeft('status')) rij.status = STATUSSEN.includes(String(b.status)) ? b.status : 'actief'
    if (heeft('betalingen_op_schema')) rij.betalingen_op_schema = ja(b.betalingen_op_schema)
    if (heeft('appointment_door_marco')) rij.appointment_door_marco = ja(b.appointment_door_marco)
    if (heeft('closed_door_marco')) rij.closed_door_marco = ja(b.closed_door_marco)
    if (heeft('toerekening_pct')) {
      // Leeg = automatisch (50% appointment + 50% closing).
      const p = b.toerekening_pct === null || b.toerekening_pct === '' ? null : getal(b.toerekening_pct)
      if (p !== null && (p < 0 || p > 100)) return { rij, fout: 'Het percentage ligt tussen 0 en 100.' }
      rij.toerekening_pct = p === null ? null : Math.round(p * 100) / 100
    }
    if (heeft('lead_soort')) {
      // 'outbound' of een soort inbound; leeg = nog niet aangeduid (rekent als outbound: afspraak + closing).
      const l = b.lead_soort === null || b.lead_soort === '' ? null : herkomstVan(b.lead_soort)
      if (b.lead_soort && !l) return { rij, fout: 'Onbekende soort lead.' }
      rij.lead_soort = l
    }
    if (heeft('verdeling')) {
      // Opgesplitst per dienst: bedrag en rol van Marco per dienst. Leeg = niet opgesplitst.
      const v = controleerVerdeling(b.verdeling)
      if (v.fout) return { rij, fout: v.fout }
      rij.verdeling = v.verdeling
    }
    if (heeft('meetellend_vast')) {
      // Klant vroeger gestopt: het bedrag dat effectief meetelt, altijd met een beschrijving.
      const v = b.meetellend_vast === null || b.meetellend_vast === '' ? null : getal(b.meetellend_vast)
      if (b.meetellend_vast !== null && b.meetellend_vast !== '' && (v === null || v < 0)) return { rij, fout: 'Geef een geldig bedrag (excl. btw).' }
      if (v !== null && v > 10_000_000) return { rij, fout: 'Dat bedrag is te groot.' }
      const uitleg = typeof b.meetellend_uitleg === 'string' ? b.meetellend_uitleg.trim().slice(0, 2000) : ''
      if (v !== null && uitleg.length < 5) return { rij, fout: 'Schrijf erbij waarom dit bedrag meetelt.' }
      rij.meetellend_vast = v === null ? null : Math.round(v * 100) / 100
      rij.meetellend_uitleg = v === null ? null : uitleg
      if (v !== null) rij.status = 'stopgezet'
    }
    if (heeft('laatste_betaalde_maand')) rij.laatste_betaalde_maand = datum(b.laatste_betaalde_maand)
    if (heeft('reden_stop')) rij.reden_stop = tekst(b.reden_stop)
    if (heeft('betaald_bij_stop')) {
      // Vroegtijdig stopgezet: wat de klant werkelijk betaalde. Leeg = nog niet ingevuld (telt €0).
      const v = b.betaald_bij_stop === null || b.betaald_bij_stop === '' ? null : getal(b.betaald_bij_stop)
      if (v !== null && v < 0) return { rij, fout: 'Het betaalde bedrag kan niet negatief zijn.' }
      if (b.betaald_bij_stop !== null && b.betaald_bij_stop !== '' && v === null) return { rij, fout: 'Geef een geldig bedrag.' }
      rij.betaald_bij_stop = v === null ? null : Math.round(v * 100) / 100
    }
    if (heeft('notitie')) rij.notitie = tekst(b.notitie)
    if (heeft('nr')) rij.nr = tekst(b.nr)

    if (bijAanmaak) {
      if (!rij.klant) return { rij, fout: 'Klant is verplicht.' }
      // Zonder datum enkel bij een gekoppeld contract dat de klant nog moet tekenen:
      // de datum komt dan uit Contracten zodra het getekend is.
      if (!rij.ondertekend_op && !rij.contract_id) return { rij, fout: 'De ondertekeningsdatum is verplicht — die bepaalt het contractjaar.' }
    }
    if (rij.dienst && !(DIENSTEN as readonly string[]).includes(String(rij.dienst))) rij.dienst = 'Andere'
    // Een stop zonder laatste betaalde maand is onvolledig, maar niet fout:
    // dan telt de hele contractwaarde als uitgevallen. Dat toont het scherm.
    return { rij }
  }

  if (resource === 'wam') {
    if (heeft('klant')) rij.klant = tekst(b.klant)
    if (heeft('client_id')) rij.client_id = uuid(b.client_id)
    if (heeft('contract_id')) rij.contract_id = uuid(b.contract_id)
    if (heeft('contractwaarde')) rij.contractwaarde = getal(b.contractwaarde) ?? 0
    if (heeft('netto_ontvangen')) rij.netto_ontvangen = getal(b.netto_ontvangen) ?? 0
    if (heeft('status')) rij.status = STATUSSEN.includes(String(b.status)) ? b.status : 'actief'
    if (heeft('betalingen_op_schema')) rij.betalingen_op_schema = ja(b.betalingen_op_schema)
    if (heeft('notitie')) rij.notitie = tekst(b.notitie)
    if (heeft('nr')) rij.nr = tekst(b.nr)
    // Het facturatieschema.
    if (heeft('start_datum')) rij.start_datum = datum(b.start_datum)
    if (heeft('contract_maanden')) rij.contract_maanden = getal(b.contract_maanden)
    if (heeft('bedrag_per_factuur')) rij.bedrag_per_factuur = getal(b.bedrag_per_factuur)
    if (heeft('frequentie')) rij.frequentie = FREQUENTIES.some((f) => f.key === b.frequentie) ? (b.frequentie as Frequentie) : null
    if (heeft('btw_pct')) rij.btw_pct = getal(b.btw_pct) ?? 21
    if (heeft('omschrijving')) rij.omschrijving = tekst(b.omschrijving)
    if (bijAanmaak && !rij.klant) return { rij, fout: 'Klant is verplicht.' }
    if (rij.bedrag_per_factuur !== undefined && rij.bedrag_per_factuur !== null && Number(rij.bedrag_per_factuur) < 0) return { rij, fout: 'Het bedrag per factuur kan niet negatief zijn.' }
    return { rij }
  }

  if (resource === 'kost') {
    if (heeft('datum')) rij.datum = datum(b.datum)
    if (heeft('omschrijving')) rij.omschrijving = tekst(b.omschrijving)
    if (heeft('bedrag')) rij.bedrag = getal(b.bedrag) ?? 0
    if (bijAanmaak && !rij.omschrijving) return { rij, fout: 'Omschrijving is verplicht.' }
    return { rij }
  }

  if (resource === 'termijn') {
    if (bijAanmaak && heeft('wam_id')) rij.wam_id = uuid(b.wam_id)
    if (heeft('periode')) { const p = tekst(b.periode)?.slice(0, 7) ?? null; rij.periode = p && /^\d{4}-\d{2}$/.test(p) ? p : null }
    if (heeft('factuurdatum')) rij.factuurdatum = datum(b.factuurdatum)
    if (heeft('bedrag_excl')) rij.bedrag_excl = getal(b.bedrag_excl)
    if (heeft('btw_pct')) rij.btw_pct = getal(b.btw_pct) ?? 21
    if (heeft('status')) rij.status = TERMIJN_STATUSSEN.includes(String(b.status)) ? b.status : 'gepland'
    if (heeft('betaald_op')) rij.betaald_op = datum(b.betaald_op)
    if (heeft('notitie')) rij.notitie = tekst(b.notitie)
    if (bijAanmaak) {
      if (!rij.wam_id) return { rij, fout: 'wam_id ontbreekt.' }
      if (!rij.factuurdatum) return { rij, fout: 'De factuurdatum is verplicht.' }
      if (!rij.bedrag_excl || Number(rij.bedrag_excl) <= 0) return { rij, fout: 'Het bedrag is verplicht.' }
      if (!rij.periode) rij.periode = String(rij.factuurdatum).slice(0, 7)
    }
    if (rij.bedrag_excl !== undefined && rij.bedrag_excl !== null && Number(rij.bedrag_excl) < 0) return { rij, fout: 'Het bedrag kan niet negatief zijn.' }
    return { rij }
  }

  if (resource === 'contracttermijn') {
    if (bijAanmaak && heeft('contract_id')) rij.contract_id = uuid(b.contract_id)
    if (heeft('periode')) { const p = tekst(b.periode)?.slice(0, 7) ?? null; rij.periode = p && /^\d{4}-\d{2}$/.test(p) ? p : null }
    if (heeft('factuurdatum')) rij.factuurdatum = datum(b.factuurdatum)
    if (heeft('bedrag_excl')) rij.bedrag_excl = getal(b.bedrag_excl)
    if (heeft('btw_pct')) rij.btw_pct = getal(b.btw_pct) ?? 21
    if (heeft('status')) rij.status = TERMIJN_STATUSSEN.includes(String(b.status)) ? b.status : 'gepland'
    if (heeft('betaald_op')) rij.betaald_op = datum(b.betaald_op)
    if (heeft('in_contract')) rij.in_contract = ja(b.in_contract)
    if (heeft('invoice_id')) rij.invoice_id = uuid(b.invoice_id)
    if (heeft('notitie')) rij.notitie = tekst(b.notitie)
    if (bijAanmaak) {
      if (!rij.contract_id) return { rij, fout: 'contract_id ontbreekt.' }
      if (!rij.factuurdatum) return { rij, fout: 'De factuurdatum is verplicht.' }
      if (!rij.bedrag_excl || Number(rij.bedrag_excl) <= 0) return { rij, fout: 'Het bedrag is verplicht.' }
      if (!rij.periode) rij.periode = String(rij.factuurdatum).slice(0, 7)
    }
    if (rij.bedrag_excl !== undefined && rij.bedrag_excl !== null && Number(rij.bedrag_excl) < 0) return { rij, fout: 'Het bedrag kan niet negatief zijn.' }
    return { rij }
  }

  // instellingen
  for (const k of ['max_aandeel_marco', 'vast_aandeel_chiara', 'startaandeel_marco', 'startaandeel_bram',
    'wam_bedrag_per_pct', 'wam_max_aandeel', 'regulier_tarief', 'einde_goedkope_schijf',
    'jaar1_tarief', 'jaar2_tarief', 'jaar3_tarief']) {
    if (heeft(k)) { const g = getal(b[k]); if (g !== null) rij[k] = g }
  }
  for (const k of ['jaar1_start', 'jaar1_eind', 'jaar2_start', 'jaar2_eind', 'jaar3_start', 'jaar3_eind']) {
    if (heeft(k)) { const d = datum(b[k]); if (d) rij[k] = d }
  }
  return { rij }
}

function resourceVan(v: unknown): Resource | null {
  return v === 'contract' || v === 'wam' || v === 'kost' || v === 'instellingen' || v === 'termijn' || v === 'contracttermijn' ? v : null
}

// Veerkrachtig insert: een (nog niet gemigreerde) kolom die ontbreekt wordt
// weggelaten en het insert opnieuw geprobeerd — zelfde aanpak als bij Facturen.
async function veiligInsertId(admin: Admin, tabel: string, rij: Record<string, unknown>): Promise<string> {
  const r: Record<string, unknown> = { ...rij }
  for (let i = 0; i < 6; i++) {
    const { data, error } = await admin.from(tabel).insert(r).select('id').single()
    if (!error) return data.id as string
    const kol = String(error.message || '').match(/Could not find the '([^']+)' column/)?.[1]
    if (kol && kol in r) { delete r[kol]; continue }
    throw new Error(error.message)
  }
  throw new Error('Insert mislukt')
}

/** Het schema zoals het uit een vesting_wam-rij volgt. */
function schemaVan(wam: Record<string, unknown> | null | undefined) {
  if (!wam) return []
  return wamSchema({
    start_datum: (wam.start_datum as string | null) ?? null,
    contract_maanden: getal(wam.contract_maanden),
    bedrag_per_factuur: getal(wam.bedrag_per_factuur),
    frequentie: (wam.frequentie as Frequentie | null) ?? null,
    btw_pct: getal(wam.btw_pct) ?? 21,
  })
}

/**
 * De termijnen van een WAM-klant gelijktrekken met het schema.
 *
 * Geplande termijnen die nog exact het (oude) schema volgen, volgen het nieuwe
 * schema. Termijnen met een factuur, geannuleerde, met de hand aangepaste en
 * losse extra termijnen (Extra termijn) blijven bestaan — anders zou een tikfout
 * in de looptijd een verstuurde factuur of een extra prestatie laten verdwijnen.
 * Het plan zelf staat in lib/vesting.ts (planTermijnSync) en is getest.
 *
 * `oudeWam` = de rij van VÓÓR de wijziging; daaruit volgt welke termijnen bij
 * het schema hoorden. Bij een nieuwe WAM-klant is er nog niets (null).
 */
async function synchroniseerTermijnen(admin: Admin, wamId: string, oudeWam: Record<string, unknown> | null): Promise<void> {
  const wam = rijOfFout(await admin.from('vesting_wam').select('*').eq('id', wamId).maybeSingle())
  if (!wam) return
  const { data: bestaand, error: leesFout } = await admin.from('vesting_wam_termijnen').select('*').eq('wam_id', wamId)
  stopBijLeesfout({ error: leesFout })
  const plan = planTermijnSync(schemaVan(oudeWam), schemaVan(wam), (bestaand ?? []) as BestaandeTermijn[])
  const nu = new Date().toISOString()

  // Volgorde telt: (wam_id, volgnr) is uniek. Eerst extra termijnen wegschuiven
  // en schematermijnen buiten het schema wissen, dan pas invoegen.
  for (const h of plan.hernummeren) {
    const { error } = await admin.from('vesting_wam_termijnen').update({ volgnr: h.volgnr, updated_at: nu }).eq('id', h.id)
    if (error) throw new Error(error.message)
  }
  if (plan.verwijderen.length) {
    const { error } = await admin.from('vesting_wam_termijnen').delete().in('id', plan.verwijderen).eq('status', 'gepland').is('invoice_id', null)
    if (error) throw new Error(error.message)
  }
  for (const b of plan.bijwerken) {
    const { id, ...waarden } = b
    const { error } = await admin.from('vesting_wam_termijnen').update({ ...waarden, updated_at: nu }).eq('id', id)
    if (error) throw new Error(error.message)
  }
  // Alle nieuwe in één keer: er staat nooit maar een deel.
  if (plan.invoegen.length) {
    const { error } = await admin.from('vesting_wam_termijnen').insert(plan.invoegen.map((s) => ({ wam_id: wamId, ...s, status: 'gepland' })))
    if (error) throw new Error(error.message)
  }
}

/** Het facturatieschema zoals het uit een vesting_contracten-rij volgt. */
function contractSchemaVan(c: Record<string, unknown> | null | undefined) {
  if (!c) return []
  const d = (v: unknown) => (v ? String(v).slice(0, 10) : null)
  return contractSchema({
    facturatiemodel: c.facturatiemodel === 'eenmalig' ? 'eenmalig' : 'maandcontract',
    maandbedrag: getal(c.maandbedrag), duur_maanden: getal(c.duur_maanden), handmatige_totaalwaarde: getal(c.handmatige_totaalwaarde),
    start_dienst: d(c.start_dienst), einde_dienst: d(c.einde_dienst), ondertekend_op: d(c.ondertekend_op) ?? '',
  } as Pick<Contract, 'facturatiemodel' | 'maandbedrag' | 'duur_maanden' | 'handmatige_totaalwaarde' | 'start_dienst' | 'einde_dienst' | 'ondertekend_op'>)
}

/** Facturen uit Facturen voor de gegeven contracten in de Contractenmodule. */
async function facturenVoorContracten(admin: Admin, moduleIds: string[]): Promise<GekoppeldeFactuur[]> {
  if (!moduleIds.length) return []
  return (await lijstOfFout<Record<string, unknown>>(admin.from('invoices')
    .select('id, reference, invoice_date, invoice_month, amount_excl, amount_incl, status, betaalstatus, betaald_bedrag, betaald_op, cancelled_at, credited_at, contract_id')
    .in('contract_id', moduleIds))).map(factuurUitRij)
}

/**
 * De facturen (termijnen) van een vestingcontract gelijktrekken met het schema
 * — dezelfde regels als bij WAM (planTermijnSync): geplande termijnen die het
 * schema nog exact volgen bewegen mee; gekoppelde, betaalde, aangepaste of
 * extra termijnen blijven staan. Daarna worden facturen uit Facturen van het
 * gekoppelde contract automatisch op de juiste maand gekoppeld.
 */
async function synchroniseerContractTermijnen(admin: Admin, contractId: string, oudContract: Record<string, unknown> | null): Promise<void> {
  const c = rijOfFout(await admin.from('vesting_contracten').select('*').eq('id', contractId).maybeSingle())
  if (!c) return
  const { data: bestaand, error: leesFout } = await admin.from('vesting_contract_termijnen').select('*').eq('contract_id', contractId)
  stopBijLeesfout({ error: leesFout })
  const plan = planTermijnSync(contractSchemaVan(oudContract), contractSchemaVan(c), (bestaand ?? []) as BestaandeTermijn[])
  const nu = new Date().toISOString()
  for (const h of plan.hernummeren) {
    const { error } = await admin.from('vesting_contract_termijnen').update({ volgnr: h.volgnr, updated_at: nu }).eq('id', h.id)
    if (error) throw new Error(error.message)
  }
  if (plan.verwijderen.length) {
    const { error } = await admin.from('vesting_contract_termijnen').delete().in('id', plan.verwijderen).eq('status', 'gepland').is('invoice_id', null)
    if (error) throw new Error(error.message)
  }
  for (const b of plan.bijwerken) {
    const { id, ...waarden } = b
    const { error } = await admin.from('vesting_contract_termijnen').update({ ...waarden, updated_at: nu }).eq('id', id)
    if (error) throw new Error(error.message)
  }
  if (plan.invoegen.length) {
    const { error } = await admin.from('vesting_contract_termijnen').insert(plan.invoegen.map((s) => ({ contract_id: contractId, ...s, status: 'gepland', in_contract: true })))
    if (error) throw new Error(error.message)
  }
  // Lukt het koppelen nu niet, dan komt het bij de volgende wijziging of met de knop Facturen koppelen.
  await koppelFacturen(admin, contractId, c.contract_id ? String(c.contract_id) : null).catch(() => 0)
}

/** Facturen uit Facturen automatisch aan de termijnen van dit contract koppelen (op maand). */
async function koppelFacturen(admin: Admin, contractId: string, moduleContractId: string | null): Promise<number> {
  if (!moduleContractId) return 0
  const [termijnen, facturen] = await Promise.all([
    lijstOfFout<{ id: string; periode: string; bedrag_excl: number; invoice_id: string | null; status: string }>(admin.from('vesting_contract_termijnen').select('id, periode, bedrag_excl, invoice_id, status').eq('contract_id', contractId)),
    facturenVoorContracten(admin, [moduleContractId]),
  ])
  // Facturen die al aan een ándere termijn (van eender welk contract) hangen, niet nog eens.
  const { data: elders, error: eldersFout } = await admin.from('vesting_contract_termijnen').select('invoice_id').in('invoice_id', facturen.map((f) => f.id).concat(['00000000-0000-0000-0000-000000000000'])).neq('contract_id', contractId)
  stopBijLeesfout({ error: eldersFout })
  const bezet = new Set(((elders ?? []) as { invoice_id: string }[]).map((r) => r.invoice_id))
  const voorstel = stelKoppelingenVoor(
    termijnen
      .map((t) => ({ ...t, periode: String(t.periode).slice(0, 7), bedrag_excl: Number(t.bedrag_excl) || 0, status: t.status as 'gepland' })),
    facturen.filter((f) => !bezet.has(f.id)),
  )
  for (const k of voorstel) {
    const { error } = await admin.from('vesting_contract_termijnen').update({ invoice_id: k.invoice_id, updated_at: new Date().toISOString() }).eq('id', k.termijn_id).is('invoice_id', null)
    if (error) throw new Error(error.message)
  }
  return voorstel.length
}

/** Een echte factuur voor één termijn: rij in Facturen (en dus in de planner). */
async function factureerTermijn(admin: Admin, termijnId: string, actorId: string): Promise<{ invoiceId: string; waarschuwing: string | null }> {
  const { data: t, error: tFout } = await admin.from('vesting_wam_termijnen').select('*').eq('id', termijnId).maybeSingle()
  nietTeLezen(tFout)
  if (!t) throw new Error('Termijn niet gevonden.')
  if (t.invoice_id) throw new Error('Voor deze termijn bestaat al een factuur.')
  if (t.status === 'geannuleerd') throw new Error('Deze termijn is geannuleerd. Zet ze eerst terug op gepland.')
  const { data: wam, error: wamFout } = await admin.from('vesting_wam').select('*').eq('id', t.wam_id).maybeSingle()
  nietTeLezen(wamFout)
  if (!wam) throw new Error('WAM-klant niet gevonden.')

  const excl = getal(t.bedrag_excl) ?? 0
  const btw = getal(t.btw_pct) ?? 21
  const incl = inclFromExcl(excl, btw)
  const factuurdatum = String(t.factuurdatum).slice(0, 10)
  const periode = String(t.periode).slice(0, 7)

  // Klantnaam: uit het klantenbestand als de WAM-klant gekoppeld is, anders de vrije naam.
  let klantnaam = String(wam.klant ?? 'WAM-klant')
  if (wam.client_id) {
    const { data: c } = await admin.from('clients').select('company_name').eq('id', wam.client_id).maybeSingle()
    if (c?.company_name) klantnaam = String(c.company_name)
  }

  const omschrijving = [`WAM ${wam.nr ?? ''}`.trim(), klantnaam, wam.omschrijving ? String(wam.omschrijving) : null, `termijn ${t.volgnr} · ${periode}`].filter(Boolean).join(' · ')

  // kind 'wam': dit is omzet van Marco's WAM-portefeuille, geen NGM-klantomzet.
  // Financiën telt enkel kind 'client'; zo blijft de NGM-omzet zuiver.
  // De sleutel is uniek in de databank: twee klikken tegelijk geven zo nooit twee facturen.
  const sleutel = `wam:${termijnId}`
  const zetGefactureerd = async (factuurId: string) => {
    const { error } = await admin.from('vesting_wam_termijnen').update({
      status: 'gefactureerd', invoice_id: factuurId, updated_at: new Date().toISOString(),
    }).eq('id', termijnId).is('invoice_id', null)
    if (error) throw new Error('De factuur staat in Facturen, maar de termijn nog niet op gefactureerd. Klik nog eens op Factuur maken: er komt geen tweede bij.')
  }
  const invoiceId = await veiligInsertId(admin, 'invoices', {
    client_id: wam.client_id ?? null, service_slug: null, invoice_month: periode, invoice_date: factuurdatum,
    description: omschrijving, amount_excl: excl, vat_pct: btw, amount_incl: incl,
    status: 'te_versturen', created_by: actorId,
    kind: 'wam', source: 'vesting', wam_id: wam.id, contract_bedrag_excl: excl, currency: 'EUR',
    voorstel_sleutel: sleutel,
  }).catch(async (e: unknown) => {
    if (!/duplicate|unique/i.test(e instanceof Error ? e.message : '')) throw e
    // Bleef de termijn vorige keer achter, dan hangt ze nu alsnog aan haar factuur.
    const al = rijOfFout(await admin.from('invoices').select('id').eq('voorstel_sleutel', sleutel).not('status', 'in', '(geannuleerd,gecrediteerd)').maybeSingle())
    if (al) await zetGefactureerd(String(al.id))
    throw new Error('Voor deze termijn bestaat al een factuur.')
  })
  await zetGefactureerd(invoiceId)
  try { revalidatePath('/admin/invoices') } catch { }
  return { invoiceId, waarschuwing: null }
}

/** Alles wat het scherm over de WAM-termijnen en de Contractenmodule nodig heeft. */
async function extraLezen(admin: Admin) {
  const [termijnen, moduleContracten, contractTermijnen, gekoppeld] = await Promise.all([
    admin.from('vesting_wam_termijnen').select('*').order('factuurdatum').order('volgnr'),
    admin.from('contracts').select('id, title, status, client_id, start_date, end_date, signed_at, service_slug, contract_waarde_excl, clients ( company_name )').order('created_at', { ascending: false }).limit(500),
    admin.from('vesting_contract_termijnen').select('*').order('factuurdatum').order('volgnr'),
    admin.from('vesting_contracten').select('contract_id'),
  ])
  stopBijLeesfout(termijnen, moduleContracten, contractTermijnen, gekoppeld)
  const ids = Array.from(new Set(((gekoppeld.data ?? []) as { contract_id: string | null }[]).map((r) => r.contract_id).filter(Boolean))) as string[]
  return { termijnen: termijnen.data ?? [], moduleContracten: moduleContracten.data ?? [], contractTermijnen: contractTermijnen.data ?? [], facturen: await facturenVoorContracten(admin, ids) }
}

// GET — alles wat het scherm nodig heeft, in één keer.
export async function GET() {
  try {
    if (!(await requireAdmin())) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const admin = createAdminSupabaseClient()
    const [inst, contracten, wam, kosten, oud, extra] = await Promise.all([
      admin.from('vesting_instellingen').select('*').eq('id', 1).maybeSingle(),
      admin.from('vesting_contracten').select('*').order('ondertekend_op').order('nr'),
      admin.from('vesting_wam').select('*').order('nr'),
      admin.from('vesting_wam_kosten').select('*').order('datum'),
      // De registraties van vóór dit model. Ze tellen niet mee, maar blijven
      // zichtbaar zodat niemand hoeft te zoeken waar ze gebleven zijn.
      admin.from('vesting_revenue').select('*').order('entry_date'),
      extraLezen(admin),
    ])
    stopBijLeesfout(inst, contracten, wam, kosten, oud)
    return NextResponse.json({
      instellingen: inst.data ?? null,
      contracten: contracten.data ?? [],
      wam: wam.data ?? [],
      kosten: kosten.data ?? [],
      oudeRegistraties: oud.data ?? [],
      termijnen: extra.termijnen,
      moduleContracten: extra.moduleContracten,
      contractTermijnen: extra.contractTermijnen,
      facturen: extra.facturen,
    })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// POST — nieuw contract, WAM-klant, kost of termijn; of een factuur voor een termijn.
async function postMetAkkoord(req: NextRequest) {
  try {
    const actor = await requireAdmin()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = await req.json() as Record<string, unknown>
    const resource = resourceVan(b.resource)
    if (!resource || resource === 'instellingen') return NextResponse.json({ error: 'Onbekende resource' }, { status: 400 })
    const admin = createAdminSupabaseClient()
    const meta = requestMeta(req)

    // Factuur aanmaken voor een bestaande termijn.
    if (resource === 'termijn' && b.action === 'factuur') {
      const id = uuid(b.id)
      if (!id) return NextResponse.json({ error: 'id ontbreekt' }, { status: 400 })
      const { invoiceId, waarschuwing } = await factureerTermijn(admin, id, actor.id)
      await logAudit({
        action: 'vesting.termijn.factuur', entityType: 'vesting_wam_termijnen', entityId: id,
        summary: `Vesting: factuur aangemaakt voor WAM-termijn (factuur ${invoiceId})`,
        actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
        ip: meta.ip, userAgent: meta.userAgent,
      })
      return NextResponse.json({ ok: true, invoice_id: invoiceId, warning: waarschuwing })
    }

    // Een factuur(termijn) van een contract opsplitsen in twee: bv. voorschot + saldo.
    if (resource === 'contracttermijn' && b.action === 'splits') {
      const id = uuid(b.id)
      const deel = getal(b.bedrag_excl)
      if (!id) return NextResponse.json({ error: 'id ontbreekt' }, { status: 400 })
      const { data: t, error: tFout } = await admin.from(TABEL.contracttermijn).select('*').eq('id', id).maybeSingle()
      nietTeLezen(tFout)
      if (!t) return NextResponse.json({ error: 'Termijn niet gevonden.' }, { status: 404 })
      if (t.invoice_id) return NextResponse.json({ error: 'Aan deze termijn hangt al een factuur. Ontkoppel ze eerst om te splitsen.' }, { status: 409 })
      const totaal = Number(t.bedrag_excl) || 0
      if (deel === null || deel <= 0 || deel >= totaal) return NextResponse.json({ error: `Kies een bedrag tussen €0 en ${totaal.toFixed(2)}.` }, { status: 400 })
      const { data: nrs } = await admin.from(TABEL.contracttermijn).select('volgnr').eq('contract_id', t.contract_id)
      const volgnr = Math.max(0, ...((nrs ?? []) as { volgnr: number }[]).map((x) => Number(x.volgnr) || 0)) + 1
      const nu = new Date().toISOString()
      const rest = Math.round((totaal - deel) * 100) / 100
      const datumRest = datum(b.factuurdatum_rest) ?? String(t.factuurdatum).slice(0, 10)
      // Eerst deel 2 erbij, dan pas deel 1 kleiner: lukt er iets niet, dan is er nooit een bedrag weg.
      const { data: deel2, error: e1 } = await admin.from(TABEL.contracttermijn).insert({
        contract_id: t.contract_id, volgnr, periode: datumRest.slice(0, 7), factuurdatum: datumRest, bedrag_excl: rest, btw_pct: t.btw_pct,
        status: 'gepland', in_contract: t.in_contract, notitie: `deel 2 (gesplitst uit termijn ${t.volgnr})`,
      }).select('id').single()
      if (e1) throw new Error(e1.message)
      const { error: e2 } = await admin.from(TABEL.contracttermijn).update({ bedrag_excl: deel, notitie: t.notitie ? `${t.notitie} · deel 1` : 'deel 1', updated_at: nu }).eq('id', id)
      if (e2) {
        await admin.from(TABEL.contracttermijn).delete().eq('id', deel2.id)
        throw new Error(e2.message)
      }
      await logAudit({
        action: 'vesting.contracttermijn.splits', entityType: TABEL.contracttermijn, entityId: id,
        summary: `Vesting: termijn ${t.volgnr} gesplitst in ${deel} + ${rest}`,
        actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin', ip: meta.ip, userAgent: meta.userAgent,
      })
      return NextResponse.json({ ok: true })
    }
    // Facturen uit Facturen opnieuw automatisch koppelen voor één contract.
    if (resource === 'contracttermijn' && b.action === 'koppel') {
      const cid = uuid(b.contract_id)
      if (!cid) return NextResponse.json({ error: 'contract_id ontbreekt' }, { status: 400 })
      const { data: c, error: cFout } = await admin.from('vesting_contracten').select('*').eq('id', cid).maybeSingle()
      nietTeLezen(cFout)
      if (!c) return NextResponse.json({ error: 'Contract niet gevonden.' }, { status: 404 })
      // Ontbreken de termijnen nog (contract van vóór deze functie), dan eerst het schema aanmaken.
      const { count, error: telFout } = await admin.from(TABEL.contracttermijn).select('id', { count: 'exact', head: true }).eq('contract_id', cid)
      stopBijLeesfout({ error: telFout })
      if (!count) await synchroniseerContractTermijnen(admin, cid, null)
      const aantal = await koppelFacturen(admin, cid, c.contract_id ? String(c.contract_id) : null)
      return NextResponse.json({ ok: true, gekoppeld: aantal })
    }

    const { rij, fout } = velden(resource, b, true)
    if (fout) return NextResponse.json({ error: fout }, { status: 400 })

    // Eén kaart per klantcontract: kwam het antwoord van de vorige klik niet aan, dan maakt nog eens klikken er geen tweede.
    if (resource === 'contract' && rij.contract_id) {
      const { data: al, error } = await admin.from(TABEL.contract).select('id').eq('contract_id', String(rij.contract_id)).limit(1)
      stopBijLeesfout({ error })
      if (al?.length) return NextResponse.json({ error: 'Dit contract staat al bij Vesting. Vernieuw de pagina.' }, { status: 409 })
    }
    // Nummer automatisch, tenzij er bewust een meegegeven is.
    if ((resource === 'contract' || resource === 'wam') && !rij.nr) {
      const { data, error } = await admin.from(TABEL[resource]).select('nr')
      stopBijLeesfout({ error })
      rij.nr = volgendNr(((data ?? []) as { nr: string }[]).map((r) => r.nr), resource === 'contract' ? 'C' : 'CW')
    }
    // Een losse extra termijn krijgt het volgende volgnummer.
    if (resource === 'termijn') {
      const { data, error } = await admin.from(TABEL.termijn).select('volgnr').eq('wam_id', String(rij.wam_id))
      stopBijLeesfout({ error })
      rij.volgnr = Math.max(0, ...((data ?? []) as { volgnr: number }[]).map((t) => Number(t.volgnr) || 0)) + 1
      rij.status = 'gepland'
    }
    if (resource === 'contracttermijn') {
      const { data, error } = await admin.from(TABEL.contracttermijn).select('volgnr').eq('contract_id', String(rij.contract_id))
      stopBijLeesfout({ error })
      rij.volgnr = Math.max(0, ...((data ?? []) as { volgnr: number }[]).map((t) => Number(t.volgnr) || 0)) + 1
      if (!rij.status) rij.status = 'gepland'
      if (rij.status === 'betaald' && !rij.betaald_op) rij.betaald_op = vandaag()
    }

    // Enkel contracten en WAM-klanten hebben een nummer. Kosten en termijnen
    // niet — `select('id, nr')` op die tabellen werd `RETURNING id, nr` en gaf
    // "column nr does not exist", waardoor elke nieuwe kost strandde (niets
    // opgeslagen, wel een foutmelding).
    const metNr = resource === 'contract' || resource === 'wam'
    const { data, error } = metNr
      ? await admin.from(TABEL[resource]).insert(rij).select('id, nr').maybeSingle()
      : await admin.from(TABEL[resource]).insert(rij).select('id').maybeSingle()
    if (error) {
      if (/duplicate key|unique/i.test(error.message)) return NextResponse.json({ error: 'Dat nummer bestaat al.' }, { status: 409 })
      throw new Error(error.message)
    }
    const rijTerug = data as unknown as { id?: string; nr?: string } | null
    const nieuwId = rijTerug?.id ?? null
    try {
      if (resource === 'wam' && nieuwId) await synchroniseerTermijnen(admin, nieuwId, null)
      if (resource === 'contract' && nieuwId) await synchroniseerContractTermijnen(admin, nieuwId, null)
    } catch (e) {
      // Zonder haar termijnen komt een nieuwe kaart er niet: anders staat ze er na opnieuw proberen twee keer.
      await admin.from(TABEL[resource]).delete().eq('id', String(nieuwId))
      throw e
    }

    await logAudit({
      action: `vesting.${resource}.create`, entityType: TABEL[resource], entityId: nieuwId,
      summary: `Vesting: ${resource} toegevoegd${rijTerug?.nr ? ` (${rijTerug.nr})` : ''}`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
      ip: meta.ip, userAgent: meta.userAgent,
    })
    return NextResponse.json({ ok: true, id: nieuwId })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// PATCH — bestaande rij wijzigen, of de instellingen.
async function patchMetAkkoord(req: NextRequest) {
  try {
    const actor = await requireAdmin()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const b = await req.json() as Record<string, unknown>
    const resource = resourceVan(b.resource)
    if (!resource) return NextResponse.json({ error: 'Onbekende resource' }, { status: 400 })

    const { rij, fout } = velden(resource, b, false)
    if (fout) return NextResponse.json({ error: fout }, { status: 400 })
    if (Object.keys(rij).length === 0) return NextResponse.json({ ok: true })
    rij.updated_at = new Date().toISOString()

    const admin = createAdminSupabaseClient()
    let error: { message: string } | null = null
    const id = tekst(b.id)
    if (resource === 'instellingen') {
      ;({ error } = await admin.from(TABEL.instellingen).upsert({ id: 1, ...rij }, { onConflict: 'id' }))
    } else {
      if (!id) return NextResponse.json({ error: 'id ontbreekt' }, { status: 400 })
      if (resource === 'kost') delete rij.updated_at   // die tabel heeft geen updated_at

      if (resource === 'termijn') {
        const { data: oud, error: oudFout } = await admin.from(TABEL.termijn).select('*').eq('id', id).maybeSingle()
        nietTeLezen(oudFout)
        if (!oud) return NextResponse.json({ error: 'Termijn niet gevonden.' }, { status: 404 })
        // Met een factuur volgt de termijn de factuur: bedrag, btw en datum pas
        // je dan aan in Facturen, niet hier (anders lopen ze uit elkaar).
        const factuurVelden = ['factuurdatum', 'periode', 'bedrag_excl', 'btw_pct'].filter((k) => rij[k] !== undefined)
        if (oud.invoice_id && factuurVelden.length) {
          return NextResponse.json({ error: 'Voor deze termijn bestaat al een factuur. Bedrag, btw en datum pas je aan in Facturen; hier kan enkel de notitie (en de betaaldatum).' }, { status: 409 })
        }
        if (rij.factuurdatum === null) return NextResponse.json({ error: 'De factuurdatum is verplicht.' }, { status: 400 })
        if (rij.bedrag_excl !== undefined && (rij.bedrag_excl === null || Number(rij.bedrag_excl) <= 0)) return NextResponse.json({ error: 'Het bedrag moet groter zijn dan nul.' }, { status: 400 })
        if (rij.factuurdatum && rij.periode === undefined) rij.periode = String(rij.factuurdatum).slice(0, 7)
        if (rij.periode === null) delete rij.periode
        const nieuweStatus = (rij.status as string | undefined) ?? String(oud.status)
        // Betaald zonder datum = vandaag; niet meer betaald = datum weg.
        if (nieuweStatus === 'betaald' && !rij.betaald_op && (rij.betaald_op === null || !oud.betaald_op)) rij.betaald_op = vandaag()
        if (nieuweStatus !== 'betaald' && rij.status !== undefined) rij.betaald_op = null
        // Terug naar 'gepland' kan enkel zonder factuur; met factuur is het minstens 'gefactureerd'.
        if (nieuweStatus === 'gepland' && oud.invoice_id) rij.status = 'gefactureerd'
        // Annuleren met factuur: de factuur mee annuleren.
        if (nieuweStatus === 'geannuleerd' && oud.invoice_id && oud.status !== 'geannuleerd') {
          const { error: factuurFout } = await admin.from('invoices').update({ status: 'geannuleerd', updated_at: rij.updated_at }).eq('id', oud.invoice_id)
          if (factuurFout) throw new Error(factuurFout.message)
          try { revalidatePath('/admin/invoices') } catch { }
        }
      }
      if (resource === 'contracttermijn') {
        const { data: oud, error: oudFout } = await admin.from(TABEL.contracttermijn).select('*').eq('id', id).maybeSingle()
        nietTeLezen(oudFout)
        if (!oud) return NextResponse.json({ error: 'Termijn niet gevonden.' }, { status: 404 })
        if (rij.factuurdatum === null) return NextResponse.json({ error: 'De factuurdatum is verplicht.' }, { status: 400 })
        if (rij.bedrag_excl !== undefined && (rij.bedrag_excl === null || Number(rij.bedrag_excl) <= 0)) return NextResponse.json({ error: 'Het bedrag moet groter zijn dan nul.' }, { status: 400 })
        if (rij.factuurdatum && rij.periode === undefined) rij.periode = String(rij.factuurdatum).slice(0, 7)
        if (rij.periode === null) delete rij.periode
        // Een factuur kan maar aan één termijn hangen.
        if (rij.invoice_id) {
          const { data: al, error: alFout } = await admin.from(TABEL.contracttermijn).select('id').eq('invoice_id', String(rij.invoice_id)).neq('id', id).limit(1)
          stopBijLeesfout({ error: alFout })
          if (al?.length) return NextResponse.json({ error: 'Die factuur hangt al aan een andere termijn.' }, { status: 409 })
          const { data: inv, error: invFout } = await admin.from('invoices').select('id').eq('id', String(rij.invoice_id)).maybeSingle()
          nietTeLezen(invFout)
          if (!inv) return NextResponse.json({ error: 'Factuur niet gevonden.' }, { status: 404 })
        }
        const nieuweStatus = (rij.status as string | undefined) ?? String(oud.status)
        if (nieuweStatus === 'betaald' && !rij.betaald_op && (rij.betaald_op === null || !oud.betaald_op)) rij.betaald_op = vandaag()
        if (nieuweStatus !== 'betaald' && rij.status !== undefined) rij.betaald_op = null
      }
      // De WAM-rij / het contract van vóór de wijziging: daaruit volgt welke termijnen bij het schema hoorden.
      const oudeWam = resource === 'wam'
        ? rijOfFout(await admin.from(TABEL.wam).select('*').eq('id', id).maybeSingle()) as Record<string, unknown> | null
        : null
      const oudContract = resource === 'contract'
        ? rijOfFout(await admin.from(TABEL.contract).select('*').eq('id', id).maybeSingle()) as Record<string, unknown> | null
        : null
      if (resource === 'contract' && rij.uitgesloten_kosten !== undefined) {
        // Met kostenlijnen is hun som de kostenaftrek; die beheer je per lijn (POST /api/admin/vesting/kosten).
        const { count, error: telFout } = await admin.from('vesting_kosten').select('id', { count: 'exact', head: true }).eq('vesting_contract_id', id)
        stopBijLeesfout({ error: telFout })
        if ((count ?? 0) > 0) delete rij.uitgesloten_kosten
      }
      if (resource === 'contract' && rij.contract_id !== undefined && oudContract && (oudContract.contract_id ?? null) !== (rij.contract_id ?? null) && oudContract.contract_id) {
        // Ander (of geen) contract gekoppeld: facturen van het VORIGE contract horen niet meer bij
        // deze termijnen. Enkel die koppeling vervalt; termijnen en facturen zelf blijven bestaan.
        const { data: oudeFacturen, error: leesFout } = await admin.from('invoices').select('id').eq('contract_id', String(oudContract.contract_id))
        stopBijLeesfout({ error: leesFout })
        const ids = ((oudeFacturen ?? []) as { id: string }[]).map((x) => x.id)
        if (ids.length) {
          const { error: losFout } = await admin.from(TABEL.contracttermijn).update({ invoice_id: null, updated_at: rij.updated_at }).eq('contract_id', id).in('invoice_id', ids)
          if (losFout) throw new Error(losFout.message)
        }
      }
      ;({ error } = await admin.from(TABEL[resource]).update(rij).eq('id', id))
      if (error && /toerekening_pct|contract_id|betaald_bij_stop|lead_soort|meetellend_vast|meetellend_uitleg|verdeling/.test(error.message)) throw new Error('De databank is nog niet bijgewerkt voor deze velden.')
      // Volgen de termijnen niet, dan staat de kaart weer zoals ze was: opnieuw bewaren neemt ze dan wel mee.
      const terug = async (e: unknown) => {
        const oud = oudeWam ?? oudContract ?? {}
        await admin.from(TABEL[resource]).update(Object.fromEntries(Object.keys(rij).map((k) => [k, oud[k] ?? null]))).eq('id', id)
        throw e
      }
      if (!error && resource === 'wam') await synchroniseerTermijnen(admin, id, oudeWam).catch(terug)
      if (!error && resource === 'contract') await synchroniseerContractTermijnen(admin, id, oudContract).catch(terug)
    }
    if (error) {
      if (/duplicate key|unique/i.test(error.message)) return NextResponse.json({ error: 'Dat nummer bestaat al.' }, { status: 409 })
      throw new Error(error.message)
    }

    const meta = requestMeta(req)
    await logAudit({
      action: `vesting.${resource}.update`, entityType: TABEL[resource], entityId: id,
      summary: `Vesting: ${resource} gewijzigd (${Object.keys(rij).filter((k) => k !== 'updated_at').join(', ')})`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
      ip: meta.ip, userAgent: meta.userAgent,
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// DELETE ?resource=&id=
async function deleteMetAkkoord(req: NextRequest) {
  try {
    const actor = await requireAdmin()
    if (!actor) return NextResponse.json({ error: 'Geen toegang' }, { status: 403 })
    const resource = resourceVan(req.nextUrl.searchParams.get('resource'))
    const id = req.nextUrl.searchParams.get('id')
    if (!resource || resource === 'instellingen' || !id) return NextResponse.json({ error: 'resource en id vereist' }, { status: 400 })

    const admin = createAdminSupabaseClient()
    if (resource === 'termijn') {
      const t = rijOfFout(await admin.from(TABEL.termijn).select('invoice_id').eq('id', id).maybeSingle())
      if (t?.invoice_id) return NextResponse.json({ error: 'Deze termijn heeft al een factuur. Annuleer ze in plaats van ze te verwijderen.' }, { status: 409 })
    }
    if (resource === 'wam') {
      // Een WAM-klant met facturen verdwijnt niet zomaar; de facturen zouden hun herkomst verliezen.
      const { count, error: telFout } = await admin.from(TABEL.termijn).select('id', { count: 'exact', head: true }).eq('wam_id', id).not('invoice_id', 'is', null)
      stopBijLeesfout({ error: telFout })
      if ((count ?? 0) > 0) return NextResponse.json({ error: 'Deze WAM-klant heeft al facturen. Zet de status op stopgezet in plaats van te verwijderen.' }, { status: 409 })
    }
    // Ooit door alle drie getekend: dan verdwijnt de kaart nooit echt, ze wordt geschrapt en iedereen tekent opnieuw.
    if (resource === 'contract' || resource === 'wam') {
      const info = akkoordVan(await laadVestingData(admin), resource, id)
      if (!info) return NextResponse.json({ error: 'Niet gevonden.' }, { status: 404 })
      if (info.stand.laatsteVolledig) return NextResponse.json({ error: 'Deze kaart is al door alle drie getekend. Schrap ze in het overzicht van Vesting: dan tekent iedereen opnieuw.' }, { status: 409 })
    }
    const { error } = await admin.from(TABEL[resource]).delete().eq('id', id)
    if (error) throw new Error(error.message)

    const meta = requestMeta(req)
    await logAudit({
      action: `vesting.${resource}.delete`, entityType: TABEL[resource], entityId: id,
      summary: `Vesting: ${resource} verwijderd`,
      actorUserId: actor.id, actorEmail: actor.email ?? null, actorRole: 'admin',
      ip: meta.ip, userAgent: meta.userAgent,
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return NextResponse.json({ error: safeMessage(err) }, { status: 400 })
  }
}

// Akkoorden en handtekeningen → Agenda: na een geslaagde wijziging volgt de taak in de agenda (lib/agenda/akkoord-taken-server.ts).
export const POST = metAkkoordTaken(['vesting'], postMetAkkoord)
export const PATCH = metAkkoordTaken(['vesting'], patchMetAkkoord)
export const DELETE = metAkkoordTaken(['vesting'], deleteMetAkkoord)
