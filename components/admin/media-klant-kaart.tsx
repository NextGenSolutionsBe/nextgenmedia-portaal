'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { kwartalen, maandNaam } from '@/lib/contentplanning/kwartaal'
import type { MediaPakket } from '@/lib/werking/instellingen'
import { dagBrussel } from '@/lib/personeel/tijd'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'
import { LaadFout } from '@/components/ui/laad-fout'

type Klant = { media_pakket: string | null; media_opties: string[]; media_start: string | null; media_start_bron: string | null; stil_akkoord: boolean; stil_akkoord_sinds: string | null }
type Antwoord = {
  klant: Klant; socialActief: boolean; kanAanpassen: boolean
  instellingen: { pakketten: MediaPakket[]; community_management: { naam: string }; goedkeuring_dagen: number; rondes: number }
}

const EUR = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const vandaag = () => dagBrussel(new Date())
const jaarMaand = (m: string) => `${maandNaam(m)} ${m.slice(0, 4)}`

/**
 * Klantfiche (nieuwe werking fase 7): het pakket social media van de klant,
 * Community management, de start van de kwartaalcyclus (daaruit volgen de
 * shoots) en stil akkoord. Enkel bij een klant met social media of een pakket.
 */
export function MediaKlantKaart({ clientId }: { clientId: string }) {
  const [a, setA] = useState<Antwoord | null>(null)
  const [geen, setGeen] = useState(false)
  const [mislukt, setMislukt] = useState(false)
  const [form, setForm] = useState<{ pakket: string; community: boolean; start: string } | null>(null)
  const [bezig, setBezig] = useState(false)

  const laad = useCallback(() => {
    fetch(`/api/admin/social-content/klant?client_id=${clientId}`, { cache: 'no-store' })
      .then(async (r) => {
        if (r.status === 403) { setGeen(true); return }
        const j = await r.json(); if (!r.ok) throw new Error(j.error)
        setA(j); setMislukt(false)
        setForm({ pakket: j.klant.media_pakket ?? '', community: (j.klant.media_opties ?? []).includes('community_management'), start: j.klant.media_start ?? '' })
      })
      .catch(() => setMislukt(true))
  }, [clientId])
  useEffect(() => { laad() }, [laad])

  if (geen) return null
  if (mislukt) return <div className="card-base"><LaadFout klein opnieuw={laad} tekst="Social media van deze klant kon even niet geladen worden." /></div>
  if (!a || !form) return <div className="card-base py-6 flex justify-center"><Loader2 className="h-4 w-4 animate-spin text-gray-400" /></div>
  const k = a.klant
  if (!a.socialActief && !k.media_pakket && !k.media_start) return null

  const I = a.instellingen
  const pakket = I.pakketten.find((p) => p.key === k.media_pakket)
  const velden = { media_pakket: form.pakket || null, media_opties: form.community ? ['community_management'] : [], media_start: form.start || null }
  /** Enkel wat je hier zelf veranderde: vulde het contract intussen de start in, dan blijft die. */
  const anders = enkelGewijzigd(velden, { media_pakket: k.media_pakket, media_opties: k.media_opties.filter((o) => o === 'community_management'), media_start: k.media_start })
  const gewijzigd = Object.keys(anders).length > 0
  const shoots = k.media_start ? kwartalen(k.media_start, `${new Date().getUTCFullYear() + 1}-12-31`).filter((q) => `${q.shootMaand}-31` >= vandaag()).slice(0, 3) : []

  const post = async (body: Record<string, unknown>) => {
    setBezig(true)
    try {
      const r = await fetch('/api/admin/social-content/klant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: clientId, ...body }) })
      const j = await r.json(); if (!r.ok) throw new Error(j.error)
      return j
    } finally { setBezig(false) }
  }
  const bewaar = async () => {
    try {
      await post({ actie: 'gegevens', ...anders })
      toast.success('Bewaard.'); laad()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Bewaren mislukt') }
  }
  const stil = async (aan: boolean) => {
    if (aan && !(await zekerWeten(`Stil akkoord aanzetten? Wat de klant niet goedkeurt binnen ${I.goedkeuring_dagen} dagen, krijgt "Goedgekeurd (geen reactie)" en gaat in de planning. Spreek dit eerst met de klant af.`))) return
    try {
      const j = await post({ actie: 'stil_akkoord', aan })
      toast.success(aan ? (j.nieuweDeadlines ? `Stil akkoord staat aan. ${j.nieuweDeadlines} post(s) kregen een deadline vanaf vandaag.` : 'Stil akkoord staat aan.') : 'Stil akkoord staat uit.')
      laad()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Lukt niet') }
  }

  return (
    <details className="card-base group">
      <summary className="cursor-pointer select-none flex items-center gap-2">
        <span className="flex-1 min-w-0">
          <span className="block font-semibold text-sm">Social media</span>
          <span className="block text-xs text-gray-500 truncate">
            {pakket ? `${pakket.naam} · ${EUR(pakket.prijs)}/maand` : 'Geen pakket'}
            {k.media_opties.includes('community_management') ? ' · Community management' : ''}
          </span>
        </span>
        <ChevronDown className="h-4 w-4 text-gray-400 shrink-0 group-open:rotate-180 transition-transform" />
      </summary>
      <div className="mt-3 space-y-4 text-sm">
        <div className="grid sm:grid-cols-2 gap-3">
          <label className="block">
            <span className="block text-xs text-gray-500 mb-1">Pakket</span>
            <select className="input-base" value={form.pakket} disabled={!a.kanAanpassen} onChange={(e) => setForm({ ...form, pakket: e.target.value })}>
              <option value="">Geen pakket</option>
              {I.pakketten.map((p) => (
                <option key={p.key} value={p.key}>{p.naam}: {p.posts} posts{p.reels ? `, ${p.reels} reels` : ''}{p.stories ? `, ${p.stories} stories` : ''} · {EUR(p.prijs)}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-xs text-gray-500 mb-1">Start van het contract</span>
            <input type="date" className="input-base" value={form.start} disabled={!a.kanAanpassen} onChange={(e) => setForm({ ...form, start: e.target.value })} />
            {k.media_start && k.media_start_bron === 'contract' && form.start === k.media_start && <span className="block text-[11px] text-gray-500 mt-1">Uit het contract.</span>}
          </label>
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.community} disabled={!a.kanAanpassen} onChange={(e) => setForm({ ...form, community: e.target.checked })} />
          {/* Versie 3: de prijs van Community management hangt af van het pakket. */}
          <span>{I.community_management.naam}{(() => { const p = I.pakketten.find((x) => x.key === form.pakket); return p ? <span className="text-gray-500"> (+ {EUR(p.community)}/maand)</span> : null })()}</span>
        </label>
        {a.kanAanpassen && gewijzigd && (
          <div className="flex gap-2">
            <button type="button" className="btn-primary text-xs" disabled={bezig} onClick={bewaar}>Bewaren</button>
            <button type="button" className="btn-secondary text-xs" disabled={bezig} onClick={() => setForm({ pakket: k.media_pakket ?? '', community: k.media_opties.includes('community_management'), start: k.media_start ?? '' })}>Annuleren</button>
          </div>
        )}
        {shoots.length > 0 && (
          <p className="text-xs text-gray-600">Shoots: {shoots.map((q) => jaarMaand(q.shootMaand)).join(', ')}.</p>
        )}
        {!k.media_start && <p className="text-xs text-gray-500">Zonder startdatum staat de klant niet in de kwartaalcyclus van Planning Media.</p>}

        <div className="border-t border-gray-100 pt-3 flex items-start gap-3 flex-wrap">
          <div className="flex-1 min-w-[12rem]">
            <div className="font-medium">Stil akkoord {k.stil_akkoord ? 'staat aan' : 'staat uit'}</div>
            <p className="text-xs text-gray-500 mt-0.5">
              {k.stil_akkoord
                ? `Geen reactie binnen ${I.goedkeuring_dagen} dagen = goedgekeurd en ingepland zoals voorgesteld. Sinds ${new Date(k.stil_akkoord_sinds ?? Date.now()).toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Brussels' })}.`
                : 'Wat de klant niet goedkeurt, blijft wachten tot jullie het zelf goedkeuren.'}
            </p>
          </div>
          {a.kanAanpassen && (
            <button type="button" className="btn-secondary text-xs" disabled={bezig} onClick={() => stil(!k.stil_akkoord)}>{k.stil_akkoord ? 'Uitzetten' : 'Aanzetten'}</button>
          )}
        </div>
      </div>
    </details>
  )
}
