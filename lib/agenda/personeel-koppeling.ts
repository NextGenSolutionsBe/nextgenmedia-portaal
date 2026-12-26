/**
 * Welke persoon in de agenda bij een dossier in Personeel hoort: op de login, anders op het ClickUp-nummer. De dossiers van
 * de zaakvoerders hebben geen eigen login; zonder die tweede brug telde hun verlof of ziekte nergens mee.
 */
export function agendaPersoonVan<P extends { user_id?: string | null; clickup_id?: number | string | null }>(
  dossier: { auth_user_id?: string | null; clickup_user_id?: number | string | null }, personen: P[],
): P | null {
  const op = (waarde: unknown, veld: 'user_id' | 'clickup_id') => (waarde ? personen.find((p) => p[veld] != null && String(p[veld]) === String(waarde)) : undefined)
  return op(dossier.auth_user_id, 'user_id') ?? op(dossier.clickup_user_id, 'clickup_id') ?? null
}
