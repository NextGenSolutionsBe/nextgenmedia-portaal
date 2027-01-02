/**
 * Werking versie 3, fase 6b (28 nov 2026): wie shoot, website-onderhoud met
 * uren en de termijn van het sparrapport. Eén sleutel in Instellingen →
 * Werking: `uitvoering`. Elke waarde heeft een beginwaarde; leeg of ongeldig =
 * die beginwaarde. Nooit een naam in de code: een leeg veld bij "wie" of "met"
 * verwijst naar de instellingen (de uitvoerder van Media, de verantwoordelijke
 * van domein Media).
 * Pure regels (client-safe), getest in tests/werking-v3-fase6b.test.ts.
 */

// ── Shoots ──────────────────────────────────────────────────────────────────

/**
 * "Shoot samen met … tot …" per medewerker. `wie` leeg = de uitvoerder van
 * Media (Planning Media), `met` leeg = de verantwoordelijke van domein Media.
 * Tot en met `tot` (JJJJ-MM-DD) zet de app `met` erbij bij "Wie is erbij".
 */
export type ShootSamen = { wie: string | null; met: string | null; tot: string }

// ── Website-onderhoud ───────────────────────────────────────────────────────

export const ONDERHOUD_PAKKET_KEYS = ['onepager', 'tot5', 'tot10'] as const
export type OnderhoudPakketKey = (typeof ONDERHOUD_PAKKET_KEYS)[number]
export const isOnderhoudPakket = (v: unknown): v is OnderhoudPakketKey => (ONDERHOUD_PAKKET_KEYS as readonly string[]).includes(String(v))
/** Een onderhoudspakket: hoeveel uur aanpassingen per maand inbegrepen is. De prijs staat bij de offertes. */
export type OnderhoudPakket = { key: OnderhoudPakketKey; naam: string; uren: number }

export type UitvoeringInstellingen = {
  shoot_samen: ShootSamen[]
  onderhoud: {
    pakketten: OnderhoudPakket[]
    /** Vanaf welk deel van de inbegrepen uren het belletje het meldt. */
    melding_pct: number
    /** Schuiven ongebruikte uren door naar de volgende maand (één maand)? Nog te beslissen. */
    doorschuiven: boolean
    /** Wat een extra uur kost (excl. btw). Leeg = nog te beslissen. */
    extra_uur_prijs: number | null
  }
  /** Hoeveel dagen na een sparsessie het rapport verstuurd moet zijn. Leeg = nog te beslissen: geen signaal. */
  sparren: { rapport_dagen: number | null }
}

export const STANDAARD_UITVOERING: UitvoeringInstellingen = {
  // Uit de opdracht van 28 nov 2026: de uitvoerder shoot de eerste twee maanden samen met de verantwoordelijke van Media.
  shoot_samen: [{ wie: null, met: null, tot: '2027-01-28' }],
  onderhoud: {
    pakketten: [
      // Prijslijst van 30 nov 2026: tot een kwartier, 1 uur en 1,5 uur per maand.
      { key: 'onepager', naam: 'Onepager', uren: 0.25 },
      { key: 'tot5', naam: "Tot 5 pagina's", uren: 1 },
      { key: 'tot10', naam: "Tot 10 pagina's", uren: 1.5 },
    ],
    melding_pct: 80, doorschuiven: false, extra_uur_prijs: null,
  },
  sparren: { rapport_dagen: null },
}

