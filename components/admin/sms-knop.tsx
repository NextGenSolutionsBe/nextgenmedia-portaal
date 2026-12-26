'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { MessageSquare } from 'lucide-react'
import { smsLink } from '@/lib/sales/sms'

/**
 * Sms sturen na "Niet opgenomen" (werking versie 3, fase 5). Op de gsm opent de
 * berichtenapp met de voorgestelde tekst; op de laptop kopieer je de tekst.
 * Er vertrekt nooit iets vanzelf: versturen doe je zelf in je berichtenapp.
 */
export function SmsKnop({ tel, tekst, klein = false }: { tel: string | null; tekst: string; klein?: boolean }) {
  const [gsm, setGsm] = useState(false)
  useEffect(() => {
    try { setGsm(window.matchMedia('(hover: none) and (pointer: coarse)').matches) } catch { setGsm(false) }
  }, [])
  const cls = klein ? 'btn-secondary !py-1 !text-xs' : 'btn-secondary !py-1.5 !text-sm'
  if (gsm && tel) return <a href={smsLink(tel, tekst)} className={cls}><MessageSquare className="h-3.5 w-3.5" />Sms sturen</a>
  const kopieer = async () => {
    try { await navigator.clipboard.writeText(tekst); toast.success('Tekst gekopieerd. Plak hem in je berichtenapp.') }
    catch { toast.error('Kopiëren lukte niet. Selecteer de tekst zelf.') }
  }
  return (
    <span className="inline-flex flex-col gap-1 max-w-full">
      <button type="button" onClick={kopieer} className={cls} title={tekst}><MessageSquare className="h-3.5 w-3.5" />Sms-tekst kopiëren</button>
      <span className="text-[11px] text-gray-500 break-words">{tekst}</span>
    </span>
  )
}
