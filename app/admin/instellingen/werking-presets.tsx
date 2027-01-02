'use client'

import {
  BRANDING_MOMENTEN, brandingInVolgorde, doorlooptijdTekst, presetPrijsTekst, schemaTekst,
  type BrandingMoment, type BrandingPakket, type Preset, type PresetInstellingen,
} from '@/lib/werking/presets'
import { Groep, Veld, Getal, INP } from './ui'

/**
 * Instellingen → Werking: de presets van de offerte-editor (NextGenMedia) en
 * de brandingpakketten (werking versie 3, fase 6a). Elke prijs met haar
 * status; "op maat" heeft geen prijs. Enkel de zaakvoerders passen dit aan.
 */

const GROEPEN: { key: Preset['groep']; label: string }[] = [
  { key: 'website', label: 'Websites' }, { key: 'hosting', label: 'Hosting' }, { key: 'onderhoud', label: 'Onderhoud' },
  { key: 'ads', label: 'Ads' }, { key: 'strategie', label: 'Strategie en sparren' },
]

function Regels({ label, waarde, onChange, disabled }: { label: string; waarde: string[]; onChange: (v: string[]) => void; disabled: boolean }) {
  return (
    <Veld label={label}>
      <textarea className={INP} rows={3} disabled={disabled} value={waarde.join('\n')} placeholder="Eén per regel" onChange={(e) => onChange(e.target.value.split('\n'))} />
    </Veld>
  )
}

