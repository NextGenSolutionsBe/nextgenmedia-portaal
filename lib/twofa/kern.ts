import { controleerTotp, formatteerGeheim, nieuwGeheim, otpauthUri } from './totp'
import { genereerHerstelcodes, hashHerstelcode, normaliseerHerstelcode, ontsleutel, versleutel } from './geheimen'

/**
 * De regels van tweestapsverificatie met een authenticator-app — zonder
 * databank of HTTP, zodat elke regel getest kan worden (tests/twofa.test.ts).
 * De API-routes zijn dun: sessie bepalen → deze functies → antwoord.
 *
 * Opslag, klok en pogingslimiet worden meegegeven. Elke schrijfactie die een
 * race zou kunnen verliezen (code opnieuw gebruiken, herstelcode twee keer
 * gebruiken, setup bevestigen) is in de opslag één atomische voorwaardelijke
 * update: "enkel als nog niet gebruikt".
 */

export type TotpRij = {
  user_id: string
  secret_enc: string | null
  actief: boolean
  geactiveerd_op: string | null
  laatste_stap: number | null
  setup_secret_enc: string | null
  setup_gestart_op: string | null
  /** Wie de lopende setup startte (een admin die voor iemand koppelt), anders null. */
  setup_door?: string | null
}

export interface TwofaOpslag {
  lees(userId: string): Promise<TotpRij | null>
  /** Nieuwe (onbevestigde) setup bewaren — nooit over een actieve TOTP heen, tenzij `overActief` (opnieuw instellen). */
  bewaarSetup(userId: string, setupEnc: string, op: string, door?: string | null, overActief?: boolean): Promise<boolean>
  /** Activeren, enkel als de setup nog exact deze waarde heeft en TOTP niet actief is. */
  activeer(userId: string, setupEnc: string, stap: number, op: string): Promise<boolean>
  /** Opnieuw instellen: het actieve geheim vervangen door de lopende setup (enkel als die nog exact deze waarde heeft). */
  vervangGeheim(userId: string, setupEnc: string, stap: number, op: string): Promise<boolean>
  /** Tijdstap claimen: enkel als die groter is dan de laatst gebruikte (replay). */
  claimStap(userId: string, stap: number): Promise<boolean>
  verwijder(userId: string): Promise<void>
  /** Alle vorige herstelcodes ongeldig maken en deze hashes bewaren. */
  vervangHerstelcodes(userId: string, hashes: string[]): Promise<void>
  /** Code verbruiken: enkel als ze bestaat en nog niet gebruikt is. */
  gebruikHerstelcode(userId: string, hash: string, op: string): Promise<boolean>
  /** null = niet te lezen. */
  aantalHerstelcodes(userId: string): Promise<number | null>
}

/** true = toegestaan. Telt de poging mee. */
export type Limiet = (sleutel: string, limiet: number, vensterSec: number) => Promise<boolean>
/** true = nog binnen de limiet. Telt NIETS mee (enkel kijken). */
export type Kijk = (sleutel: string, limiet: number, vensterSec: number) => Promise<boolean>

/**
 * `kijk` + `tel` (29 nov 2026): enkel mislukte pogingen tellen mee voor de
 * limiet. Wie snel na elkaar inlogt en een paar acties bevestigt met een juiste
 * code, loopt zo nooit vast. Zonder `kijk`/`tel` telt elke poging (oude werking).
 */
export type Kern = {
  opslag: TwofaOpslag; sleutel: Buffer; limiet: Limiet; nu: () => number; kijk?: Kijk; tel?: (sleutel: string) => Promise<void>
  /** Een plek nemen vóór het raden (null = vol). Zo raakt ook een salvo van gelijktijdige pogingen niet voorbij de limiet. */
  reserveer?: (sleutel: string, limiet: number, vensterSec: number) => Promise<number | null>
  geefVrij?: (plekken: number[]) => Promise<void>
}

export type Fout = { ok: false; fout: string; status: number }
export type Uitkomst<T extends object = object> = ({ ok: true } & T) | Fout

