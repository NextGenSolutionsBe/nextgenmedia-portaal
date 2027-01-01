'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { FileText, LayoutTemplate, Mail } from 'lucide-react'

// Eenvoudige tabnavigatie: Contracten · Templates · Verzonden mails.
export function ContractTabs() {
  const pathname = usePathname()
  const isTemplates = pathname?.startsWith('/admin/contracts/templates')
  const isMails = pathname?.startsWith('/admin/contracts/mails')

  const tab = (active: boolean) => `tab-pil inline-flex items-center gap-2 ${active ? 'actief' : ''}`

  return (
    <div className="tab-strook max-w-full">
      <Link href="/admin/contracts" className={tab(!isTemplates && !isMails)}>
        <FileText className="h-4 w-4" />
        Contracten
      </Link>
      <Link href="/admin/contracts/templates" className={tab(!!isTemplates)}>
        <LayoutTemplate className="h-4 w-4" />
        Templates
      </Link>
      <Link href="/admin/contracts/mails" className={tab(!!isMails)}>
        <Mail className="h-4 w-4" />
        Verzonden mails
      </Link>
    </div>
  )
}
