import { toast } from 'sonner'

/**
 * Tekst naar het klembord. Weigert de browser dat (geen toestemming, een ouder toestel), dan nog eens via een
 * tijdelijk tekstvak. true = het staat er echt.
 */
export async function naarKlembord(tekst: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(tekst); return true } catch { /* hieronder anders */ }
  const vak = document.createElement('textarea')
  vak.value = tekst; vak.style.position = 'fixed'; vak.style.opacity = '0'
  document.body.appendChild(vak); vak.select()
  try { return document.execCommand('copy') } catch { return false } finally { vak.remove() }
}

/** Kopiëren met een melding: ook als het niet lukt, want anders plak je zonder het te weten iets van daarvoor. */
export async function kopieer(tekst: string, melding = 'Gekopieerd.'): Promise<boolean> {
  const gelukt = await naarKlembord(tekst)
  if (gelukt) toast.success(melding)
  else toast.error('Kopiëren lukte niet. Selecteer de tekst en kopieer ze zelf.')
  return gelukt
}
