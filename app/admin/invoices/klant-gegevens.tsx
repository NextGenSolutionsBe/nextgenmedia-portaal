'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Check, Loader2, X, BadgeCheck } from 'lucide-react'
import { BtwOpzoeken } from '@/components/admin/btw-opzoeken'
import { NaarBody } from '@/components/admin/naar-body'
import { INP } from '@/app/admin/instellingen/ui'
import type { KlantInfo } from '@/lib/facturatie/item-model'
import type { BtwGegevens } from '@/lib/btw-register'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'

/**
 * Facturatiegegevens van een klant: één formulier voor Facturen (de editor, het
 * venster "Klantgegevens aanvullen"). Het btw-nummer haalt de officiële naam en
 * het adres uit het btw-register: lege velden vult het meteen, wat al anders
 * ingevuld stond neem je over met één klik. Altijd de centrale klantenlijst.
 */

export type KlantVelden = { naam: string; btw: string; contact: string; email: string; facturatie_email: string; telefoon: string; straat: string; postcode: string; gemeente: string; land: string }
const lbl = 'block text-xs font-medium text-gray-700 mb-1'

export const veldenVan = (k: KlantInfo): KlantVelden => ({
  naam: k.naam, btw: k.btw ?? '', contact: k.contact ?? '', email: k.email ?? '', facturatie_email: k.facturatie_email ?? '', telefoon: k.telefoon ?? '',
  straat: k.straat ?? '', postcode: k.postcode ?? '', gemeente: k.gemeente ?? '', land: k.land ?? '',
})

type Officieel = Pick<KlantVelden, 'naam' | 'straat' | 'postcode' | 'gemeente' | 'land'>
const OFFICIEEL: [keyof Officieel, string][] = [['naam', 'Naam'], ['straat', 'Straat en nummer'], ['postcode', 'Postcode'], ['gemeente', 'Gemeente'], ['land', 'Land']]
const zelfde = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, ' ') === b.trim().toLowerCase().replace(/\s+/g, ' ')

export function KlantFormulier({ v, set, metNaam, naamVerplicht, opstart }: { v: KlantVelden; set: (k: keyof KlantVelden, w: string) => void; metNaam: boolean; naamVerplicht?: boolean; opstart?: boolean }) {
  const [gevonden, setGevonden] = useState<BtwGegevens | null>(null)
  const veld = (k: keyof KlantVelden, label: string, extra?: { verplicht?: boolean; type?: string; ph?: string; breed?: boolean }) => (
    <div className={extra?.breed ? 'sm:col-span-2' : ''}>
      <label className={lbl}>{label}{extra?.verplicht ? ' *' : <span className="text-gray-400 font-normal"> — optioneel</span>}</label>
      <input className={INP} type={extra?.type ?? 'text'} value={v[k]} placeholder={extra?.ph} onChange={(e) => set(k, e.target.value)} />
    </div>
  )
  // Wat het register anders zegt dan wat er nu staat (lege velden zijn al ingevuld).
  const verschil = gevonden ? OFFICIEEL.filter(([k]) => (metNaam || k !== 'naam') && !!gevonden[k] && !!v[k].trim() && !zelfde(v[k], String(gevonden[k]))) : []
  const neemOver = () => {
    if (!gevonden) return
    for (const [k] of OFFICIEEL) if ((metNaam || k !== 'naam') && gevonden[k]) set(k, String(gevonden[k]))
    toast.success('Officiële naam en adres overgenomen. Vergeet niet op te slaan.')
  }
  return (
    <div className="grid sm:grid-cols-2 gap-3">
      <div className="sm:col-span-2">
        {veld('btw', 'Btw-nummer', { verplicht: naamVerplicht, ph: 'BE0123456789' })}
        <BtwOpzoeken btw={v.btw} opstart={opstart} onNetjes={(x) => set('btw', x)} onGevonden={(g) => {
          setGevonden(g)
          if (metNaam && !v.naam.trim() && g.naam) set('naam', g.naam)
          if (!v.straat.trim() && g.straat) set('straat', g.straat)
          if (!v.postcode.trim() && g.postcode) set('postcode', g.postcode)
          if (!v.gemeente.trim() && g.gemeente) set('gemeente', g.gemeente)
          if (!v.land.trim() && g.land) set('land', g.land)
        }} />
        {verschil.length > 0 && (
          <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-950 space-y-1.5">
            <div className="font-medium inline-flex items-center gap-1.5"><BadgeCheck className="h-3.5 w-3.5" />Het btw-register zegt iets anders</div>
            <ul className="space-y-0.5">{verschil.map(([k, label]) => <li key={k}>{label}: <s className="text-amber-800">{v[k]}</s> → <b>{gevonden![k]}</b></li>)}</ul>
            <button type="button" onClick={neemOver} className="btn-primary text-xs">Officiële gegevens overnemen</button>
          </div>
        )}
      </div>
      {metNaam && veld('naam', 'Officiële naam', { verplicht: true, breed: true })}
      {veld('straat', 'Straat en nummer', { verplicht: true, breed: true })}
      {veld('postcode', 'Postcode', { verplicht: true })}
      {veld('gemeente', 'Gemeente', { verplicht: true })}
      {veld('land', 'Land', { ph: 'België' })}
      {veld('contact', 'Contactpersoon')}
      {veld('facturatie_email', 'E-mailadres voor facturen', { type: 'email', ph: 'als het anders is' })}
      {veld('email', 'E-mailadres', { type: 'email' })}
      {veld('telefoon', 'Telefoonnummer')}
    </div>
  )
}