// Bewust vaag: nooit prijsgeven WAAROM iets mislukte.
export const FOUT_CODE = 'De code is ongeldig of verlopen.'
export const FOUT_HERBEVESTIGING = 'Het wachtwoord of de code is ongeldig.'
export const FOUT_TE_VEEL = 'Te veel foute pogingen na elkaar. Wacht een paar minuten en probeer opnieuw.'
/** Een juiste code die net gebruikt werd (bij het inloggen): zeggen wat er aan de hand is. */
export const FOUT_GEBRUIKT = 'Deze code is net gebruikt. Wacht tot je app een nieuwe code toont en probeer opnieuw.'

/** Wat mensen typen of plakken: "123 456", "123-456", "123.456" → "123456". */
export function normaliseerCode(v: unknown): string {
  return String(v ?? '').replace(/[\s\u00a0\-.]/g, '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
}

export const SETUP_GELDIG_MS = 15 * 60 * 1000

const fout = (f: string, status = 400): Fout => ({ ok: false, fout: f, status })

/** Meerdere vensters tegelijk (bv. per 5 minuten én per dag). Telt elke poging (voor wat geen raden is, zoals een QR maken). */
async function binnenLimieten(k: Kern, basis: string, vensters: [number, number][]): Promise<boolean> {
  for (const [limiet, sec] of vensters) {
    if (!(await k.limiet(`${basis}:${sec}`, limiet, sec))) return false
  }
  return true
}

/**
 * Vóór het raden van een code: nog binnen de limiet? Met `kijk` telt dit niets
 * mee; pas een mislukte poging wordt geteld (`telFout`).
 */
async function magRaden(k: Kern, basis: string, vensters: [number, number][]): Promise<boolean> {
  if (!k.kijk) return binnenLimieten(k, basis, vensters)
  for (const [limiet, sec] of vensters) {
    if (!(await k.kijk(`${basis}:${sec}`, limiet, sec))) return false
  }
  return true
}
async function telFout(k: Kern, basis: string, vensters: [number, number][]): Promise<void> {
  if (!k.tel) return
  for (const [, sec] of vensters) await k.tel(`${basis}:${sec}`)
}
/**
 * Eén poging waarin iets geraden kan worden (code of wachtwoord). Met `reserveer` neemt ze eerst
 * een plek in; enkel een fout die via `mis()` gaat, houdt die plek. Al de rest (juist, verlopen
 * QR-code, storing) geeft ze terug, dus wie juist inlogt telt nog altijd nooit mee.
 */
async function raad<T extends object>(k: Kern, basis: string, vensters: [number, number][], doe: (mis: (f: Fout) => Fout) => Promise<Uitkomst<T>>): Promise<Uitkomst<T>> {
  if (!(await magRaden(k, basis, vensters))) return fout(FOUT_TE_VEEL, 429)
  const plekken: number[] = []
  if (k.reserveer) {
    for (const [limiet, sec] of vensters) {
      const plek = await k.reserveer(`${basis}:${sec}`, limiet, sec)
      if (plek === null) { await k.geefVrij?.(plekken); return fout(FOUT_TE_VEEL, 429) }
      plekken.push(plek)
    }
  }
  let geraden = false
  try {
    return await doe((f) => { geraden = true; return f })
  } finally {
    if (!geraden) await k.geefVrij?.(plekken)
    else if (!k.reserveer) await telFout(k, basis, vensters)
  }
}

/** 1. Setup starten: nieuw geheim, versleuteld bewaard; nog NIET actief. */
export async function startSetup(k: Kern, userId: string, account: string, door: string | null = null, opties: { nieuw?: boolean } = {}): Promise<Uitkomst<{ geheim: string; geheimLeesbaar: string; uri: string }>> {
  const rij = await k.opslag.lees(userId)
  if (rij?.actief) return fout('Tweestapsverificatie met een app is al actief.', 409)
  // Loopt er nog een instelling (venster opnieuw geopend, pagina herladen)? Zelfde QR-code tonen:
  // wie de eerste al scande, heeft anders een app met een oud geheim en elke code is "fout".
  // Met `nieuw` (iemand vraagt zelf een nieuwe QR-code) komt er wel een nieuw geheim en is het vorige ongeldig.
  if (!opties.nieuw && rij?.setup_secret_enc && rij.setup_gestart_op && k.nu() - Date.parse(rij.setup_gestart_op) < SETUP_GELDIG_MS && (rij.setup_door ?? null) === door) {
    try {
      const geheim = ontsleutel(k.sleutel, rij.setup_secret_enc)
      await k.opslag.bewaarSetup(userId, rij.setup_secret_enc, new Date(k.nu()).toISOString(), door)
      return { ok: true, geheim, geheimLeesbaar: formatteerGeheim(geheim), uri: otpauthUri(geheim, account) }
    } catch { /* onleesbaar: een nieuw geheim */ }
  }
  if (!(await binnenLimieten(k, `2fa-setup:${userId}`, [[10, 3600]]))) return fout(FOUT_TE_VEEL, 429)
  const geheim = nieuwGeheim()
  const ok = await k.opslag.bewaarSetup(userId, versleutel(k.sleutel, geheim), new Date(k.nu()).toISOString(), door)
  if (!ok) return fout('Tweestapsverificatie met een app is al actief.', 409)
  return { ok: true, geheim, geheimLeesbaar: formatteerGeheim(geheim), uri: otpauthUri(geheim, account) }
}

/** Herstelcodes bij een app die net aan staat. Lukt het bewaren niet, dan geen: de app blijft gekoppeld, dus dit is geen foute code. */
async function codesNaKoppelen(k: Kern, userId: string): Promise<string[]> {
  const codes = genereerHerstelcodes()
  try {
    await k.opslag.vervangHerstelcodes(userId, codes.map((c) => hashHerstelcode(k.sleutel, normaliseerHerstelcode(c)!)))
    return codes
  } catch (e) {
    console.error('[2fa] herstelcodes bewaren mislukt:', e instanceof Error ? e.message : e)
    return []
  }
}

/** 2. Setup bevestigen met een geldige code → pas dan actief + herstelcodes (leeg = gekoppeld, maar de codes konden niet bewaard worden). */
export async function bevestigSetup(k: Kern, userId: string, code: string): Promise<Uitkomst<{ herstelcodes: string[] }>> {
  const basis = `2fa-bevestig:${userId}`, vensters: [number, number][] = [[5, 600], [20, 86400]]
  return raad(k, basis, vensters, async (mis) => {
    const rij = await k.opslag.lees(userId)
    if (!rij || rij.actief || !rij.setup_secret_enc || !rij.setup_gestart_op) return fout(FOUT_CODE)
    if (k.nu() - Date.parse(rij.setup_gestart_op) > SETUP_GELDIG_MS) return fout('Deze QR-code is verlopen. Start de instelling opnieuw.')
    let geheim: string
    try { geheim = ontsleutel(k.sleutel, rij.setup_secret_enc) } catch { return fout('Start de instelling opnieuw.') }
    const stap = controleerTotp(geheim, normaliseerCode(code), k.nu())
    if (stap === null) return mis(fout(FOUT_CODE))
    if (!(await k.opslag.activeer(userId, rij.setup_secret_enc, stap, new Date(k.nu()).toISOString()))) return fout(FOUT_CODE)
    return { ok: true, herstelcodes: await codesNaKoppelen(k, userId) }
  })
}

export type FactorInvoer = { code?: string | null; herstelcode?: string | null }

/**
 * 3. De tweede factor controleren: een code uit de app OF een herstelcode.
 * Mislukt altijd met dezelfde melding. Een corrupt geheim laat de app-code
 * falen, maar herstelcodes blijven werken (die hebben het geheim niet nodig).
 */
export async function controleerFactor(k: Kern, userId: string, invoer: FactorInvoer, opties: { herbevestiging?: boolean } = {}): Promise<Uitkomst<{ methode: 'totp' | 'herstelcode'; herstelcodesOver?: number | null }>> {
  const basis = `2fa-factor:${userId}`, vensters: [number, number][] = [[5, 300], [20, 86400]]
  return raad(k, basis, vensters, async (mis) => {
    const rij = await k.opslag.lees(userId)
    if (!rij?.actief) return fout(FOUT_CODE)
    const nu = new Date(k.nu()).toISOString()

    if (invoer.herstelcode) {
      const norm = normaliseerHerstelcode(invoer.herstelcode)
      if (!norm) return mis(fout(FOUT_CODE))
      if (!(await k.opslag.gebruikHerstelcode(userId, hashHerstelcode(k.sleutel, norm), nu))) return mis(fout(FOUT_CODE))
      return { ok: true, methode: 'herstelcode', herstelcodesOver: await k.opslag.aantalHerstelcodes(userId) }
    }

    const code = normaliseerCode(invoer.code)
    if (!rij.secret_enc || !/^\d{6}$/.test(code)) return mis(fout(FOUT_CODE))
    let geheim: string
    try { geheim = ontsleutel(k.sleutel, rij.secret_enc) } catch { return fout(FOUT_CODE) }
    const stap = controleerTotp(geheim, code, k.nu())
    if (stap === null) return mis(fout(FOUT_CODE))
    if (!(await k.opslag.claimStap(userId, stap))) {
      // De juiste code, maar al gebruikt. Binnen een sessie met wachtwoord (een actie
      // bevestigen vlak na het inloggen) mag dezelfde code nog eens: wie hem zag, heeft
      // ook het wachtwoord en de sessie nodig. Bij het inloggen niet (replay), wel met
      // een duidelijke melding in plaats van "ongeldig".
      if (opties.herbevestiging && rij.laatste_stap !== null && stap === rij.laatste_stap) return { ok: true, methode: 'totp' }
      return fout(FOUT_GEBRUIKT)
    }
    return { ok: true, methode: 'totp' }
  })
}

/** 4. Uitschakelen: wachtwoord én (app-code of herstelcode). */
export async function schakelUit(k: Kern, userId: string, p: { wachtwoordOk: boolean } & FactorInvoer): Promise<Uitkomst> {
  const basis = `2fa-uit:${userId}`, vensters: [number, number][] = [[5, 900]]
  return raad(k, basis, vensters, async (mis) => {
    // Eerst het wachtwoord: bij een fout wachtwoord wordt er geen herstelcode verbruikt.
    if (!p.wachtwoordOk) return mis(fout(FOUT_HERBEVESTIGING))
    if (!p.code && !p.herstelcode) return fout(FOUT_HERBEVESTIGING)
    const f = await controleerFactor(k, userId, p, { herbevestiging: true })
    if (!f.ok) return f.status === 429 ? f : mis(fout(FOUT_HERBEVESTIGING))
    await k.opslag.verwijder(userId)
    // De app is nu weg. Herstelcodes die blijven staan, doen niets zonder app en verdwijnen bij de volgende koppeling: geen reden om "mislukt" te zeggen.
    await k.opslag.vervangHerstelcodes(userId, []).catch((e) => console.error('[2fa] herstelcodes wissen mislukt:', e instanceof Error ? e.message : e))
    return { ok: true }
  })
}

/** 5. Nieuwe herstelcodes: wachtwoord én een code uit de app; oude codes vervallen. */
export async function nieuweHerstelcodes(k: Kern, userId: string, p: { wachtwoordOk: boolean; code?: string | null; herstelcode?: string | null }): Promise<Uitkomst<{ herstelcodes: string[] }>> {
  const basis = `2fa-herstel:${userId}`, vensters: [number, number][] = [[5, 900]]
  return raad(k, basis, vensters, async (mis) => {
    if (!p.wachtwoordOk || (!p.code && !p.herstelcode)) return mis(fout(FOUT_HERBEVESTIGING))
    const f = await controleerFactor(k, userId, p.herstelcode ? { herstelcode: p.herstelcode } : { code: p.code }, { herbevestiging: true })
    if (!f.ok) return f.status === 429 ? f : mis(fout(FOUT_HERBEVESTIGING))
    const herstelcodes = genereerHerstelcodes()
    await k.opslag.vervangHerstelcodes(userId, herstelcodes.map((c) => hashHerstelcode(k.sleutel, normaliseerHerstelcode(c)!)))
    return { ok: true, herstelcodes }
  })
}

/**
 * 5b. Opnieuw instellen (nieuwe telefoon) ZONDER de bescherming tussendoor te
 * verliezen: wachtwoord + (app-code of herstelcode) → een nieuw geheim als
 * lopende setup; het oude blijft actief tot de nieuwe code bevestigd is.
 */
export async function startHerSetup(k: Kern, userId: string, account: string, p: { wachtwoordOk: boolean } & FactorInvoer): Promise<Uitkomst<{ geheim: string; geheimLeesbaar: string; uri: string }>> {
  const basis = `2fa-opnieuw:${userId}`, vensters: [number, number][] = [[5, 900]]
  return raad(k, basis, vensters, async (mis) => {
    if (!p.wachtwoordOk || (!p.code && !p.herstelcode)) return mis(fout(FOUT_HERBEVESTIGING))
    const rij = await k.opslag.lees(userId)
    if (!rij?.actief) return fout('Tweestapsverificatie staat niet aan.', 409)
    const f = await controleerFactor(k, userId, p, { herbevestiging: true })
    if (!f.ok) return f.status === 429 ? f : mis(fout(FOUT_HERBEVESTIGING))
    const geheim = nieuwGeheim()
    if (!(await k.opslag.bewaarSetup(userId, versleutel(k.sleutel, geheim), new Date(k.nu()).toISOString(), null, true))) return fout('Opnieuw instellen lukte niet. Probeer het opnieuw.', 409)
    return { ok: true, geheim, geheimLeesbaar: formatteerGeheim(geheim), uri: otpauthUri(geheim, account) }
  })
}

/** 5c. Opnieuw instellen bevestigen met een code uit de NIEUWE app → nieuw geheim actief + nieuwe herstelcodes (leeg = zie bevestigSetup). */
export async function bevestigHerSetup(k: Kern, userId: string, code: string): Promise<Uitkomst<{ herstelcodes: string[] }>> {
  const basis = `2fa-bevestig:${userId}`, vensters: [number, number][] = [[5, 600], [20, 86400]]
  return raad(k, basis, vensters, async (mis) => {
    const rij = await k.opslag.lees(userId)
    if (!rij?.actief || !rij.setup_secret_enc || !rij.setup_gestart_op) return fout(FOUT_CODE)
    if (k.nu() - Date.parse(rij.setup_gestart_op) > SETUP_GELDIG_MS) return fout('Deze QR-code is verlopen. Start opnieuw.')
    let geheim: string
    try { geheim = ontsleutel(k.sleutel, rij.setup_secret_enc) } catch { return fout('Start opnieuw.') }
    const stap = controleerTotp(geheim, normaliseerCode(code), k.nu())
    if (stap === null) return mis(fout(FOUT_CODE))
    if (!(await k.opslag.vervangGeheim(userId, rij.setup_secret_enc, stap, new Date(k.nu()).toISOString()))) return fout(FOUT_CODE)
    return { ok: true, herstelcodes: await codesNaKoppelen(k, userId) }
  })
}

/**
 * 6. Een admin bevestigt zijn eigen identiteit vóór een gevoelige actie op een
 * ANDER account (bv. de 2FA van een werknemer uitzetten): altijd het eigen
 * wachtwoord, en — heeft de admin zelf een authenticator-app — ook een code
 * daaruit. Zo vraagt de actie minstens wat de admin zelf bij het inloggen toont.
 */
export async function herbevestigAdmin(k: Kern, adminId: string, p: { wachtwoordOk: boolean; code?: string | null }): Promise<Uitkomst> {
  const basis = `2fa-admin:${adminId}`, vensters: [number, number][] = [[5, 900]]
  return raad(k, basis, vensters, async (mis) => {
    if (!p.wachtwoordOk) return mis(fout(FOUT_HERBEVESTIGING))
    const eigen = await k.opslag.lees(adminId)
    if (!eigen?.actief) return { ok: true }
    if (!p.code) return fout(FOUT_HERBEVESTIGING)
    const f = await controleerFactor(k, adminId, { code: p.code }, { herbevestiging: true })
    if (!f.ok) return f.status === 429 ? f : mis(fout(FOUT_HERBEVESTIGING))
    return { ok: true }
  })
}
