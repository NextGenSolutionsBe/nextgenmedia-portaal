/** Kan deze waarde van een datum- of uurveld klaar zijn? Het jaar 2, 20 of 202 is iemand die nog aan het typen is. */
export const isKlaarGetypt = (v: string, type: 'date' | 'time' = 'date'): boolean =>
  type === 'time' ? /^([01]\d|2[0-3]):[0-5]\d$/.test(v) : /^20\d{2}-\d{2}-\d{2}$/.test(v)
