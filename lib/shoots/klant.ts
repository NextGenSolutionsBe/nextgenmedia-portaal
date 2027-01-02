// Welke shoots de klant in de klantapp ziet (Social media en het shootdocument).

/**
 * Een concept is nog niet afgesproken: de klant ziet het pas als we het plan al
 * doorstuurden. Een geannuleerde shoot blijft staan (zijn feedback en ideeën hangen
 * eraan), met het label Geannuleerd.
 */
export const klantZietShoot = (s: { status?: string | null; laatst_verstuurd_op?: string | null }): boolean =>
  s.status !== 'concept' || !!s.laatst_verstuurd_op

/** Dezelfde regel als filter voor de databank (.or). */
export const KLANT_ZIET_SHOOT = 'status.neq.concept,laatst_verstuurd_op.not.is.null'
