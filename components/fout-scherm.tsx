'use client'

import { RotateCw } from 'lucide-react'

/**
 * Ging er op de server iets mis bij het openen van een pagina (bv. de databank antwoordt even niet), dan staat dit
 * er in plaats van een witte Engelse pagina. Gebruikt door de error.tsx van elk deel van de app.
 */
export function FoutScherm() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center p-6">
      <div className="card-base max-w-sm w-full text-center space-y-3">
        <h1 className="text-lg font-semibold text-gray-900">Deze pagina kon niet laden</h1>
        <p className="text-sm text-gray-600">Meestal is dat tijdelijk. Probeer het nog eens.</p>
        <button type="button" onClick={() => window.location.reload()} className="btn-primary mx-auto"><RotateCw className="h-4 w-4" />Opnieuw proberen</button>
      </div>
    </div>
  )
}
