/**
 * Het laadscherm van de admin: meteen zichtbaar na een klik, tot de pagina er is.
 * Gebruikt door app/admin/loading.tsx en de loading.tsx van de secties met
 * detailpagina's (zie daar waarom die er zijn).
 */
export function LaadSkelet() {
  return (
    <div className="animate-pulse space-y-6" aria-busy="true" aria-label="Bezig met laden">
      <div className="space-y-2">
        <div className="h-7 w-64 rounded-lg bg-gray-200" />
        <div className="h-4 w-96 max-w-full rounded bg-gray-100" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 rounded-xl border border-gray-100 bg-white" />
        ))}
      </div>

      <div className="rounded-xl border border-gray-100 bg-white p-4 space-y-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-gray-100" />
            <div className="flex-1 space-y-1.5">
              <div className="h-3.5 w-1/3 rounded bg-gray-200" />
              <div className="h-3 w-1/2 rounded bg-gray-100" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