/** Facturatiegegevens van een bestaande klant aanvullen of rechtzetten, rechtstreeks in de klantenlijst. */
export function KlantAanpassen({ klant, onKlaar, onAnnuleer }: { klant: KlantInfo; onKlaar: (k: KlantInfo) => void; onAnnuleer: () => void }) {
  const [v, setV] = useState<KlantVelden>(() => veldenVan(klant))
  const [bezig, setBezig] = useState(false)
  const opslaan = async () => {
    if (!v.naam.trim()) { toast.error('De naam mag niet leeg zijn.'); return }
    setBezig(true)
    try {
      // Enkel wat je hier zelf aanpaste of overnam: het is de klant zelf, ook een collega vult hem aan.
      const r = await fetch('/api/admin/invoices/klant', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: klant.id, ...enkelGewijzigd(v, veldenVan(klant)) }) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      toast.success('Klantgegevens bijgewerkt in de klantenlijst.'); onKlaar(j.klant)
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Opslaan mislukt') } finally { setBezig(false) }
  }
  return (
    <div className="rounded-xl border border-gray-200 p-4 space-y-3">
      <div className="text-sm text-gray-500">Dit past de klant zelf aan (klantfiche), niet enkel deze factuur. Vul het btw-nummer in: naam en adres komen uit het btw-register.</div>
      <KlantFormulier v={v} set={(k, w) => setV((p) => ({ ...p, [k]: w }))} metNaam opstart />
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onAnnuleer} className="btn-secondary text-sm">Annuleren</button>
        <button type="button" onClick={opslaan} disabled={bezig} className="btn-primary text-sm">{bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}Gegevens opslaan</button>
      </div>
    </div>
  )
}

/** Venster vanuit Facturen: de klant van dit item aanvullen zonder Facturen te verlaten. */
export function KlantAanvullenVenster({ klantId, onSluit, onKlaar }: { klantId: string; onSluit: () => void; onKlaar: (k: KlantInfo) => void }) {
  const [klant, setKlant] = useState<KlantInfo | null>(null)
  const [fout, setFout] = useState<string | null>(null)
  useEffect(() => {
    let weg = false
    fetch(`/api/admin/invoices/klant?id=${klantId}`, { cache: 'no-store' }).then((r) => r.json().then((j) => ({ r, j })))
      .then(({ r, j }) => { if (weg) return; if (!r.ok) setFout(j.error || 'Klant laden mislukt'); else setKlant(j.klant) })
      .catch(() => { if (!weg) setFout('Klant laden mislukt') })
    return () => { weg = true }
  }, [klantId])
  return (
    <NaarBody>
      <div className="fixed inset-0 z-[70] flex items-stretch sm:items-center justify-center sm:p-6 bg-black/40" role="dialog" aria-modal="true">
        <div className="bg-white sm:rounded-2xl shadow-xl w-full max-w-2xl h-dvh sm:h-auto sm:max-h-[92dvh] flex flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-gray-200">
            <h3 className="font-semibold text-gray-900 truncate">Klantgegevens{klant ? `: ${klant.naam}` : ''}</h3>
            <button type="button" onClick={onSluit} className="h-8 w-8 flex items-center justify-center rounded-lg hover:bg-gray-100" aria-label="Sluiten"><X className="h-4 w-4" /></button>
          </div>
          <div className="flex-1 overflow-y-auto p-4 sm:p-5">
            {fout && <div className="text-sm text-red-700">{fout}</div>}
            {!klant && !fout && <div className="py-10 text-center text-gray-400"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></div>}
            {klant && <KlantAanpassen klant={klant} onAnnuleer={onSluit} onKlaar={onKlaar} />}
          </div>
        </div>
      </div>
    </NaarBody>
  )
}
