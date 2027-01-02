import { FileDown, ChevronDown, CheckCircle2 } from 'lucide-react'
import { datumLang, datumKort, type KlantRapport } from '@/lib/sparrapport/model'

/**
 * Klantapp — de verstuurde sparrapporten (werking versie 3, fase 6b): per
 * sessie de bevindingen en de volgende stappen (wat, wie, tegen wanneer) en
 * de pdf. Het nieuwste staat open, of het rapport uit de link in de mail.
 */
export function Sparrapporten({ rapporten, open }: { rapporten: KlantRapport[]; open: string | null }) {
  if (!rapporten.length) {
    return <div className="card-base text-sm text-gray-500">Nog geen sparrapporten. Na elke sparsessie vind je het rapport hier terug.</div>
  }
  const openId = rapporten.some((r) => r.id === open) ? open : rapporten[0].id
  return (
    <div className="space-y-3">
      {rapporten.map((r) => (
        <details key={r.id} id={`rapport-${r.id}`} open={r.id === openId} className="card-base group scroll-mt-20">
          <summary className="cursor-pointer list-none flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-gray-900">{r.titel}</div>
              <div className="text-xs text-gray-500">Sessie van {datumLang(r.sessieDag)}</div>
            </div>
            <ChevronDown className="h-4 w-4 text-gray-400 transition-transform group-open:rotate-180 shrink-0" />
          </summary>
          <div className="mt-4 space-y-4">
            {r.bevindingen.length > 0 && (
              <section>
                <h3 className="label-mono text-gray-500 mb-2">Bevindingen</h3>
                <ul className="space-y-1.5 text-sm text-gray-800 list-disc pl-5">
                  {r.bevindingen.map((b, i) => <li key={i} className="whitespace-pre-wrap">{b}</li>)}
                </ul>
              </section>
            )}
            {r.stappen.length > 0 && (
              <section>
                <h3 className="label-mono text-gray-500 mb-2">Volgende stappen</h3>
                <ul className="divide-y divide-gray-100 border-y border-gray-100">
                  {r.stappen.map((s, i) => (
                    <li key={i} className="py-2 flex flex-wrap items-start gap-x-3 gap-y-1 text-sm">
                      <CheckCircle2 className="h-4 w-4 text-gray-300 mt-0.5 shrink-0" aria-hidden />
                      <span className="flex-1 min-w-[12rem] text-gray-900">{s.wat}</span>
                      <span className="text-xs text-gray-600 whitespace-nowrap">{s.wie}{s.tegen ? ` · tegen ${datumKort(s.tegen)}` : ''}</span>
                    </li>
                  ))}
                </ul>
                {r.stappen.some((s) => s.bijTaken) && <p className="text-[11px] text-gray-500 mt-2">Je stappen staan ook bij je taken.</p>}
              </section>
            )}
            <a href={`/api/portal/sparrapporten?pdf=${r.id}`} target="_blank" rel="noreferrer" className="btn-secondary text-sm inline-flex"><FileDown className="h-4 w-4" />Pdf downloaden</a>
          </div>
        </details>
      ))}
    </div>
  )
}
