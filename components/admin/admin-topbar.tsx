import { GlobalSearch } from './global-search'
import { TimerPil } from './timer-pil'

// Bovenaan elke adminpagina. Het belletje en de knop "+ Nieuw" zijn weg
// (9 dec 2026, op vraag: niemand gebruikte ze). Zoeken kan nog met Cmd/Ctrl+K;
// rechtsboven zweeft enkel nog de lopende timer van een project, als die loopt.
// Op de computer neemt de strook geen plaats in; op de gsm laat ze ruimte
// voor de menuknop linksboven.
export function AdminTopBar({ timer = false }: { snelknoppen?: boolean; timer?: boolean } = {}) {
  return (
    <div className="topstrook sticky top-0 z-30 -mx-4 md:-mx-6 lg:-mx-8 mb-3 md:mb-0 h-14 md:h-0 pointer-events-none">
      <GlobalSearch verborgen />
      <div data-zwevende-knoppen className="pointer-events-auto absolute right-4 md:right-6 lg:right-8 top-3 flex items-center gap-2 rounded-full glas shadow-md p-1 empty:hidden">
        {/* De lopende timer van een project (4 dec 2026), enkel voor wie Projecten ziet. */}
        {timer && <TimerPil />}
      </div>
    </div>
  )
}
