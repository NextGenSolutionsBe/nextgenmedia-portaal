'use client'

// Scripts bij een shoot in de huisstijl van NextGenMedia (3 dec 2026): de
// opgemaakte tekst, een kaart per script en het vinkje "Opgenomen". Gebruikt in
// de Shoot planner, op /shoot/<token> en (compact) in de agenda. Zet dit binnen
// een .ngm-schil (NgmVlak of NgmSchil) voor de lettertypes.

import { useState, type ReactNode } from 'react'
import { Check, Loader2 } from 'lucide-react'
import {
  duurTekst, inlineDelen, scriptBlokken, scriptNummer, scriptStand, scriptTitel, spreekSeconden,
  type Opname, type Opnames, type ShootScript,
} from '@/lib/shoots/scripts'
import { NGM } from '@/lib/ngm-merk'

const { woud: WOUD, varen: VAREN, lijn: LIJN, kalk: KALK, zonnegeel: ZON, mos: MOS } = NGM

const Inline = ({ t }: { t: string }) => <>{inlineDelen(t).map((d, i) => (d.vet ? <strong key={i} className="font-semibold">{d.tekst}</strong> : <span key={i}>{d.tekst}</span>))}</>

/** De tekst van een script, netjes opgemaakt (koppen, labels, opsommingen, regie). */
export function ScriptTekst({ tekst, groot = false }: { tekst: string; groot?: boolean }) {
  const blokken = scriptBlokken(tekst)
  const maat = groot ? 'text-[17px] leading-[1.65]' : 'text-[15px] leading-[1.6]'
  if (!blokken.length) return <p className="text-sm" style={{ color: VAREN }}>Nog geen tekst.</p>
  return (
    <div className={maat} style={{ color: WOUD }}>
      {blokken.map((b, i) => {
        if (b.soort === 'wit') return <div key={i} className="h-3" />
        if (b.soort === 'kop') return <div key={i} className="ngm-titel font-bold text-[16px] mt-3 mb-1 first:mt-0">{b.tekst}</div>
        if (b.soort === 'label') return (
          <div key={i} className="mt-2.5 first:mt-0">
            <div className="ngm-label !text-[10.5px]" style={{ color: VAREN }}>{b.label}</div>
            {b.tekst && <div><Inline t={b.tekst} /></div>}
          </div>
        )
        if (b.soort === 'punt') return <div key={i} className="flex gap-2.5 pl-0.5"><span className="mt-[0.6em] h-1.5 w-1.5 rounded-full shrink-0" style={{ background: WOUD }} /><span><Inline t={b.tekst} /></span></div>
        if (b.soort === 'nummer') return <div key={i} className="flex gap-2"><span className="font-semibold tabular-nums min-w-[1.2em]">{b.nr}.</span><span><Inline t={b.tekst} /></span></div>
        if (b.soort === 'regie') return <div key={i} className="text-[13px] italic pl-2.5 my-1 border-l-2" style={{ color: VAREN, borderColor: MOS }}>{b.tekst}</div>
        return <p key={i}><Inline t={b.tekst} /></p>
      })}
    </div>
  )
}

