import { createHash } from 'node:crypto'
import { isEmail } from './meetings/model'

/** Wat de MailComposer doorstuurt, nagekeken vóór er iets vertrekt. Puur, zodat het te testen is. */

/** Eén ontvanger: een gewoon e-mailadres, of "Naam <adres>". */
export function geldigeOntvanger(aan: string): boolean {
  return isEmail(aan.match(/^[^<>]*<([^<>]+)>$/)?.[1] ?? aan)
}

/** Een knop opent een webadres, een mail of een telefoonnummer. */
export function geldigeKnopLink(link: string): boolean {
  return /^(https?:\/\/|mailto:|tel:)[^\s"<>]+$/i.test(link)
}

/**
 * Sleutel voor de mailprovider: dezelfde poging met exact dezelfde mail vertrekt maar één keer, ook als
 * het antwoord van de vorige poging verloren ging. Pas je de mail aan na een fout, dan is het een nieuwe
 * mail (de provider weigert een oude sleutel met een andere inhoud).
 */
export function mailSleutel(verzendSleutel: string | null, mail: readonly (string | null | undefined)[]): string | null {
  if (!verzendSleutel) return null
  return `mail-${verzendSleutel}-${createHash('sha256').update(JSON.stringify(mail)).digest('hex').slice(0, 16)}`
}
