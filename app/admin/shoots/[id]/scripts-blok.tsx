'use client'

// Scripts in de Shoot planner (3 dec 2026): plakken, aanpassen, volgorde en
// afvinken als opgenomen. De tekst staat bij het plan (Bewaren), het vinkje
// bewaart meteen en apart (zie lib/shoots/scripts.ts).

import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { ArrowDown, ArrowUp, ClipboardPaste, FileText, Pencil, Plus, ScrollText, Trash2, X } from 'lucide-react'
import { NgmVlak } from '@/components/ngm-merk'
import { ScriptKaart, ScriptsVoortgang, VinkKnop, useScriptVinken } from '@/components/shoots/scripts'
import { INP } from '@/app/admin/instellingen/ui'
import { NGM } from '@/lib/ngm-merk'
import {
  SCRIPT_MAX, nieuweScripts, schoneTekst, scriptStand, scriptTitel, scriptsUitTekst,
  type Opnames, type ShootScript,
} from '@/lib/shoots/scripts'

export function ScriptsBlok({ shootId, scripts, zetScripts, opnames, zetOpnames, bewaard, magAanpassen }: {
  /** null = nog niet aangemaakt (afvinken kan pas na bewaren). */
  shootId: string | null
  scripts: ShootScript[]
  zetScripts: (f: (s: ShootScript[]) => ShootScript[]) => void
  opnames: Opnames
  zetOpnames: (o: Opnames) => void
  /** De scripts zoals ze bewaard zijn: enkel die kan je afvinken. */
  bewaard: Set<string>
  magAanpassen: boolean
}) {
  const [plakOpen, setPlakOpen] = useState(false)
  const [plak, setPlak] = useState('')
  const [bewerk, setBewerk] = useState<Set<string>>(new Set())
  const [enkelOpen, setEnkelOpen] = useState(false)
  const { vink, bezig } = useScriptVinken(shootId ?? '', opnames, zetOpnames, (m) => toast.error(m))
  const gevonden = useMemo(() => (plak.trim() ? scriptsUitTekst(plak) : []), [plak])
  const st = scriptStand(scripts, opnames)
  const ruimte = SCRIPT_MAX.aantal - scripts.length

  const zet = (id: string, deel: Partial<ShootScript>) => zetScripts((l) => l.map((s) => (s.id === id ? { ...s, ...deel } : s)))
  const schuif = (i: number, r: -1 | 1) => zetScripts((l) => {
    const j = i + r
    if (j < 0 || j >= l.length) return l
    const n = [...l]; [n[i], n[j]] = [n[j], n[i]]; return n
  })
  const wissel = (id: string) => setBewerk((b) => { const n = new Set(b); if (n.has(id)) n.delete(id); else n.add(id); return n })

  const voegToe = (alsEen: boolean) => {
    const bron = alsEen ? [{ titel: '', tekst: schoneTekst(plak) }] : gevonden
    if (!bron.length) return
    if (bron.length > ruimte) { toast.error(`Er kunnen nog ${ruimte} scripts bij (hoogstens ${SCRIPT_MAX.aantal} per shoot).`); return }
    const nieuw = nieuweScripts(bron)
    zetScripts((l) => [...l, ...nieuw])
    setPlak(''); setPlakOpen(false)
    toast.success(`${nieuw.length === 1 ? 'Script' : `${nieuw.length} scripts`} toegevoegd. Bewaar om ${nieuw.length === 1 ? 'het' : 'ze'} vast te zetten.`)
    setTimeout(() => document.getElementById(`script-${nieuw[0].id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }
  const leeg = () => {
    if (ruimte <= 0) { toast.error(`Hoogstens ${SCRIPT_MAX.aantal} scripts per shoot.`); return }
    const [s] = nieuweScripts([{ titel: `Script ${scripts.length + 1}`, tekst: '' }])
    zetScripts((l) => [...l, s])
    setBewerk((b) => new Set(b).add(s.id))
  }
  const weg = (s: ShootScript, i: number) => {
    const oud = scripts
    zetScripts((l) => l.filter((x) => x.id !== s.id))
    toast.success(`${scriptTitel(s, i)} weggehaald. Bewaar om het vast te zetten.`, { action: { label: 'Ongedaan maken', onClick: () => zetScripts(() => oud) } })
  }

  const zichtbaar = scripts.map((s, i) => ({ s, i })).filter(({ s }) => !enkelOpen || !opnames[s.id])

  return (
    <section id="scripts" className="card-base space-y-3 scroll-mt-24">
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="font-semibold flex-1 flex items-center gap-2"><ScrollText className="h-4 w-4 text-gray-400" />Scripts</h2>
        {shootId && scripts.length > 0 && (
          <a href={`/api/admin/shoots/${shootId}/pdf?deel=scripts`} target="_blank" rel="noopener noreferrer" className="btn-secondary text-xs"><FileText className="h-3.5 w-3.5" />Scripts (pdf)</a>
        )}
        {magAanpassen && (
          <>
            <button type="button" onClick={() => setPlakOpen((o) => !o)} className="btn-secondary text-xs"><ClipboardPaste className="h-3.5 w-3.5" />Script plakken</button>
            <button type="button" onClick={leeg} className="btn-secondary text-xs"><Plus className="h-3.5 w-3.5" />Leeg script</button>
          </>
        )}
      </div>

      {plakOpen && magAanpassen && (
        <div className="rounded-xl border border-gray-200 p-3 space-y-2 bg-gray-50/60">
          <textarea autoFocus rows={10} className={INP} value={plak} onChange={(e) => setPlak(e.target.value)}
            placeholder={'Plak hier één of meer scripts.\n\nReel 1: Achter de schermen\nHook: Om 5 uur is het hier al druk.\n(Bram loopt binnen met de camera)\nVoice-over: …\n\nReel 2: …'} />
          <p className="text-[11px] text-gray-500">Staat er &quot;Reel 1:&quot;, &quot;Script 2&quot; of een lijn (---) tussen, dan worden het aparte scripts. &quot;Hook:&quot; wordt een label, een regel tussen haakjes regie, &quot;- &quot; een opsomming.</p>
          {gevonden.length > 0 && (
            <div className="text-sm">
              <span className="font-medium">{gevonden.length === 1 ? '1 script' : `${gevonden.length} scripts`} gevonden:</span>{' '}
              <span className="text-gray-600">{gevonden.map((g, i) => g.titel || `Script ${scripts.length + i + 1}`).join(' · ')}</span>
            </div>
          )}
          <div className="flex items-center gap-2 flex-wrap">
            <button type="button" disabled={!gevonden.length} onClick={() => voegToe(false)} className="btn-primary text-sm">
              <Plus className="h-4 w-4" />{gevonden.length > 1 ? `${gevonden.length} scripts toevoegen` : 'Toevoegen'}
            </button>
            {gevonden.length > 1 && <button type="button" onClick={() => voegToe(true)} className="btn-secondary text-sm">Als één script</button>}
            <button type="button" onClick={() => { setPlak(''); setPlakOpen(false) }} className="text-sm text-gray-500 hover:text-gray-800 inline-flex items-center gap-1"><X className="h-3.5 w-3.5" />Annuleren</button>
          </div>
        </div>
      )}

      {scripts.length === 0 && !plakOpen && (
        <p className="text-sm text-gray-500">Nog geen scripts. Plak ze hier: ze staan dan netjes in de huisstijl van NextGenMedia, mee in de pdf, en tijdens de shoot vink je af wat opgenomen is.</p>
      )}

      {scripts.length > 0 && (
        <NgmVlak>
          <div className="rounded-2xl p-3 sm:p-4 space-y-3" style={{ background: NGM.kalk }}>
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex-1 min-w-0"><ScriptsVoortgang scripts={scripts} opnames={opnames} /></div>
              {st.opgenomen > 0 && st.opgenomen < st.totaal && (
                <div className="flex gap-1.5 text-xs">
                  {([[false, 'Alles'], [true, `Nog op te nemen (${st.totaal - st.opgenomen})`]] as const).map(([w, l]) => (
                    <button key={String(w)} type="button" onClick={() => setEnkelOpen(w)} className="rounded-full border px-3 py-1"
                      style={enkelOpen === w ? { background: NGM.woud, color: NGM.kalk, borderColor: NGM.woud } : { borderColor: NGM.lijn, color: NGM.woud, background: '#fff' }}>{l}</button>
                  ))}
                </div>
              )}
            </div>
            {zichtbaar.map(({ s, i }) => {
              const kanVinken = !!shootId && bewaard.has(s.id) && magAanpassen
              const open = bewerk.has(s.id)
              return (
                <ScriptKaart key={s.id} script={s} index={i} opname={opnames[s.id]}
                  vinkje={<VinkKnop aan={!!opnames[s.id]} bezig={bezig === s.id} disabled={!kanVinken} onKlik={() => void vink(s.id)}
                    titel={!magAanpassen ? 'Je kan shoots niet aanpassen.' : !kanVinken ? 'Bewaar eerst, dan kan je dit script afvinken.' : undefined} />}
                  acties={magAanpassen ? (
                    <>
                      <IconKnop label="Naar boven" onClick={() => schuif(i, -1)} disabled={i === 0 || enkelOpen}><ArrowUp className="h-4 w-4" /></IconKnop>
                      <IconKnop label="Naar beneden" onClick={() => schuif(i, 1)} disabled={i === scripts.length - 1 || enkelOpen}><ArrowDown className="h-4 w-4" /></IconKnop>
                      <IconKnop label={open ? 'Klaar met aanpassen' : 'Aanpassen'} onClick={() => wissel(s.id)} actief={open}><Pencil className="h-4 w-4" /></IconKnop>
                      <IconKnop label="Script weghalen" onClick={() => weg(s, i)} gevaar><Trash2 className="h-4 w-4" /></IconKnop>
                    </>
                  ) : null}>
                  {open ? (
                    <div className="space-y-2">
                      <input aria-label="Titel" className={INP} value={s.titel} onChange={(e) => zet(s.id, { titel: e.target.value })} placeholder={`Script ${i + 1}`} maxLength={SCRIPT_MAX.titel} />
                      <textarea aria-label="Tekst" rows={Math.min(22, Math.max(8, s.tekst.split('\n').length + 2))} className={INP} value={s.tekst} onChange={(e) => zet(s.id, { tekst: e.target.value })}
                        placeholder={'Hook: …\n(regie tussen haakjes)\nVoice-over: …\n- opsomming'} />
                      <div className="flex justify-end"><button type="button" onClick={() => wissel(s.id)} className="btn-secondary text-xs">Klaar</button></div>
                    </div>
                  ) : undefined}
                </ScriptKaart>
              )
            })}
          </div>
        </NgmVlak>
      )}
    </section>
  )
}

function IconKnop({ label, onClick, disabled, actief, gevaar, children }: { label: string; onClick: () => void; disabled?: boolean; actief?: boolean; gevaar?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label}
      className={`h-8 w-8 rounded-full flex items-center justify-center disabled:opacity-30 ${gevaar ? 'hover:bg-red-50 hover:text-red-600' : 'hover:bg-white'} ${actief ? 'bg-white' : ''}`}
      style={{ color: NGM.varen }}>
      {children}
    </button>
  )
}
