'use client'

import type { MedewerkerInstellingen } from '@/lib/werking/medewerkers'
import { Groep, Veld, Getal, INP } from './ui'

/**
 * Instellingen → Werking → Medewerkers (versie 3, fase 4): de termijnen en
 * drempels van 1-op-1's, verlof, nakijken, aankopen en gebroken afspraken.
 * Wie de 1-op-1 doet en wie het verlof goedkeurt, staat per medewerker in zijn dossier.
 */
export function GroepMedewerkers({ v, zet, uit }: { v: MedewerkerInstellingen; zet: (w: MedewerkerInstellingen) => void; uit: boolean }) {
  const deel = <K extends keyof MedewerkerInstellingen>(k: K, w: Partial<MedewerkerInstellingen[K]>) => zet({ ...v, [k]: { ...v[k], ...w } })
  return (
    <Groep titel="Medewerkers">
      <p className="text-[12px] text-gray-500 -mt-1 mb-2">{"Wie de 1-op-1's doet en wie het verlof goedkeurt, kies je per medewerker in Personeel."}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Getal label="1-op-1: voorstel om de" eenheid="weken" value={v.een_op_een.interval_weken} min={1} max={8} onChange={(n) => deel('een_op_een', { interval_weken: n })} />
        <Getal label="1-op-1: duur" eenheid="min" value={v.een_op_een.duur_min} min={15} max={120} onChange={(n) => deel('een_op_een', { duur_min: n })} />
        <Getal label="1-op-1: in Op te volgen na" eenheid="dagen" value={v.een_op_een.max_dagen_zonder} min={1} max={120} onChange={(n) => deel('een_op_een', { max_dagen_zonder: n })} hint="Zonder gesprek staat het bij de vennoot die het gesprek doet." />
        <Getal label="Verlof, langere periode: minstens" eenheid="dagen vooraf" value={v.verlof.periode_dagen_vooraf} min={0} max={120} onChange={(n) => deel('verlof', { periode_dagen_vooraf: n })} />
        <Getal label="Verlof, losse dag: minstens" eenheid="werkdagen vooraf" value={v.verlof.losse_dag_werkdagen_vooraf} min={0} max={30} onChange={(n) => deel('verlof', { losse_dag_werkdagen_vooraf: n })} />
        <Veld label="Ziek: bellen vóór" hint="Staat als afspraak bij de ziekte in het dossier.">
          <input className={INP} type="time" value={v.ziekte.bellen_voor} disabled={uit} onChange={(e) => deel('ziekte', { bellen_voor: e.target.value })} />
        </Veld>
        <Getal label="Nakijken: zelf versturen na" eenheid="goedkeuringen" value={v.nakijken.drempel} min={0} max={50} onChange={(n) => deel('nakijken', { drempel: n })} hint="Per soort werk. Vanaf groeifase Daarna wordt niets meer nagekeken." />
        <Getal label="Aankopen zaakvoerders: goedkeuring boven" eenheid="€ incl. btw" value={v.aankopen.drempel_incl} min={0} onChange={(n) => deel('aankopen', { drempel_incl: n })} hint="Een aankoop van een medewerker keurt altijd de vennoot van zijn verlof goed." />
        <Getal label="Gebroken afspraken: tellen over" eenheid="dagen" value={v.afspraken.telperiode_dagen} min={7} max={120} onChange={(n) => deel('afspraken', { telperiode_dagen: n })} />
        <Veld label="Gebroken afspraken: kijken vanaf" hint="Deadlines van vóór die dag stelt de app niet voor.">
          <input className={INP} type="date" value={v.afspraken.vanaf} disabled={uit} onChange={(e) => deel('afspraken', { vanaf: e.target.value })} />
        </Veld>
      </div>
    </Groep>
  )
}
