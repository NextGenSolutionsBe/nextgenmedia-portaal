/** Kan deze waarde van een datum-, maand- of uurveld klaar zijn? Het jaar 2, 20 of 202 is iemand die nog aan het typen is. */
export const isKlaarGetypt = (v: string, type: 'date' | 'time' | 'month' = 'date'): boolean =>
  type === 'time' ? /^([01]\d|2[0-3]):[0-5]\d$/.test(v) : type === 'month' ? /^20\d{2}-(0[1-9]|1[0-2])$/.test(v) : /^20\d{2}-\d{2}-\d{2}$/.test(v)

/**
 * Wie 15/01/27 typt, bedoelt 2027, maar de browser maakt er het jaar 27 van. Verder dan twintig jaar vooruit is het
 * de vorige eeuw (een geboortejaar). Een jaar dat nog maar half getypt kan zijn (2 of 20, 1 of 19) blijft wat het is.
 */
export function metEeuw(v: string, ditJaar = new Date().getUTCFullYear()): string {
  const m = /^00(\d{2})(-.+)$/.exec(v)
  if (!m || [0, 1, 2, 19, 20].includes(Number(m[1]))) return v
  const jaar = 2000 + Number(m[1])
  return `${jaar > ditJaar + 20 ? jaar - 100 : jaar}${m[2]}`
}