export function GroepPresets({ v, zet, uit }: { v: PresetInstellingen; zet: (p: PresetInstellingen) => void; uit: boolean }) {
  const zetItem = (key: string, w: Partial<Preset>) => zet({ ...v, items: v.items.map((x) => (x.key === key ? { ...x, ...w } : x)) })
  const zetPakket = (key: string, w: Partial<BrandingPakket>) => zet({ ...v, branding: { ...v.branding, pakketten: v.branding.pakketten.map((x) => (x.key === key ? { ...x, ...w } : x)) } })
  const zetBranding = (w: Partial<PresetInstellingen['branding']>) => zet({ ...v, branding: { ...v.branding, ...w } })
  const B = v.branding
  return (
    <>
      <Groep titel="Presets in de offerte (NextGenMedia)">
        <p className="text-[12px] text-gray-500 -mt-1 mb-2">Excl. btw. Eén klik in de offerte-editor zet de dienst met haar fiche en prijs op de offerte. Video en foto staan hierboven bij Media.</p>
        <div className="space-y-4">
          {GROEPEN.map((g) => (
            <div key={g.key} className="space-y-2">
              <div className="text-xs font-medium text-gray-600">{g.label}</div>
              {v.items.filter((x) => x.groep === g.key).map((x) => (
                <details key={x.key} className="rounded-xl border border-gray-100 p-3">
                  <summary className="cursor-pointer text-sm flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-medium">{x.naam}</span>
                    <span className="text-gray-500">{presetPrijsTekst(x)}</span>
                    {x.prijs !== null && <span className={`text-[11px] rounded-full px-2 py-0.5 ${x.bevestigd ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-900'}`}>{x.bevestigd ? 'bevestigd' : 'voorstel'}</span>}
                  </summary>
                  <div className="mt-3 space-y-2">
                    <div className="grid gap-2 sm:grid-cols-3 items-end">
                      <Veld label="Naam op de offerte"><input className={INP} value={x.naam} maxLength={90} disabled={uit} onChange={(e) => zetItem(x.key, { naam: e.target.value })} /></Veld>
                      {x.prijs === null
                        ? <Veld label="Prijs"><p className="text-sm text-gray-500 py-2">Op maat: de prijs vul je in de offerte in.</p></Veld>
                        : <Getal label={x.per === 'maand' ? 'Prijs per maand' : 'Prijs'} eenheid="€" value={x.prijs} min={0} onChange={(w) => zetItem(x.key, { prijs: w })} />}
                      {x.prijs !== null && (
                        <div className="flex flex-col gap-1 pb-1">
                          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={x.vanaf} disabled={uit} onChange={(e) => zetItem(x.key, { vanaf: e.target.checked })} />Vanaf-prijs</label>
                          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={x.bevestigd} disabled={uit} onChange={(e) => zetItem(x.key, { bevestigd: e.target.checked })} />Bevestigd</label>
                        </div>
                      )}
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Regels label="Inbegrepen" waarde={x.inbegrepen} disabled={uit} onChange={(w) => zetItem(x.key, { inbegrepen: w })} />
                      <Regels label="Niet inbegrepen" waarde={x.niet} disabled={uit} onChange={(w) => zetItem(x.key, { niet: w })} />
                    </div>
                  </div>
                </details>
              ))}
            </div>
          ))}
        </div>
      </Groep>

      <Groep titel="Branding">
        <p className="text-[12px] text-gray-500 -mt-1 mb-2">
          {B.bevestigd ? 'Bevestigd.' : 'Voorstel uit de opdracht, nog niet bevestigd.'} Op de offerte in de volgorde Autoriteit, Compleet, Basis. Wat elk pakket inhoudt, vullen jullie zelf in.
        </p>
        <div className="space-y-3">
          {brandingInVolgorde(B.pakketten).map((p) => {
            const pct = (m: BrandingMoment) => p.schema.find((s) => s.moment === m)?.pct ?? 0
            const zetPct = (m: BrandingMoment, n: number) => {
              const nieuw = BRANDING_MOMENTEN.map((x) => ({ moment: x.key as BrandingMoment, pct: x.key === m ? (Number.isFinite(n) ? n : 0) : pct(x.key) })).filter((s) => s.pct > 0)
              zetPakket(p.key, { schema: nieuw })
            }
            const som = p.schema.reduce((t, s) => t + s.pct, 0)
            return (
              <div key={p.key} className="rounded-xl border border-gray-100 p-3 space-y-2">
                <div className="text-sm"><span className="font-medium">{p.naam}</span> <span className="text-gray-500">· {doorlooptijdTekst(p)} · {schemaTekst(p.schema)}</span></div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
                  <Veld label="Naam"><input className={INP} value={p.naam} maxLength={30} disabled={uit} onChange={(e) => zetPakket(p.key, { naam: e.target.value })} /></Veld>
                  <Getal label="Prijs" eenheid="€" value={p.prijs} min={0} onChange={(w) => zetPakket(p.key, { prijs: w })} />
                  <Getal label="Doorlooptijd van" eenheid="weken" value={p.weken_van} min={1} onChange={(w) => zetPakket(p.key, { weken_van: w })} />
                  <Getal label="tot" eenheid="weken" value={p.weken_tot} min={1} onChange={(w) => zetPakket(p.key, { weken_tot: w })} />
                  <Getal label="Revisierondes logo" value={p.revisies_logo} min={0} max={10} onChange={(w) => zetPakket(p.key, { revisies_logo: w })} />
                </div>
                <div className="grid grid-cols-3 gap-2 items-end">
                  {BRANDING_MOMENTEN.map((m) => <Getal key={m.key} label={`Betaling ${m.label}`} eenheid="%" value={pct(m.key)} min={0} max={100} onChange={(w) => zetPct(m.key, w)} />)}
                </div>
                {Math.round(som) !== 100 && <p className="text-[12px] text-red-700">Samen {som}%: dat moet 100% zijn, anders blijft het schema van daarvoor.</p>}
                <div className="grid gap-2 sm:grid-cols-2">
                  <Regels label="Inbegrepen" waarde={p.inbegrepen} disabled={uit} onChange={(w) => zetPakket(p.key, { inbegrepen: w })} />
                  <Regels label="Niet inbegrepen" waarde={p.niet} disabled={uit} onChange={(w) => zetPakket(p.key, { niet: w })} />
                </div>
              </div>
            )
          })}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Getal label="Extra revisieronde" eenheid="€" value={B.extra_ronde} min={0} onChange={(w) => zetBranding({ extra_ronde: w })} hint="Dit bedrag toont Opleveringen bij een extra ronde." />
          <Getal label="Upgradegarantie" eenheid="dagen" value={B.upgrade_dagen} min={0} max={365} onChange={(w) => zetBranding({ upgrade_dagen: w })} hint="Binnen deze termijn een pakket hoger = enkel het verschil." />
          <Getal label="Feedback binnen" eenheid="werkdagen" value={B.feedback_werkdagen} min={0} max={60} onChange={(w) => zetBranding({ feedback_werkdagen: w })} hint="Later = de planning schuift evenveel werkdagen op." />
          <Veld label="Branding bevestigd">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={B.bevestigd} disabled={uit} onChange={(e) => zetBranding({ bevestigd: e.target.checked })} />Prijzen, schema&apos;s en de extra ronde goedgekeurd</label>
          </Veld>
        </div>
      </Groep>
    </>
  )
}
