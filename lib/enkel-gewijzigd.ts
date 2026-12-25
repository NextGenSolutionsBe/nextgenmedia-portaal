/**
 * Enkel wat je in een venster zelf veranderde. Stuurt een venster alle velden mee, dan zet Bewaren terug wat een collega
 * intussen aanpaste: het opende met wat er toen stond, soms uren geleden.
 *
 *   const velden = { naam: naam.trim(), bedrag }      // wat Bewaren verstuurt
 *   const begin = useRef(velden)                      // zoals het venster openging
 *   body: { id, ...enkelGewijzigd(velden, begin.current) }
 *
 * Blijft het venster na het bewaren open, zet begin.current dan op wat bewaard is: anders gaat terugzetten niet meer mee.
 * De server moet een veld dat niet meekomt laten zoals het is.
 */
export function enkelGewijzigd<T extends object>(nu: T, begin: { [K in keyof T]?: unknown }): Partial<T> {
  return Object.fromEntries(Object.entries(nu).filter(([k, waarde]) => !gelijk(waarde, begin[k as keyof T]))) as Partial<T>
}

/** Zelfde inhoud: ook voor een lijst of object. Niet ingevuld is niet ingevuld (undefined of null). */
const gelijk = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
