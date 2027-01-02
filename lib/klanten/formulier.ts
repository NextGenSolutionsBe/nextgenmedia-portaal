/**
 * De velden die het bewerkformulier op de klantfiche gebruikt. Alles wat een
 * clientcomponent als prop krijgt, staat leesbaar in de pagina, dus nooit de
 * hele rij (daar zit onder meer de sleutel van de website in).
 */
const VELDEN = [
  'contact_name', 'niche', 'website_url', 'customer_since', 'sales_verantwoordelijke', 'appointment_setter',
  'btw_nummer', 'adres_straat', 'adres_postcode', 'adres_gemeente', 'adres_land', 'facturatie_email',
] as const

export type FormulierKlant = { id: string; company_name: string } & Record<(typeof VELDEN)[number], string | null>

export function formulierKlant(rij: { id: string; company_name: string } & Record<string, unknown>): FormulierKlant {
  const velden = Object.fromEntries(VELDEN.map((v) => [v, (rij[v] as string | null | undefined) ?? null])) as Record<(typeof VELDEN)[number], string | null>
  return { id: rij.id, company_name: rij.company_name, ...velden }
}
