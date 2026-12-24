'use client'

export const e0 = (x: number) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Math.round(x))
export const e2 = (x: number) => new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(x)
export const pct = (x: number, dec = 0) => `${(x * 100).toLocaleString('nl-BE', { minimumFractionDigits: dec, maximumFractionDigits: dec })}%`
export const MAANDEN = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec']
export const MAANDEN_LANG = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december']
export const maandLabel = (m: string) => `${MAANDEN_LANG[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`

/** Kleuren voor svg en recharts: de CSS-variabelen van de app, dus dag en nacht vanzelf. */
export const KLEUR = {
  ink: 'rgb(var(--c-gray-900))',
  grijs: 'rgb(var(--c-gray-300))',
  zacht: 'rgb(var(--c-gray-200))',
  lijn: 'rgb(var(--c-gray-200))',
  tekst: 'rgb(var(--c-gray-500))',
  rood: 'rgb(var(--c-red-500))',
  groen: 'rgb(var(--c-green-600))',
}

export const maandKort = (m: string) => `${MAANDEN[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`
export const datumLang = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
export const datumKort = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('nl-BE', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/**
 * Een blokje met een cijfer. Met onClick is het een knop: klikken toont de opbouw
 * van dat bedrag (actief = de opbouw staat open).
 */
export function Tegel({ titel, cijfer, sub, periode, toon, onClick, actief }: { titel: string; cijfer: string; sub?: React.ReactNode; periode?: string; toon?: 'goed' | 'slecht'; onClick?: () => void; actief?: boolean }) {
  const inhoud = (
    <>
      <div className="tegel-kop"><span className="tegel-titel">{titel}</span>{periode && <span className="tegel-periode">{periode}</span>}</div>
      <div className={`tegel-cijfer whitespace-nowrap !text-lg sm:!text-2xl ${toon === 'goed' ? 'text-green-700' : toon === 'slecht' ? 'text-red-600' : ''}`}>{cijfer}</div>
      {sub && <div className="text-xs text-gray-500 -mt-1">{sub}</div>}
      {onClick && <div className={`text-[11px] font-medium mt-0.5 ${actief ? 'text-gray-900' : 'text-gray-400'}`}>{actief ? 'Opbouw verbergen' : 'Hoe kom je hieraan?'}</div>}
    </>
  )
  if (!onClick) return <div className="tegel">{inhoud}</div>
  return (
    <button type="button" onClick={onClick} aria-expanded={actief}
      className={`tegel text-left w-full transition hover:ring-2 hover:ring-gray-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-900 ${actief ? 'ring-2 ring-gray-900' : ''}`}>
      {inhoud}
    </button>
  )
}

export function Kaart({ titel, sub, rechts, children }: { titel: string; sub?: React.ReactNode; rechts?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="card-base">
      <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
        <div className="min-w-0">
          <h2 className="font-semibold text-gray-900">{titel}</h2>
          {sub && <div className="text-xs text-gray-500 mt-0.5">{sub}</div>}
        </div>
        {rechts}
      </div>
      {children}
    </section>
  )
}

/** Eén rij label + bedrag, voor de opbouw van een berekening. */
export function Rij({ label, bedrag, sterk, min, sub }: { label: React.ReactNode; bedrag: string; sterk?: boolean; min?: boolean; sub?: React.ReactNode }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 py-1.5 ${sterk ? 'border-t border-gray-200 mt-1 pt-2 font-semibold text-gray-900' : 'text-gray-700'}`}>
      <span className="min-w-0 text-sm">{label}{sub && <span className="block text-[11px] text-gray-500 font-normal">{sub}</span>}</span>
      <span className={`text-sm tabular-nums whitespace-nowrap ${min ? 'text-gray-500' : ''}`}>{min ? '− ' : ''}{bedrag}</span>
    </div>
  )
}
