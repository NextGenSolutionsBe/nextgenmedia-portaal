'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { FileUp, Loader2, X } from 'lucide-react'
import { readJson, pdfTeGroot, MAX_PDF_MB } from '@/lib/upload'
import { laadContractPdfOp } from '@/lib/contracten/pdf-opladen'
import type { VeldenKeuze } from '@/lib/contracten/pdf-vervangen'

/**
 * PDF vervangen in hetzelfde contract (30 nov 2026): een nieuwe versie kiezen, de
 * velden behouden (opnieuw op de lijnen gezet) of opnieuw laten zoeken. Tekenlink,
 * klant, facturen en projectkaart blijven; de oude pdf blijft bewaard.
 */
export function PdfVervangen({ contractId, verstuurd }: { contractId: string; verstuurd: boolean }) {
  const [open, setOpen] = useState(false)
  const [bestand, setBestand] = useState<File | null>(null)
  const [velden, setVelden] = useState<VeldenKeuze>('behouden')
  const [bezig, setBezig] = useState(false)
  const teGroot = !!bestand && pdfTeGroot(bestand)

  const vervang = async () => {
    if (!bestand || bezig || teGroot) return
    setBezig(true)
    try {
      const pad = await laadContractPdfOp(bestand)
      const j = (await readJson(await fetch(`/api/admin/contracts/${contractId}/pdf-vervangen`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pdf_pad: pad, velden }),
      }))) as { regel?: string; terugval?: boolean }
      toast.success(j.terugval ? 'PDF vervangen. De velden pasten niet meer en worden opnieuw gezocht.' : 'PDF vervangen.')
      // Volledig herladen: het voorbeeld, de velden en de tijdlijn tonen meteen de nieuwe versie.
      window.location.reload()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'PDF vervangen mislukt')
      setBezig(false)
    }
  }

  return (
    <>
      <button type="button" onClick={() => { setBestand(null); setVelden('behouden'); setOpen(true) }} className="btn-secondary flex items-center gap-2 text-sm" title="Een nieuwe versie van de pdf in dit contract">
        <FileUp className="h-4 w-4" />
        <span className="hidden sm:inline">PDF vervangen</span>
        <span className="sm:hidden">PDF</span>
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30" role="dialog" aria-modal="true" aria-labelledby="pdf-vervangen-titel">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[90dvh] overflow-y-auto">
            <div className="flex items-center justify-between gap-2 p-5 border-b border-gray-100">
              <h3 id="pdf-vervangen-titel" className="font-semibold text-gray-900 flex items-center gap-2"><FileUp className="h-5 w-5" />PDF vervangen</h3>
              <button type="button" onClick={() => !bezig && setOpen(false)} className="text-gray-400 hover:text-black" aria-label="Sluiten"><X className="h-4 w-4" /></button>
            </div>
            <div className="p-5 space-y-4">
              <label className="block">
                <span className="text-xs text-gray-500">Nieuwe PDF (max {MAX_PDF_MB} MB)</span>
                <input type="file" accept="application/pdf,.pdf" disabled={bezig}
                  onChange={(e) => setBestand(e.target.files?.[0] ?? null)}
                  className="mt-1 block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-gray-900 file:px-3 file:py-1.5 file:text-white file:text-sm" />
                {teGroot && <span className="mt-1 block text-xs text-red-600">Te groot, max {MAX_PDF_MB} MB.</span>}
              </label>

              <fieldset className="space-y-1.5">
                <legend className="text-xs text-gray-500 mb-1">Invulvelden en handtekeningen</legend>
                <label className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm cursor-pointer ${velden === 'behouden' ? 'border-gray-900 bg-gray-50' : 'border-gray-200'}`}>
                  <input type="radio" name="pdf-velden" checked={velden === 'behouden'} onChange={() => setVelden('behouden')} className="accent-gray-900 mt-0.5" />
                  <span><b className="font-medium">Behouden</b><span className="block text-xs text-gray-500">Dezelfde velden, opnieuw op de lijnen van de nieuwe versie gezet. Voor een kleine aanpassing.</span></span>
                </label>
                <label className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-sm cursor-pointer ${velden === 'opnieuw' ? 'border-gray-900 bg-gray-50' : 'border-gray-200'}`}>
                  <input type="radio" name="pdf-velden" checked={velden === 'opnieuw'} onChange={() => setVelden('opnieuw')} className="accent-gray-900 mt-0.5" />
                  <span><b className="font-medium">Opnieuw zoeken</b><span className="block text-xs text-gray-500">Als de opbouw van het document veranderde.</span></span>
                </label>
              </fieldset>

              <p className="text-xs text-gray-500">
                De oude versie blijft bewaard. {verstuurd ? 'De klant ziet via dezelfde tekenlink meteen de nieuwe versie; er vertrekt geen mail.' : 'De tekenlink blijft dezelfde.'}
              </p>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button type="button" onClick={() => setOpen(false)} disabled={bezig} className="btn-secondary text-sm">Annuleren</button>
                <button type="button" onClick={vervang} disabled={!bestand || bezig || teGroot} className="btn-primary text-sm">
                  {bezig ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}Vervangen
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