const tijdKort = (iso: string) => new Date(iso).toLocaleString('nl-BE', { timeZone: 'Europe/Brussels', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** Eén script als kaart: nummer, titel, spreektijd, wie het opnam, rechts het vinkje en eventueel knoppen. */
export function ScriptKaart({ script, index, opname, vinkje, acties, children, groot }: {
  script: ShootScript; index: number; opname?: Opname | null; vinkje?: ReactNode; acties?: ReactNode; children?: ReactNode; groot?: boolean
}) {
  const duur = duurTekst(spreekSeconden(script.tekst))
  return (
    <article id={`script-${script.id}`} className="rounded-2xl border bg-white overflow-hidden scroll-mt-24" style={{ borderColor: LIJN }}>
      <header className="px-4 py-3 border-l-[3px]" style={{ background: KALK, borderLeftColor: ZON }}>
        <div className="flex items-start gap-3">
          <span className="mt-0.5 h-8 w-8 rounded-full flex items-center justify-center text-[12px] font-semibold shrink-0 ngm-label !tracking-normal" style={{ background: WOUD, color: ZON }}>{scriptNummer(index)}</span>
          <div className="min-w-0 flex-1">
            <div className="ngm-label !text-[10px]" style={{ color: VAREN }}>
              Script {scriptNummer(index)}{duur ? ` · ${duur}` : ''}
              {opname && <span className="block sm:inline">{' '}<span className="hidden sm:inline">· </span>Opgenomen{opname.door ? ` door ${opname.door}` : ''} · {tijdKort(opname.op)}</span>}
            </div>
            <h3 className="ngm-titel font-bold text-[18px] leading-snug break-words" style={{ color: WOUD }}>{scriptTitel(script, index)}</h3>
          </div>
          {(vinkje || acties) && <div className="hidden sm:flex items-center gap-1 shrink-0 flex-wrap justify-end">{acties}{vinkje}</div>}
        </div>
        {/* Op de gsm onder de titel, zodat die de volle breedte heeft. */}
        {(vinkje || acties) && <div className="sm:hidden mt-2.5 pl-11 flex items-center gap-1 flex-wrap">{vinkje}{acties}</div>}
      </header>
      <div className="px-4 py-3.5">{children ?? <ScriptTekst tekst={script.tekst} groot={groot} />}</div>
    </article>
  )
}

/** De knop "Opgenomen": leeg = nog op te nemen, vol woud met een vinkje in zonnegeel = opgenomen. */
export function VinkKnop({ aan, bezig, onKlik, disabled, titel, compact }: { aan: boolean; bezig?: boolean; onKlik: () => void; disabled?: boolean; titel?: string; compact?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={aan} disabled={disabled || bezig} onClick={onKlik} title={titel ?? (aan ? 'Opgenomen. Klik om terug open te zetten.' : 'Afvinken als opgenomen')}
      className={`inline-flex items-center gap-1.5 rounded-full border font-semibold transition disabled:opacity-50 ${compact ? 'h-8 w-8 justify-center' : 'h-9 px-3 text-[13px]'}`}
      style={aan ? { background: WOUD, borderColor: WOUD, color: KALK } : { background: '#fff', borderColor: WOUD, color: WOUD }}>
      <span className="h-4 w-4 rounded-[4px] flex items-center justify-center" style={aan ? { background: ZON, color: WOUD } : { border: `1.5px solid ${WOUD}` }}>
        {bezig ? <Loader2 className="h-3 w-3 animate-spin" /> : aan ? <Check className="h-3 w-3" strokeWidth={3} /> : null}
      </span>
      {!compact && (aan ? 'Opgenomen' : 'Opgenomen?')}
    </button>
  )
}

/** Afvinken met de server: geeft de functie en welk script bezig is. Fout = `onFout` (melding of tekst). */
export function useScriptVinken(shootId: string, opnames: Opnames, zet: (o: Opnames) => void, onFout: (m: string) => void) {
  const [bezig, setBezig] = useState<string | null>(null)
  const vink = async (scriptId: string) => {
    if (bezig) return
    const aan = !opnames[scriptId]
    const vorig = opnames
    // Meteen tonen; bij een fout terug.
    const nu: Opnames = { ...opnames }
    if (aan) nu[scriptId] = { op: new Date().toISOString(), door: null }
    else delete nu[scriptId]
    zet(nu); setBezig(scriptId)
    try {
      const r = await fetch(`/api/admin/shoots/${shootId}/scripts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ script_id: scriptId, opgenomen: aan }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error || 'Afvinken mislukt')
      zet(j.opnames ?? nu)
    } catch (e) { zet(vorig); onFout(e instanceof Error ? e.message : 'Afvinken mislukt') } finally { setBezig(null) }
  }
  return { vink, bezig }
}

/** Hoeveel er opgenomen is, met een balk. */
export function ScriptsVoortgang({ scripts, opnames }: { scripts: ShootScript[]; opnames: Opnames }) {
  const st = scriptStand(scripts, opnames)
  const totaal = duurTekst(scripts.reduce((n, s) => n + spreekSeconden(s.tekst), 0))
  if (!st.totaal) return null
  const pct = Math.round((st.opgenomen / st.totaal) * 100)
  return (
    <div className="flex items-center gap-3 flex-wrap text-sm">
      <span className="font-semibold" style={{ color: WOUD }}>{st.opgenomen} van {st.totaal} opgenomen</span>
      <span className="h-1.5 w-32 rounded-full overflow-hidden" style={{ background: LIJN }} aria-hidden><span className="block h-full rounded-full" style={{ width: `${pct}%`, background: WOUD }} /></span>
      {totaal && <span className="ngm-label !text-[10px]" style={{ color: VAREN }}>{totaal} spreektijd</span>}
    </div>
  )
}

/**
 * De scripts zoals de ontvanger van het shootplan ze ziet (/shoot/<token>).
 * Iemand van het team die ingelogd is, kan ook hier afvinken.
 */
export function ScriptsLezen({ shootId, scripts, opnamesStart, kanVinken, pdf }: { shootId: string; scripts: ShootScript[]; opnamesStart: Opnames; kanVinken: boolean; pdf: string }) {
  const [opnames, setOpnames] = useState<Opnames>(opnamesStart)
  const [fout, setFout] = useState<string | null>(null)
  const [enkelOpen, setEnkelOpen] = useState(false)
  const { vink, bezig } = useScriptVinken(shootId, opnames, setOpnames, setFout)
  const st = scriptStand(scripts, opnames)
  const zichtbaar = scripts.map((s, i) => ({ s, i })).filter(({ s }) => !enkelOpen || !opnames[s.id])
  return (
    <section className="space-y-3" id="scripts">
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="text-xl flex-1">Scripts</h2>
        <a href={pdf} target="_blank" rel="noopener noreferrer" className="btn-secondary text-sm">Scripts (pdf)</a>
      </div>
      <ScriptsVoortgang scripts={scripts} opnames={opnames} />
      {st.opgenomen > 0 && st.opgenomen < st.totaal && (
        <div className="flex gap-1.5 text-xs">
          {[[false, 'Alles'], [true, `Nog op te nemen (${st.totaal - st.opgenomen})`]].map(([w, l]) => (
            <button key={String(w)} type="button" onClick={() => setEnkelOpen(w as boolean)} className="rounded-full border px-3 py-1"
              style={enkelOpen === w ? { background: WOUD, color: KALK, borderColor: WOUD } : { borderColor: LIJN, color: WOUD, background: '#fff' }}>{l as string}</button>
          ))}
        </div>
      )}
      {fout && <p className="text-sm text-red-700" role="alert">{fout}</p>}
      <div className="space-y-3">
        {zichtbaar.map(({ s, i }) => (
          <ScriptKaart key={s.id} script={s} index={i} opname={opnames[s.id]} groot
            vinkje={kanVinken ? <VinkKnop aan={!!opnames[s.id]} bezig={bezig === s.id} onKlik={() => { setFout(null); void vink(s.id) }} /> : opnames[s.id] ? <VinkKnop aan disabled onKlik={() => null} titel="Opgenomen" /> : null} />
        ))}
      </div>
    </section>
  )
}
