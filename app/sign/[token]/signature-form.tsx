'use client'

import { useRef, useState, useEffect } from 'react'
import { Loader2, PenLine, RotateCcw, CheckCircle2, Download } from 'lucide-react'
import Link from 'next/link'
import { VOORWAARDEN_URL, PRIVACY_PAD, AKKOORD_PRIVACY_TEKST, akkoordVoorwaardenTekst, type EigenVoorwaarden } from '@/lib/voorwaarden'

type SignField = { label: string; type: string; required?: boolean; placeholder?: string }

const HTML_TYPE: Record<string, string> = { email: 'email', phone: 'tel', date: 'date', number: 'number' }

export function SignatureForm({
  contractId,
  token,
  signerName,
  signerEmail,
  documentVersie = null,
  fields = [],
  voorwaarden: eigen = null,
  betaling = null,
}: {
  /** Eigen voorwaarden van het bedrijf (bv. NextGenSolutions), anders die van NextGenMedia met de link. */
  voorwaarden?: EigenVoorwaarden | null
  /** Verwijlintrest en betalingsvoorwaarden, enkel om te lezen. */
  betaling?: { tekst: string; versie: string } | null
  contractId: string
  token: string
  signerName: string
  signerEmail: string
  /** Merkteken van de getoonde pdf: werd ze intussen vervangen, dan vraagt de server om opnieuw te lezen. */
  documentVersie?: string | null
  fields?: SignField[]
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [isDrawing, setIsDrawing] = useState(false)
  const [hasSig, setHasSig] = useState(false)
  // Enkel te vragen als wij de naam of het e-mailadres niet kennen.
  const [naam, setNaam] = useState(signerName)
  const [email, setEmail] = useState(signerEmail)
  const wieOntbreekt = !naam.trim() || !email.trim()
  const [agreed, setAgreed] = useState(false)
  // Algemene voorwaarden (ook voor toekomstige opdrachten) en privacyverklaring: altijd verplicht.
  const [voorwaarden, setVoorwaarden] = useState(false)
  const [privacy, setPrivacy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [signedPdfUrl, setSignedPdfUrl] = useState<string | null>(null)
  // In te vullen velden (alles behalve de handtekening, die via het canvas gaat).
  const fillFields = fields.filter((f) => f.type !== 'signature')
  const [values, setValues] = useState<Record<string, string | boolean>>({})
  const missingRequired = fillFields.some((f) => f.required && (f.type === 'checkbox' ? values[f.label] !== true : !String(values[f.label] ?? '').trim()))

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.strokeStyle = '#111'
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
  }, [])

  const getPos = (e: React.MouseEvent | React.TouchEvent) => {
    const canvas = canvasRef.current!
    const rect = canvas.getBoundingClientRect()
    const scaleX = canvas.width / rect.width
    const scaleY = canvas.height / rect.height
    if ('touches' in e) {
      const touch = e.touches[0]
      return { x: (touch.clientX - rect.left) * scaleX, y: (touch.clientY - rect.top) * scaleY }
    }
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY }
  }

  const startDraw = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault()
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return
    const pos = getPos(e)
    ctx.beginPath()
    ctx.moveTo(pos.x, pos.y)
    setIsDrawing(true)
  }

  const draw = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault()
    if (!isDrawing) return
    const ctx = canvasRef.current?.getContext('2d')
    if (!ctx) return
    const pos = getPos(e)
    ctx.lineTo(pos.x, pos.y)
    ctx.stroke()
    setHasSig(true)
  }

  const endDraw = () => setIsDrawing(false)

  const clearSig = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
    setHasSig(false)
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!hasSig) return
    if (!agreed || !voorwaarden || !privacy) return
    if (wieOntbreekt) { alert('Vul uw naam en e-mailadres in.'); return }
    if (missingRequired) { alert('Vul alle verplichte velden in.'); return }

    setLoading(true)
    try {
      const res = await fetch('/api/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          contract_id: contractId,
          signer_name: naam,
          signer_email: email,
          signature_data_url: canvasRef.current!.toDataURL('image/png'),
          field_values: values,
          akkoord_voorwaarden: voorwaarden,
          akkoord_privacy: privacy,
          voorwaarden_versie: eigen?.versie ?? null,
          document_versie: documentVersie,
        }),
      }).catch(() => null)
      // Geen leesbaar antwoord: de handtekening kan er al staan (de server is daarna nog even bezig).
      const json = await res?.json().catch(() => null)
      if (!res || !json) throw new Error('We weten niet zeker of uw handtekening aankwam. Herlaad de pagina: staat er dat het contract ondertekend is, dan is alles in orde.')
      if (!res.ok) throw new Error(json.error || 'Er is iets misgegaan. Probeer het opnieuw.')
      setSignedPdfUrl(json.signed_pdf_url ?? null)
      setDone(true)
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Er is iets misgegaan')
    } finally {
      setLoading(false)
    }
  }

  // ── Success state ────────────────────────────────────────────────────────
  if (done) {
    return (
      <div key="klaar" className="card-base text-center py-12 space-y-4">
        <div className="h-16 w-16 bg-green-100 rounded-full flex items-center justify-center mx-auto">
          <CheckCircle2 className="h-8 w-8 text-green-600" />
        </div>
        <div>
          <h2 className="text-xl font-bold mb-2">Contract ondertekend</h2>
          <p className="text-sm text-gray-500">
            Bedankt{naam ? `, ${naam}` : ''}. Uw handtekening is rechtstreeks op het contract geplaatst.
          </p>
        </div>
        {signedPdfUrl ? (
          <a
            href={signedPdfUrl}
            target="_blank"
            rel="noreferrer"
            className="btn-primary inline-flex mx-auto"
          >
            <Download className="h-4 w-4" />
            Getekend contract downloaden
          </a>
        ) : (
          <p className="text-sm text-gray-500">Het getekende contract is beschikbaar in uw portaal.</p>
        )}
        <Link href="/portal/contracts" className="btn-secondary inline-flex mx-auto">
          Terug naar portaal
        </Link>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* Who is signing */}
      {(signerName || signerEmail) && (
        <div className="bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 flex items-center gap-3">
          <div className="h-9 w-9 rounded-full bg-gray-100 flex items-center justify-center shrink-0">
            <span className="text-sm font-bold text-black">
              {signerName ? signerName.charAt(0).toUpperCase() : '?'}
            </span>
          </div>
          <div className="min-w-0">
            {signerName && <div className="text-sm font-semibold text-gray-900 truncate">{signerName}</div>}
            {signerEmail && <div className="text-xs text-gray-500 truncate">{signerEmail}</div>}
          </div>
        </div>
      )}

      {(!signerName || !signerEmail) && (
        <div className="card-base space-y-3">
          <h2 className="font-semibold text-gray-900">Wie tekent?</h2>
          <div className="grid sm:grid-cols-2 gap-3">
            {!signerName && (
              <div>
                <label htmlFor="teken-naam" className="block text-xs font-medium text-gray-600 mb-1">Uw naam *</label>
                <input
                  id="teken-naam"
                  type="text"
                  autoComplete="name"
                  maxLength={120}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900/15"
                  value={naam}
                  onChange={(e) => setNaam(e.target.value)}
                />
              </div>
            )}
            {!signerEmail && (
              <div>
                <label htmlFor="teken-email" className="block text-xs font-medium text-gray-600 mb-1">Uw e-mailadres *</label>
                <input
                  id="teken-email"
                  type="email"
                  autoComplete="email"
                  maxLength={254}
                  className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900/15"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* In te vullen velden */}
      {fillFields.length > 0 && (
        <div className="card-base space-y-3">
          <h2 className="font-semibold text-gray-900">Gegevens invullen</h2>
          <div className="grid sm:grid-cols-2 gap-3">
            {fillFields.map((f) => (
              <div key={f.label} className={f.type === 'checkbox' ? 'sm:col-span-2' : ''}>
                {f.type === 'checkbox' ? (
                  <label className="flex items-center gap-2 text-sm text-gray-700">
                    <input type="checkbox" checked={values[f.label] === true} onChange={(e) => setValues((v) => ({ ...v, [f.label]: e.target.checked }))} />
                    {f.label}{f.required ? ' *' : ''}
                  </label>
                ) : (
                  <>
                    <label className="block text-xs font-medium text-gray-600 mb-1">{f.label}{f.required ? ' *' : ''}</label>
                    <input
                      type={HTML_TYPE[f.type] ?? 'text'}
                      className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-900/15"
                      value={String(values[f.label] ?? '')}
                      placeholder={f.placeholder}
                      onChange={(e) => setValues((v) => ({ ...v, [f.label]: e.target.value }))}
                    />
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Signature canvas */}
      <div className="card-base space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <PenLine className="h-4 w-4 text-gray-400" />
            <h2 className="font-semibold text-gray-900">Uw handtekening</h2>
          </div>
          {hasSig && (
            <button
              type="button"
              onClick={clearSig}
              className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-gray-700 transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Opnieuw
            </button>
          )}
        </div>
        <div
          className={`border-2 rounded-xl overflow-hidden bg-white touch-none transition-colors ${
            hasSig ? 'border-gray-900' : 'border-dashed border-gray-300'
          }`}
        >
          <canvas
            ref={canvasRef}
            width={800}
            height={220}
            className="w-full cursor-crosshair"
            style={{ touchAction: 'none' }}
            onMouseDown={startDraw}
            onMouseMove={draw}
            onMouseUp={endDraw}
            onMouseLeave={endDraw}
            onTouchStart={startDraw}
            onTouchMove={draw}
            onTouchEnd={endDraw}
          />
        </div>
        {!hasSig && (
          <p className="text-xs text-gray-400 text-center">
            Teken hier uw handtekening — met muis of vinger
          </p>
        )}
      </div>

      {/* Agreement */}
      <div className="card-base space-y-3.5">
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={agreed}
            onChange={(e) => setAgreed(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-gray-900 shrink-0"
          />
          <span className="text-sm text-gray-600 leading-relaxed">
            Ik bevestig dat ik het contract heb gelezen en ga akkoord met de vermelde voorwaarden.
            Mijn digitale handtekening is juridisch bindend.
          </span>
        </label>
        <div className="flex items-start gap-3">
          <input
            id="akkoord-voorwaarden"
            type="checkbox"
            checked={voorwaarden}
            onChange={(e) => setVoorwaarden(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-gray-900 shrink-0 cursor-pointer"
          />
          <div className="text-sm text-gray-600 leading-relaxed">
            <label htmlFor="akkoord-voorwaarden" className="cursor-pointer">{akkoordVoorwaardenTekst(eigen)}</label>
            {eigen ? (
              <details className="mt-0.5">
                <summary className="text-[11px] text-gray-400 underline underline-offset-2 hover:text-gray-700 cursor-pointer">Lees nu de algemene voorwaarden</summary>
                <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-gray-200 p-3 text-xs text-gray-700 whitespace-pre-wrap">{eigen.tekst}</div>
              </details>
            ) : (
              <a href={VOORWAARDEN_URL} target="_blank" rel="noreferrer" className="block mt-0.5 text-[11px] text-gray-400 underline underline-offset-2 hover:text-gray-700">Lees nu de algemene voorwaarden</a>
            )}
            {betaling && (
              <details className="mt-0.5">
                <summary className="text-[11px] text-gray-400 underline underline-offset-2 hover:text-gray-700 cursor-pointer">Betalingsvoorwaarden en verwijlintrest</summary>
                <div className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-gray-200 p-3 text-xs text-gray-700 whitespace-pre-wrap">{betaling.tekst}</div>
              </details>
            )}
          </div>
        </div>
        <div className="flex items-start gap-3">
          <input
            id="akkoord-privacy"
            type="checkbox"
            checked={privacy}
            onChange={(e) => setPrivacy(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-gray-300 accent-gray-900 shrink-0 cursor-pointer"
          />
          <div className="text-sm text-gray-600 leading-relaxed">
            <label htmlFor="akkoord-privacy" className="cursor-pointer">{AKKOORD_PRIVACY_TEKST}</label>
            <a href={PRIVACY_PAD} target="_blank" rel="noreferrer" className="block mt-0.5 text-[11px] text-gray-400 underline underline-offset-2 hover:text-gray-700">Lees nu de privacyverklaring</a>
          </div>
        </div>
      </div>

      <button
        type="submit"
        disabled={loading || !hasSig || !agreed || !voorwaarden || !privacy || missingRequired || wieOntbreekt}
        className="btn-primary w-full justify-center py-3 text-base disabled:opacity-40 disabled:cursor-not-allowed"
      >
        {loading ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Verwerken...</span>
          </>
        ) : (
          <>
            <CheckCircle2 className="h-5 w-5" />
            <span>Contract ondertekenen</span>
          </>
        )}
      </button>
    </form>
  )
}
