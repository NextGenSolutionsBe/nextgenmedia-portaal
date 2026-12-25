/**
 * Wie mag wat met een space, map of lijst in de agenda? Pure regels (tests/agenda-zicht.test.ts), boven op
 * het recht op de agenda en op "je ziet hem":
 *  · Zie je hem enkel omdat een collega zijn agenda met jou deelt, dan beslis je niet wie hem ziet, waar hij
 *    staat of dat hij weg mag. Ook niet als zaakvoerder. Naam, kleur en klant wel.
 *  · Een space voor iedereen maakt enkel een zaakvoerder of de verantwoordelijke privé.
 *  · Een map of lijst voor iedereen met werk van collega's erin maakt enkel een zaakvoerder privé: anders is ze
 *    voor alle anderen weg en kan niemand dat nog terugdraaien.
 *  · Vast aan één bedrijf: niet aan een mapje boven je eigen mappen (daar zit ook werk van het andere in).
 */
import type { Zicht } from './server'

export type ContainerSoort = 'space' | 'map' | 'lijst'
type Z = Pick<Zicht, 'ik' | 'leden' | 'spaces' | 'mappen' | 'lijsten' | 'zichtbaar' | 'vast' | 'volledig'>
const ledenVan = (z: Z, soort: ContainerSoort, id: string) => z.leden.get(`${soort}:${id}`) ?? []
const ANDERS = 'Hier zit ook werk van het andere bedrijf in. Vraag het aan een zaakvoerder.'

/** Zichtbaar via een gedeelde agenda: ergens in de keten staan leden, en jij bent er geen. */
export function enkelGedeeld(z: Z, soort: ContainerSoort, id: string): boolean {
  const vreemd = (s: ContainerSoort, x: string) => { const l = ledenVan(z, s, x); return l.length > 0 && !l.includes(z.ik) }
  if (vreemd(soort, id)) return true
  if (soort === 'space') return false
  const lijst = soort === 'lijst' ? z.lijsten.find((l) => l.id === id) : null
  let map = z.mappen.find((m) => m.id === (soort === 'map' ? id : lijst?.map_id))
  const space = lijst?.space_id ?? map?.space_id
  for (let i = 0; map && i < 8; i++) {
    if (vreemd('map', map.id)) return true
    const ouder: string | null = map.parent_id
    map = ouder ? z.mappen.find((m) => m.id === ouder) : undefined
  }
  return !!space && vreemd('space', space)
}

/** Is deze plek afgesloten: staan er leden op die map, een map erboven of de space? */
function afgesloten(z: Z, plek: { map_id?: string | null; space_id?: string | null }): boolean {
  let map = plek.map_id ? z.mappen.find((m) => m.id === plek.map_id) : undefined
  const space = map?.space_id ?? plek.space_id
  for (let i = 0; map && i < 8; i++) {
    if (ledenVan(z, 'map', map.id).length) return true
    const ouder: string | null = map.parent_id
    map = ouder ? z.mappen.find((m) => m.id === ouder) : undefined
  }
  return !!space && ledenVan(z, 'space', space).length > 0
}

/** Gaat een map of lijst die iedereen ziet naar een plek die niet iedereen ziet? Dan is ze voor de anderen weg, net als bij privé maken. */
export function gaatNaarPrive(z: Z, soort: 'map' | 'lijst', id: string, doel: { map_id?: string | null; space_id?: string | null }): boolean {
  if (ledenVan(z, soort, id).length) return false
  const map = soort === 'map' ? z.mappen.find((m) => m.id === id) : null
  const lijst = soort === 'lijst' ? z.lijsten.find((l) => l.id === id) : null
  const nu = map ? { map_id: map.parent_id, space_id: map.space_id } : { map_id: lijst?.map_id, space_id: lijst?.space_id }
  return !afgesloten(z, nu) && afgesloten(z, doel)
}

/** Deze map en alles eronder. */
export function mappenOnder(z: Pick<Z, 'mappen'>, id: string): Set<string> {
  const onder = new Set([id])
  for (let i = 0; i < 8; i++) for (const m of z.mappen) if (m.parent_id && onder.has(m.parent_id)) onder.add(m.id)
  return onder
}

/**
 * Wie ziet hem nu en wie zou hem daarna zien (leeg = iedereen)? Het venster van een space stuurt altijd alles
 * mee, ook als enkel de naam verandert: `anders` zegt of er echt iets verandert.
 */
export function nieuweLeden(z: Z, soort: ContainerSoort, id: string, prive: boolean, gekozen: string[]): { leden: string[]; anders: boolean } {
  const nu = ledenVan(z, soort, id)
  // Wie hem privé zet, ziet hem zelf altijd.
  const leden = prive ? [...new Set([...(!nu.length || nu.includes(z.ik) ? [z.ik] : []), ...gekozen])] : []
  return { leden, anders: leden.length !== nu.length || leden.some((x) => !nu.includes(x)) }
}

export type ContainerVraag = { wat: 'wijzig' | 'verwijder' | 'herstel'; verplaatst?: boolean; leden?: { leden: string[]; anders: boolean }; verantwoordelijke?: string | null; werkVanAnderen?: boolean; naarPrive?: boolean }

/** Waarom mag dit niet (null = mag)? Gaat ervan uit dat je hem ziet. */
export function redenContainerNiet(z: Z, k: { isAdmin: boolean }, soort: ContainerSoort, id: string, v: ContainerVraag): string | null {
  const ledenAnders = !!v.leden?.anders
  if (z.vast) {
    if (soort === 'map' && !z.volledig?.has(id)) return ANDERS
    if (soort === 'space' && !ledenVan(z, 'space', id).includes(z.ik)) return ANDERS
    // Alles eronder gaat mee: dan moet je dat ook allemaal zien.
    if (soort === 'map' && (v.verplaatst || v.wat === 'verwijder' || (ledenAnders && v.leden!.leden.length > 0))) {
      const onder = mappenOnder(z, id)
      if ([...onder].some((m) => !z.volledig?.has(m)) || z.lijsten.some((l) => l.map_id && onder.has(l.map_id) && !z.zichtbaar.lijsten.has(l.id))) return ANDERS
    }
  }
  if ((ledenAnders || v.verplaatst || v.wat === 'verwijder') && enkelGedeeld(z, soort, id)) return 'Dit is de agenda van een collega. Enkel die kan dit aanpassen.'
  if (soort === 'space' && !k.isAdmin) {
    const nu = z.spaces.find((s) => s.id === id)?.verantwoordelijke_id ?? null
    if (v.verantwoordelijke && v.verantwoordelijke === z.ik && nu !== z.ik) return 'Enkel een zaakvoerder kan jou verantwoordelijk maken voor deze space.'
    if (ledenAnders && !ledenVan(z, 'space', id).length && nu !== z.ik) return 'Enkel een zaakvoerder of de verantwoordelijke kan deze space privé maken.'
  }
  if (soort !== 'space' && !k.isAdmin && v.werkVanAnderen && v.naarPrive) return `Hier zit ook werk van collega's in. Enkel een zaakvoerder kan deze ${soort} naar een privéplek verplaatsen.`
  if (soort !== 'space' && !k.isAdmin && v.werkVanAnderen && ledenAnders && !ledenVan(z, soort, id).length) return `Hier zit ook werk van collega's in. Enkel een zaakvoerder kan deze ${soort} privé maken.`
  return null
}