// ── Nakijken ────────────────────────────────────────────────────────────────

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const naamOfLeeg = (v: unknown): string | null => {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 40) : ''
  return t && /^[\p{L}][\p{L} .'-]*$/u.test(t) ? t : null
}
const getal = (v: unknown, std: number, min: number, max: number): number => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v)
  return Number.isFinite(n) && n >= min && n <= max ? n : std
}
const leegGetal = (v: unknown, min: number, max: number): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v)
  return Number.isFinite(n) && n >= min && n <= max ? n : null
}
export const isDag = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`))

export function leesUitvoering(ruw: unknown): UitvoeringInstellingen {
  const r = obj(ruw), S = STANDAARD_UITVOERING
  const od = obj(r.onderhoud), sp = obj(r.sparren)
  const rp = Array.isArray(od.pakketten) ? (od.pakketten as unknown[]) : []
  return {
    // Een lege lijst blijft leeg (iemand haalde de regel weg); ontbreekt ze, dan de beginwaarde.
    shoot_samen: Array.isArray(r.shoot_samen)
      ? (r.shoot_samen as unknown[]).map((x) => {
          const o = obj(x)
          return isDag(o.tot) ? { wie: naamOfLeeg(o.wie), met: naamOfLeeg(o.met), tot: o.tot } : null
        }).filter((x): x is ShootSamen => !!x).slice(0, 20)
      : S.shoot_samen.map((x) => ({ ...x })),
    onderhoud: {
      pakketten: S.onderhoud.pakketten.map((std) => {
        const x = obj(rp.find((p) => obj(p).key === std.key))
        const naam = typeof x.naam === 'string' && x.naam.trim() ? x.naam.replace(/\s+/g, ' ').trim().slice(0, 40) : std.naam
        return { key: std.key, naam, uren: Math.round(getal(x.uren, std.uren, 0, 200) * 4) / 4 }
      }),
      melding_pct: Math.round(getal(od.melding_pct, S.onderhoud.melding_pct, 1, 100)),
      doorschuiven: od.doorschuiven === true,
      extra_uur_prijs: leegGetal(od.extra_uur_prijs, 0, 100_000),
    },
    sparren: { rapport_dagen: (() => { const n = leegGetal(sp.rapport_dagen, 1, 90); return n === null ? null : Math.round(n) })() },
  }
}

// ── Wie doet het ────────────────────────────────────────────────────────────

const voornaam = (s: string) => s.trim().split(/\s+/)[0]?.toLowerCase() ?? ''
const zelfde = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && voornaam(a) === voornaam(b)

/**
 * Wie welk soort werk doet in Planning Media. Versie 3: shoots doet de
 * uitvoerder van Media, dus ook de shootbriefing (soort `shoot`).
 */
export function planningEigenaars<T extends { uitvoering: string; shoot: string }>(planning: T): T {
  return { ...planning, shoot: planning.uitvoering }
}

/** Rollen uit de instellingen waar een leeg veld naar verwijst. */
export type ShootRollen = { uitvoerder: string; mediaVerantwoordelijke: string }

/** Wie een regel bedoelt: een eigen naam, of de rol uit de instellingen. */
export const wieVanRegel = (r: Pick<ShootSamen, 'wie'>, rollen: ShootRollen) => r.wie ?? rollen.uitvoerder
export const metVanRegel = (r: Pick<ShootSamen, 'met'>, rollen: ShootRollen) => r.met ?? rollen.mediaVerantwoordelijke

/**
 * Wie de app voorstelt bij een shoot op die dag: de uitvoerder van Media, en
 * zolang een regel "shoot samen met … tot …" loopt (tot en met die dag) ook
 * die persoon. Daarna enkel de uitvoerder.
 */
export function shootPloeg(u: Pick<UitvoeringInstellingen, 'shoot_samen'>, rollen: ShootRollen, dag: string): { uitvoerder: string; samen: { naam: string; tot: string }[] } {
  const uitvoerder = rollen.uitvoerder
  const samen: { naam: string; tot: string }[] = []
  for (const r of u.shoot_samen) {
    if (!zelfde(wieVanRegel(r, rollen), uitvoerder) || r.tot < dag) continue
    const met = metVanRegel(r, rollen)
    if (!met || zelfde(met, uitvoerder) || samen.some((s) => zelfde(s.naam, met))) continue
    samen.push({ naam: met, tot: r.tot })
  }
  return { uitvoerder, samen }
}

/** Wat de server meegeeft om de ploeg van een shoot voor te stellen: rollen, regels en per naam de gegevens uit Personeel. */
export type PloegInfo<P extends { naam: string; rol: string }> = { rollen: ShootRollen; shoot_samen: ShootSamen[]; personen: Record<string, P> }

/**
 * Wie bij een nieuwe shoot op die dag bij "Wie is erbij" komt: de uitvoerder
 * en, zolang de periode loopt, wie samen met de uitvoerder shoot. Met de
 * gegevens uit Personeel; zonder functie een korte rol.
 */
export function ploegVoorstel<P extends { naam: string; rol: string }>(info: PloegInfo<P>, dag: string): (P & { samenTot: string | null })[] {
  const p = shootPloeg(info, info.rollen, dag)
  const lid = (naam: string, rol: string, samenTot: string | null) => {
    const x = info.personen[naam]
    return { ...(x ?? ({ naam, rol: '' } as P)), naam: x?.naam || naam, rol: x?.rol || rol, samenTot }
  }
  return [lid(p.uitvoerder, 'Shoot', null), ...p.samen.map((s) => lid(s.naam, 'Shoot', s.tot))]
}
