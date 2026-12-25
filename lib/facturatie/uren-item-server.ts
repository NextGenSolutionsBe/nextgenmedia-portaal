import 'server-only'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (t: string) => any }

/**
 * Iemand past zelf een regel aan van een maanditem met uren: vanaf dan werkt de app dat item niet meer bij
 * en gaan nieuwe uren naar het volgende (geschreven_bedrag leeg, zie syncUrenFacturen). Altijd vóór de regel
 * zelf: lukt het niet, dan wordt er niets bewaard. Een gewone factuur heeft geen koppeling met uren: er verandert niets.
 */
export async function urenItemZelfAangepast(admin: Admin, invoiceId: string | null | undefined): Promise<void> {
  if (!invoiceId) return
  const { error } = await admin.from('project_facturen').update({ geschreven_bedrag: null }).eq('invoice_id', invoiceId).eq('soort', 'uren')
  if (error) throw new Error(error.message)
}
