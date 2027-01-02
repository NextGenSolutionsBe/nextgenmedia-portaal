'use client'

import { Toaster } from 'sonner'

/** Meldingen in de hele app: hoogstens drie tegelijk, zes seconden (genoeg om Ongedaan maken aan te klikken) en met een kruisje. */
export function Meldingen({ plek = 'top-right' }: { plek?: 'top-right' | 'top-center' }) {
  return <Toaster richColors closeButton visibleToasts={3} duration={6000} position={plek} toastOptions={{ className: 'melding' }} />
}
