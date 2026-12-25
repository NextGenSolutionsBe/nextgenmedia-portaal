/**
 * Mag deze gebruiker een taak uit het blok Taken zien en aanpassen? Eén regel voor de lijst én
 * voor een wijziging, zodat je nooit iets kan afvinken dat je niet te zien krijgt.
 * Wat van jou is altijd; een taak bij een kaart enkel wie de Pipeline mag; vast aan één
 * bedrijf enkel dat bedrijf.
 */
export type TaakWie = { userId: string; persoonId: string | null; vast: string | null; magKaarten: boolean }
type Taak = { bedrijf?: string | null; merk?: string | null; persoon_id?: string | null; created_by?: string | null }

export function magTaak(soort: 'team' | 'opdracht', t: Taak, wie: TaakWie): boolean {
  if (t.created_by === wie.userId || (!!wie.persoonId && t.persoon_id === wie.persoonId)) return true
  if (soort === 'opdracht' && !wie.magKaarten) return false
  return !wie.vast || (t.bedrijf ?? t.merk ?? null) === wie.vast
}
