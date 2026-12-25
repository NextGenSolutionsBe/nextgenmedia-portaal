'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2 } from 'lucide-react'
import { leesHerinneringen, maandNaam, serieNaam, type Instellingen } from '@/lib/fiscaal/model'
import { opBewaard } from '@/lib/op-bewaard'
import { api, type Data } from './gedeeld'

/**
 * Instellingen van Boekhouding & Fiscaal. Bewaren werkt de toekomstige taken en
 * deadlines vanzelf bij; afgewerkte taken en wat iemand zelf aanpaste blijven.
 */
export function InstellingenScherm({ data, onBewaard }: { data: Data; onBewaard: () => void }) {
  const [inst, setInst] = useState<Instellingen>(data.instellingen)
  const [herinneringen, setHerinneringen] = useState(data.instellingen.herinneringen.join(', '))
  /** Wat er bewaard stond toen dit scherm het toonde. Komen er verse gegevens, dan blijft enkel staan wat je zelf al veranderde. */
  const [begin, setBegin] = useState<Instellingen>(data.instellingen)
  useEffect(() => {
    const vers = data.instellingen
    setInst((x) => opBewaard(vers, begin, x))
    setHerinneringen((h) => (h === begin.herinneringen.join(', ') ? vers.herinneringen.join(', ') : h))
    setBegin(vers)
  }, [data.instellingen]) // eslint-disable-line react-hooks/exhaustive-deps
  const [bezig, setBezig] = useState(false)
  const ez = (k: keyof Instellingen['eenmanszaak'], v: unknown) => setInst((x) => ({ ...x, eenmanszaak: { ...x.eenmanszaak, [k]: v } }))
  const bv = (k: keyof Instellingen['bv'], v: unknown) => setInst((x) => ({ ...x, bv: { ...x.bv, [k]: v } }))
  const bewaar = async () => {
    const h = leesHerinneringen(herinneringen.split(/[,;\s]+/).filter(Boolean))
    if (!h) { toast.error('Ongeldige herinneringen. Schrijf het zoals 30, 14, 7, 3, 1, 0.'); return }
    setBezig(true)
    const nieuw = { ...inst, herinneringen: h }
    try { await api({ actie: 'instellingen', instellingen: nieuw, gezien: begin }); setBegin(nieuw); toast.success('Bewaard. De toekomstige taken zijn bijgewerkt.'); onBewaard() }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') } finally { setBezig(false) }
  }
  const veld = 'block text-[11px] font-semibold text-gray-500 mb-1'
  const jaNee = (label: string, waarde: boolean, zet: (v: boolean) => void) => (
    <label className="flex items-center justify-between gap-3 text-sm py-1"><span>{label}</span>
      <select value={waarde ? 'ja' : 'nee'} onChange={(e) => zet(e.target.value === 'ja')} className="input-base w-24"><option value="nee">Nee</option><option value="ja">Ja</option></select>
    </label>
  )
  const regime = (waarde: string, zet: (v: string) => void) => (
    <label className="block"><span className={veld}>Btw-regime</span>
      <select value={waarde} onChange={(e) => zet(e.target.value)} className="input-base"><option value="kwartaal">Per kwartaal</option><option value="maand">Maandelijks</option></select>
    </label>
  )
  const MaandDag = ({ waarde, zet, leeg }: { waarde: string | null; zet: (v: string | null) => void; leeg?: string }) => {
    const [m, d] = (waarde ?? '').split('-').map(Number)
    return (
      <div className="flex gap-2">
        <select aria-label="Dag" value={waarde ? d : ''} onChange={(e) => zet(e.target.value ? `${String(m || 12).padStart(2, '0')}-${e.target.value.padStart(2, '0')}` : null)} className="input-base w-24">
          {leeg && <option value="">{leeg}</option>}
          {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
        </select>
        <select aria-label="Maand" value={waarde ? m : ''} onChange={(e) => zet(e.target.value ? `${e.target.value.padStart(2, '0')}-${String(Math.min(d || 1, 28)).padStart(2, '0')}` : null)} className="input-base flex-1">
          {leeg && <option value="">{leeg}</option>}
          {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{maandNaam(i + 1)}</option>)}
        </select>
      </div>
    )
  }
  const gestopt = inst.series_uit
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card-base space-y-3">
          <h2 className="text-base font-semibold">Eenmanszaak</h2>
          {regime(inst.eenmanszaak.btw_regime, (v) => ez('btw_regime', v))}
          <label className="block"><span className={veld}>Sociaal verzekeringsfonds</span><input value={inst.eenmanszaak.sociaal_fonds} onChange={(e) => ez('sociaal_fonds', e.target.value)} className="input-base" /></label>
          <label className="block"><span className={veld}>Boekhouder</span><input value={inst.eenmanszaak.boekhouder} onChange={(e) => ez('boekhouder', e.target.value)} className="input-base" /></label>
          <label className="block"><span className={veld}>Bankrekening voor fiscale terugbetalingen</span><input value={inst.eenmanszaak.bankrekening} onChange={(e) => ez('bankrekening', e.target.value)} placeholder="BE.." className="input-base" /></label>
          <div className="divide-y divide-gray-100">
            {jaNee('Doet intracommunautaire handelingen', inst.eenmanszaak.ic, (v) => ez('ic', v))}
            {jaNee('Doet OSS-verkopen', inst.eenmanszaak.oss, (v) => ez('oss', v))}
            {jaNee('Is Intrastat-plichtig', inst.eenmanszaak.intrastat, (v) => ez('intrastat', v))}
          </div>
        </div>
        <div className="card-base space-y-3">
          <h2 className="text-base font-semibold">NextGen Agency BV</h2>
          {regime(inst.bv.btw_regime, (v) => bv('btw_regime', v))}
          <div><span className={veld}>Afsluitdatum boekjaar</span><MaandDag waarde={inst.bv.boekjaar_einde} zet={(v) => bv('boekjaar_einde', v ?? '12-31')} /></div>
          <label className="block"><span className={veld}>Eerste boekjaar begint op (leeg = de oprichting)</span>
            <input type="date" value={inst.bv.eerste_boekjaar_start ?? ''} onChange={(e) => bv('eerste_boekjaar_start', e.target.value || null)} className="input-base" />
          </label>
          <label className="block"><span className={veld}>Eerste boekjaar sluit af op (leeg = de eerste afsluitdatum na de oprichting)</span>
            <input type="date" value={inst.bv.eerste_boekjaar_einde ?? ''} onChange={(e) => bv('eerste_boekjaar_einde', e.target.value || null)} className="input-base" />
          </label>
          <div><span className={veld}>Datum jaarlijkse algemene vergadering (statuten)</span><MaandDag waarde={inst.bv.av_datum} zet={(v) => bv('av_datum', v)} leeg="Binnen zes maanden" /></div>
          <label className="block"><span className={veld}>Boekhouder</span><input value={inst.bv.boekhouder} onChange={(e) => bv('boekhouder', e.target.value)} className="input-base" /></label>
          <label className="block"><span className={veld}>Aangifteregime bedrijfsvoorheffing</span>
            <select value={inst.bv.bv_regime} onChange={(e) => bv('bv_regime', e.target.value)} className="input-base">
              <option value="geen">Geen lonen of bedrijfsleidersbezoldigingen</option><option value="maand">Maandelijks</option><option value="kwartaal">Per kwartaal</option>
            </select>
          </label>
          <label className="block"><span className={veld}>Bankrekening voor fiscale terugbetalingen</span><input value={inst.bv.bankrekening} onChange={(e) => bv('bankrekening', e.target.value)} placeholder="BE.." className="input-base" /></label>
          <label className="block"><span className={veld}>UBO-register: datum laatste bevestiging</span>
            <input type="date" value={inst.bv.ubo_laatste ?? ''} onChange={(e) => bv('ubo_laatste', e.target.value || null)} className="input-base" />
          </label>
          <div className="divide-y divide-gray-100">
            {jaNee('Heeft personeel', inst.bv.personeel, (v) => bv('personeel', v))}
            {jaNee('Doet intracommunautaire handelingen', inst.bv.ic, (v) => bv('ic', v))}
            {jaNee('Doet OSS-verkopen', inst.bv.oss, (v) => bv('oss', v))}
            {jaNee('Is Intrastat-plichtig', inst.bv.intrastat, (v) => bv('intrastat', v))}
          </div>
        </div>
      </div>
      <div className="card-base space-y-3">
        <label className="block"><span className={veld}>Standaard herinneringen (dagen vóór de deadline, 0 = op de dag zelf)</span>
          <input value={herinneringen} onChange={(e) => setHerinneringen(e.target.value)} className="input-base max-w-sm" />
        </label>
        {gestopt.length > 0 && (
          <div><span className={veld}>Gestopte herhalingen</span>
            <ul className="text-sm space-y-1">
              {gestopt.map((s) => (
                <li key={s} className="flex items-center gap-2">
                  <span>{serieNaam(s)}</span>
                  <button type="button" onClick={() => setInst((x) => ({ ...x, series_uit: x.series_uit.filter((y) => y !== s) }))} className="text-xs underline text-gray-600">Hervatten</button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex justify-end">
          <button type="button" disabled={bezig} onClick={() => void bewaar()} className="btn-primary text-sm">{bezig && <Loader2 className="h-4 w-4 animate-spin" />}Bewaren</button>
        </div>
      </div>
    </div>
  )
}
