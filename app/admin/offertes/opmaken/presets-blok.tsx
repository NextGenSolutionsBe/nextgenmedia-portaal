'use client'

import { useEffect, useState } from 'react'
import { Check, Plus } from 'lucide-react'
import type { OfferteInhoud } from '@/lib/offerte-fiche'
import { brandingInOfferte, brandingUitInhoud, heeftPreset, presetInOfferte, presetUitOfferte, upgradeVoorstel, type VorigeBranding } from '@/lib/offerte-presets'
import { brandingInVolgorde, doorlooptijdTekst, eur, presetPrijsTekst, schemaTekst, type PresetFiche, type PresetInstellingen } from '@/lib/werking/presets'
import { useLaatsteVraag } from '@/lib/laatste-vraag'

/**
 * Presets in de offerte-editor van NextGenMedia (werking versie 3, fase 6a):
 * één klik zet de dienst met haar fiche en prijs op de offerte, nog een klik
 * haalt ze weg. Prijzen en fiches komen uit Instellingen → Werking.
 */

const knop = (aan: boolean) => `text-sm px-3 py-1.5 rounded-full border transition text-left ${aan ? 'bg-gray-900 text-white border-gray-900' : 'bg-white border-gray-200 text-gray-700 hover:border-gray-400'}`

export function PresetKnoppen({ fiche, presets, inhoud, zet }: { fiche: PresetFiche; presets: PresetInstellingen; inhoud: OfferteInhoud; zet: (f: (i: OfferteInhoud) => OfferteInhoud) => void }) {
  const lijst = presets.items.filter((p) => p.fiche === fiche)
  if (!lijst.length) return null
  const maanden = Number(String(inhoud.prijs.maanden ?? '')) || null
  return (
    <div className="rounded-lg border border-gray-200 p-3 space-y-2">
      <p className="text-xs font-medium text-gray-600">Presets: een klik zet fiche en prijs op de offerte</p>
      <div className="flex flex-wrap gap-1.5">
        {lijst.map((p) => {
          const aan = heeftPreset(inhoud, p.key)
          return (
            <button key={p.key} type="button" aria-pressed={aan} className={knop(aan)}
              onClick={() => zet((i) => (aan ? presetUitOfferte(i, p, presets.items) : presetInOfferte(i, p, { maanden })))}>
              {aan ? <Check className="h-3.5 w-3.5 inline -mt-0.5 mr-1" /> : <Plus className="h-3.5 w-3.5 inline -mt-0.5 mr-1" />}
              {p.naam} · {presetPrijsTekst(p)}{p.prijs !== null && !p.bevestigd ? ' (voorstel)' : ''}
            </button>
          )
        })}
      </div>
      {fiche === 'ads' && <p className="text-[11px] text-gray-500">Ads hebben geen opstartkost. Het advertentiebudget betaalt de klant rechtstreeks aan het platform; het staat nooit in ons honorarium.</p>}
      {lijst.some((p) => p.prijs === null && heeftPreset(inhoud, p.key)) && <p className="text-[11px] text-amber-800">Op maat: vul de prijs in bij de posten hieronder.</p>}
    </div>
  )
}

/** Brandingpakket kiezen (Autoriteit, Compleet, Basis), met de upgradegarantie als de klant onlangs een lager pakket nam. */
export function BrandingKeuze({ presets, inhoud, zet, klantId }: { presets: PresetInstellingen; inhoud: OfferteInhoud; zet: (f: (i: OfferteInhoud) => OfferteInhoud) => void; klantId: string | null }) {
  const B = presets.branding
  const [vorige, setVorige] = useState<VorigeBranding | null>(null)
  const vraag = useLaatsteVraag()
  useEffect(() => {
    const geldt = vraag()
    setVorige(null)
    if (!klantId) return
    fetch(`/api/admin/offertes/branding?client=${klantId}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => { if (geldt()) setVorige(j?.vorige ?? null) }).catch(() => null)
  }, [klantId, vraag])
  const gekozen = brandingUitInhoud(inhoud)
  const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' })
  const pakket = gekozen ? B.pakketten.find((p) => p.key === gekozen.key) ?? null : null
  const upgrade = pakket ? upgradeVoorstel(vorige, pakket, B, vandaag) : null
  const kies = (key: (typeof B.pakketten)[number]['key'], metUpgrade: boolean) => {
    const p = B.pakketten.find((x) => x.key === key)
    if (!p) return
    const u = metUpgrade ? upgradeVoorstel(vorige, p, B, vandaag) : null
    zet((i) => brandingInOfferte(i, key, B, u?.kan && vorige ? { vorige, verschil: u.verschil } : null))
  }
  return (
    <div className="rounded-lg border border-gray-200 p-3 space-y-2">
      <p className="text-xs font-medium text-gray-600">Brandingpakket kiezen vult de fiche, de prijs en het betaalschema in</p>
      <div className="grid gap-1.5 sm:grid-cols-3">
        {brandingInVolgorde(B.pakketten).map((p) => {
          const aan = gekozen?.key === p.key
          return (
            <button key={p.key} type="button" aria-pressed={aan} className={`${knop(aan)} !rounded-xl`} onClick={() => kies(p.key, !!gekozen?.upgradeVan)}>
              <span className="font-semibold">{p.naam} · {eur(p.prijs)}</span>
              <span className={`block text-[11px] ${aan ? 'text-white/80' : 'text-gray-500'}`}>{doorlooptijdTekst(p)} · {p.revisies_logo} revisierondes logo · {schemaTekst(p.schema)}</span>
            </button>
          )
        })}
      </div>
      {!B.bevestigd && <p className="text-[11px] text-gray-500">Prijzen en schema&apos;s zijn nog een voorstel.</p>}
      {pakket && vorige && upgrade && (
        <label className={`flex items-start gap-2 text-sm ${upgrade.kan ? '' : 'text-gray-400'}`}>
          <input type="checkbox" className="mt-1" disabled={!upgrade.kan} checked={!!gekozen?.upgradeVan} onChange={(e) => kies(pakket.key, e.target.checked)} />
          <span>
            Upgradegarantie: enkel het verschil aanrekenen{upgrade.kan ? ` (${eur(upgrade.verschil)})` : ''}.
            <span className="block text-[11px] text-gray-500">{upgrade.kan ? `De klant nam ${vorige.naam}${vorige.nummer ? ` (${vorige.nummer})` : ''} op ${new Date(vorige.aanvaardOp).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', timeZone: 'Europe/Brussels' })}.` : upgrade.reden}</span>
          </span>
        </label>
      )}
    </div>
  )
}
