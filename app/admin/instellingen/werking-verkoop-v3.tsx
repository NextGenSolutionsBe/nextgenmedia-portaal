'use client'

import type { KlantcontactInstellingen } from '@/lib/werking/verkoop-v3'
import { SMS_STANDAARD } from '@/lib/werking/verkoop-v3'
import { Groep, Veld, Getal, INP } from './ui'

/**
 * Instellingen → Werking → Klantcontact (werking versie 3, fase 5): de
 * maandelijkse klantcall, de persoonlijke link naar het auditrapport, de
 * cadeautaak bij een doorverwijzing en de sms na een gemist belletje.
 */
export function KlantcontactGroep({ v, zet, uit }: { v: KlantcontactInstellingen; zet: (w: Partial<KlantcontactInstellingen>) => void; uit: boolean }) {
  return (
    <Groep titel="Klantcontact">
      <p className="text-[12px] text-gray-500 -mt-1 mb-2">De verantwoordelijke van een klant ("Klant van") belt hem één keer per maand. Klanten met een lopend contract tellen mee.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Getal label="Klantcall in Op te volgen vanaf de" eenheid="e van de maand" value={v.call_vanaf_dag} min={1} max={28} onChange={(w) => zet({ call_vanaf_dag: w })} hint="Wie deze maand nog niet gebeld is, staat vanaf die dag in Op te volgen." />
        <Getal label="Link naar het auditrapport werkt" eenheid="dagen" value={v.rapport_link_dagen} min={1} max={120} onChange={(w) => zet({ rapport_link_dagen: w })} hint="Na het versturen. Een getekend rapport blijft altijd te bekijken." />
        <Getal label="Cadeau na een doorverwijzing: klaar binnen" eenheid="dagen" value={v.cadeau_dagen} min={0} max={60} onChange={(w) => zet({ cadeau_dagen: w })} hint="Na de handtekening van de nieuwe klant. Een persoonlijk cadeau, nooit een korting." />
        <Veld label="Sms na een gemist belletje" hint="[voornaam], [afzender] en [bedrijf] vult de app in. Leeg = de tekst hieronder. Er vertrekt nooit iets vanzelf." breed>
          <textarea className={INP} rows={3} maxLength={500} disabled={uit} value={v.sms_tekst} placeholder={SMS_STANDAARD} onChange={(e) => zet({ sms_tekst: e.target.value })} />
        </Veld>
      </div>
    </Groep>
  )
}
