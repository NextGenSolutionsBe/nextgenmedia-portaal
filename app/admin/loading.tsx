/**
 * Laadscherm voor de hele adminshell.
 *
 * Dit bestand doet twee dingen, en het tweede is het belangrijkste.
 *
 * 1. Je ziet meteen dát er iets gebeurt na een klik, in plaats van een pagina
 *    die stilstaat tot alle data binnen is.
 *
 * 2. HET REMT DE PREFETCH-STORM. Next haalt links in beeld vooruit op. Bij een
 *    DYNAMISCHE route (en dat is hier alles, force-dynamic) gaat dat vooruit
 *    ophalen tot aan de dichtstbijzijnde loading-grens. Zonder dit bestand was
 *    er geen grens en werd dus de VOLLEDIGE pagina op de server gerenderd —
 *    inclusief al haar databasequery's. Met 34 menu-items betekende één keer
 *    inloggen ~25 volledige paginarenders tegelijk. Op het gratis Supabase-plan
 *    liep de middleware daarop vast, en dan is de hele app onbereikbaar
 *    (504 MIDDLEWARE_INVOCATION_TIMEOUT).
 *
 * Kortom: weghalen betekent dat de app weer kan gaan hangen.
 */
import { LaadSkelet } from '@/components/admin/laad-skelet'

export default function Loading() {
  return <LaadSkelet />
}
