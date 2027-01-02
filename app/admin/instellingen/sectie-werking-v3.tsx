'use client'

import type { WerkingInstellingen } from '@/lib/werking/instellingen'
import { Groep, Veld, Getal, Schakelaar, INP } from './ui'

/**
 * Instellingen van werking versie 3 voor Metricool, klanten en betalingen en
 * aanwerven (fase 7, 8 en 9). Leeg bij een naam = de verantwoordelijke van het domein.
 */
export function WerkingV3Groepen({ v, setV, uit }: { v: WerkingInstellingen; setV: (f: (x: WerkingInstellingen) => WerkingInstellingen) => void; uit: boolean }) {
  const mc = v.metricool, kl = v.klanten, aw = v.aanwerven
  const zetMc = (w: Partial<WerkingInstellingen['metricool']>) => setV((x) => ({ ...x, metricool: { ...x.metricool, ...w } }))
  const zetKl = (w: Partial<WerkingInstellingen['klanten']>) => setV((x) => ({ ...x, klanten: { ...x.klanten, ...w } }))
  return (
    <>
      <Groep titel="Contentkalender en Metricool">
        <div className="grid sm:grid-cols-3 gap-3">
          <Veld label="Goedgekeurde posts vanzelf inplannen" hint="Het concept in Metricool wordt ingepland op de dag, het uur en de kanalen van de app.">
            <Schakelaar aan={mc.inplannen} disabled={uit} onChange={(a) => zetMc({ inplannen: a })} label="Inplannen in Metricool" />
          </Veld>
          <Veld label="Uur zonder uur in de app" hint="Enkel als het concept op een andere dag staat.">
            <input className={INP} value={mc.standaard_uur} disabled={uit} onChange={(e) => zetMc({ standaard_uur: e.target.value })} />
          </Veld>
          <Getal label="Niet meer inplannen binnen" eenheid="minuten" value={mc.min_minuten_vooraf} min={0} max={1440} onChange={(n) => zetMc({ min_minuten_vooraf: n })} />
        </div>
      </Groep>
      <Groep titel="Klanten en betalingen">
        <div className="grid sm:grid-cols-3 gap-3">
          <Getal label="Klant wacht op ons: dringend na" eenheid="werkdagen" value={kl.eerste_antwoord_werkdagen} min={0} max={30} onChange={(n) => zetKl({ eerste_antwoord_werkdagen: n })} />
          <Getal label="Gunsten per klant per kwartaal" hint="Daarboven een waarschuwing." value={kl.gunsten_per_kwartaal} min={0} max={20} onChange={(n) => zetKl({ gunsten_per_kwartaal: n })} />
          <Veld label="Wie bewaakt de betalingen?" hint={`Leeg = ${v.domeinen.financien_legal || 'de verantwoordelijke van Financiën & legal'}`}>
            <input className={INP} list="werking-namen" value={kl.betalingen_bewaker} maxLength={40} disabled={uit} onChange={(e) => zetKl({ betalingen_bewaker: e.target.value })} />
          </Veld>
          <Veld label="Wie stopt een klant bij Media?" hint={`Leeg = ${v.domeinen.media || 'de verantwoordelijke van Media'}`}>
            <input className={INP} list="werking-namen" value={kl.stoppen_media} maxLength={40} disabled={uit} onChange={(e) => zetKl({ stoppen_media: e.target.value })} />
          </Veld>
          <Veld label="Wie stopt een klant bij Solutions?" hint={`Leeg = ${v.domeinen.solutions || 'de verantwoordelijke van Solutions'}`}>
            <input className={INP} list="werking-namen" value={kl.stoppen_solutions} maxLength={40} disabled={uit} onChange={(e) => zetKl({ stoppen_solutions: e.target.value })} />
          </Veld>
        </div>
      </Groep>
      <Groep titel="Werkopdrachten voor medewerkers">
        <div className="grid sm:grid-cols-3 gap-3">
          <Veld label="Opleveren rondt het project af" hint="Zodra elke werkopdracht van een projectkaart opgeleverd is, staat de kaart op Afgerond.">
            <Schakelaar aan={v.werkopdrachten.project_afronden} disabled={uit} onChange={(a) => setV((x) => ({ ...x, werkopdrachten: { ...x.werkopdrachten, project_afronden: a } }))} label="Projectkaart afronden" />
          </Veld>
          <Veld label="Taken nakijken" hint="De medewerker zet een taak op Ter controle; enkel jullie zetten ze op Klaar.">
            <Schakelaar aan={v.werkopdrachten.taken_nakijken} disabled={uit} onChange={(a) => setV((x) => ({ ...x, werkopdrachten: { ...x.werkopdrachten, taken_nakijken: a } }))} label="Eerst nakijken" />
          </Veld>
          <Getal label="Op te volgen als niet geaccepteerd na" eenheid="dagen" value={v.werkopdrachten.antwoord_dagen} min={0} max={30} onChange={(n) => setV((x) => ({ ...x, werkopdrachten: { ...x.werkopdrachten, antwoord_dagen: n } }))} />
        </div>
      </Groep>
      <Groep titel="Aanwerven">
        <div className="grid sm:grid-cols-3 gap-3">
          <Getal label="Melding na zoveel weken op rij rood" eenheid="weken" value={aw.rode_weken} min={1} max={26} onChange={(n) => setV((x) => ({ ...x, aanwerven: { rode_weken: n } }))} />
        </div>
      </Groep>
    </>
  )
}
