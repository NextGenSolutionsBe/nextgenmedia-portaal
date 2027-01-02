import { ArrowUpRight, FileSignature, Kanban, Receipt, TrendingDown, TrendingUp, Video } from 'lucide-react'
import { dashboardCijfers, type DashTegel } from '@/lib/ritme/dashboard-server'
import type { BedrijfFilter } from '@/lib/bedrijven/model'
import { PaginaLink } from '@/components/admin/mijn-modules'
import { DoelBalk, Streepjes } from '@/components/ui/streepjes'

const EUR = (n: number) => n.toLocaleString('nl-BE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 })
const ICOON: Record<string, typeof Receipt> = { gefactureerd: Receipt, contracten: FileSignature, pipeline: Kanban, meetings: Video }

/** Lukt het lezen niet, dan staat dat er: nooit een € 0 die niet klopt. */
const Mislukt = () => <div role="alert" className="card-base text-sm text-gray-600">De cijfers konden even niet geladen worden. Herlaad de pagina om het opnieuw te proberen.</div>

/** De maand tegenover het doel, zoals de omzetmeter in Facturen (altijd alle bedrijven samen). */
export async function MaandKaart({ filter }: { filter: BedrijfFilter }) {
  const c = await dashboardCijfers(filter).catch(() => null)
  if (!c) return <Mislukt />
  const { ym, gefactureerd, open, doel } = c.maand, rest = Math.max(0, doel - gefactureerd - open)
  const maand = new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('nl-BE', { month: 'long', timeZone: 'Europe/Brussels' })
  return (
    <PaginaLink href="/admin/invoices" prefetch={false} className="card-base block group">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-base font-normal text-gray-600">Omzet in {maand}</h2>
        <ArrowUpRight className="h-4 w-4 text-gray-400 group-hover:text-gray-900 transition-colors" aria-hidden />
      </div>
      <div className="flex items-baseline gap-x-3 gap-y-1 flex-wrap mt-1">
        <span className="groot-cijfer tabular-nums">{EUR(gefactureerd)}</span>
        <span className="text-sm text-gray-500 tabular-nums">gefactureerd van {EUR(doel)}</span>
      </div>
      <DoelBalk gefactureerd={gefactureerd} open={open} doel={doel} label={`${EUR(gefactureerd)} gefactureerd en ${EUR(open)} nog te factureren van ${EUR(doel)}`} />
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-gray-600 tabular-nums">
        <li className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-green-600" />Gefactureerd</li>
        <li className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-orange-500" />Nog te factureren <b className="font-medium text-gray-900">{EUR(open)}</b></li>
        {rest > 0 && <li className="inline-flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-sky-500" />Nog te vinden <b className="font-medium text-gray-900">{EUR(rest)}</b></li>}
      </ul>
    </PaginaLink>
  )
}

/** Vier tegels: de laatste vier weken tegenover de vier ervoor, met een half jaar aan streepjes. */
export async function CijferTegels({ filter }: { filter: BedrijfFilter }) {
  const c = await dashboardCijfers(filter).catch(() => null)
  if (!c) return null // de maandkaart zegt het al
  return <div className="grid gap-3 sm:gap-4 grid-cols-2 xl:grid-cols-4">{c.tegels.map((t) => <Tegel key={t.key} t={t} />)}</div>
}

function Tegel({ t }: { t: DashTegel }) {
  const Icoon = ICOON[t.key] ?? Receipt, tekst = (n: number) => (t.euro ? EUR(n) : n.toLocaleString('nl-BE'))
  const verschil = t.vorig > 0 ? Math.round(((t.nu - t.vorig) / t.vorig) * 100) : null, Pijl = (verschil ?? 0) < 0 ? TrendingDown : TrendingUp
  return (
    <PaginaLink href={t.href} prefetch={false} className="tegel group">
      <div className="tegel-kop flex-nowrap"><span className="tegel-titel truncate flex-1">{t.label}</span><Icoon className="h-4 w-4 shrink-0 text-gray-400 group-hover:text-gray-900 transition-colors" aria-hidden /></div>
      <div>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="tegel-cijfer">{tekst(t.nu)}</span>
          {verschil !== null && verschil !== 0 && (
            <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums ${verschil > 0 ? 'bg-green-100 text-green-700' : 'bg-red-50 text-red-700'}`}><Pijl className="h-3 w-3" aria-hidden />{Math.abs(verschil)}%</span>
          )}
        </div>
        <p className="mt-1.5 text-xs text-gray-500">Laatste 4 weken{t.vorig > 0 ? `, ervoor ${tekst(t.vorig)}` : ''}</p>
      </div>
      <Streepjes label={t.label} waarden={t.weken.map((w) => ({ ...w, tekst: tekst(Math.round(w.waarde)) }))} />
    </PaginaLink>
  )
}
