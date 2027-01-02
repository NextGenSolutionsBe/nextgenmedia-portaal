export const dynamic = 'force-dynamic'

import { KaartTabel } from '@/components/ui/kaart-tabel'
import Link from 'next/link'
import { createAdminSupabaseClient, getSessionUser, requireAdmin } from '@/lib/supabase/server'
import { vastVoor, klantenVoor } from '@/lib/bedrijven/afscherming-server'
import { rijOfFout } from '@/lib/leesfout'
import { formatDate } from '@/lib/utils'
import { Send } from 'lucide-react'

const STATUS: Record<string, { label: string; cls: string }> = {
  sent: { label: 'Verzonden', cls: 'bg-blue-100 text-blue-700' },
  delivered: { label: 'Afgeleverd', cls: 'bg-green-100 text-green-700' },
  error: { label: 'Fout', cls: 'bg-red-100 text-red-700' },
}

type Mail = {
  id: string; created_at: string; to_email: string; subject: string; template_name: string | null
  sent_by_email: string | null; status: string; error: string | null
}
const PER_KEER = 200, HOOGSTENS = 1000

export default async function SentMailsPage({ searchParams }: { searchParams?: Promise<{ aantal?: string }> }) {
  const aantal = Math.min(HOOGSTENS, Math.max(PER_KEER, Number((await searchParams)?.aantal) || PER_KEER))
  const admin = createAdminSupabaseClient()
  const [ik, zaakvoerder] = await Promise.all([getSessionUser(), requireAdmin().then((u) => !!u).catch(() => false)])
  // Naar klanten en naar buiten (shootplan, auditrapport, contractbibliotheek); wat naar ons gaat, staat bij Interne meldingen.
  let vraag = admin.from('email_messages').select('id, created_at, to_email, subject, template_name, sent_by_email, status, error').in('audience', ['client', 'extern'])
  // De contractbibliotheek is enkel voor de zaakvoerders, haar mails dus ook.
  if (!zaakvoerder) vraag = vraag.or('kind.is.null,kind.neq.algemeen_contract')
  // Wie aan één bedrijf vastzit: enkel mails naar klanten van dat bedrijf, en wat hij zelf verstuurde.
  const vast = await vastVoor(ik?.id)
  if (ik && vast) {
    const mijn = [...(await klantenVoor(ik.id, vast))]
    vraag = vraag.or(`sent_by.eq.${ik.id}${mijn.length ? `,to_client_id.in.(${mijn.join(',')})` : ''}`)
  }
  // Eén meer dan we tonen: zo weten we of er oudere zijn. Niet te lezen is een fout, nooit "nog geen mails".
  const gelezen = (rijOfFout(await vraag.order('created_at', { ascending: false }).limit(Math.min(HOOGSTENS, aantal + 1))) ?? []) as Mail[]
  const rows = gelezen.slice(0, aantal)
  const ouder = gelezen.length > aantal

  return (
    <div className="card-base">
      {rows.length === 0 ? (
        <div className="text-center text-gray-400 py-10">
          <Send className="h-8 w-8 mx-auto mb-3 opacity-30" />
          <p className="text-sm">Nog geen mails verstuurd naar klanten.</p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <KaartTabel><table className="w-full text-sm min-w-[720px]">
            <thead>
              <tr className="border-b border-gray-100">
                <th className="text-left py-2 text-xs text-gray-500 font-medium">Datum</th>
                <th className="text-left py-2 text-xs text-gray-500 font-medium">Ontvanger</th>
                <th className="text-left py-2 text-xs text-gray-500 font-medium">Onderwerp</th>
                <th className="text-left py-2 text-xs text-gray-500 font-medium">Template</th>
                <th className="text-left py-2 text-xs text-gray-500 font-medium">Verzonden door</th>
                <th className="text-left py-2 text-xs text-gray-500 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {rows.map((m) => {
                const st = STATUS[m.status] ?? { label: m.status, cls: 'bg-gray-100 text-gray-600' }
                return (
                  <tr key={m.id} className="hover:bg-gray-50/50">
                    <td className="py-2.5 text-gray-500 text-xs whitespace-nowrap">{formatDate(m.created_at)}</td>
                    <td className="py-2.5 text-gray-700 text-xs">{m.to_email}</td>
                    <td className="py-2.5 text-gray-800 max-w-[240px] truncate">{m.subject}</td>
                    <td className="py-2.5 text-gray-500 text-xs">{m.template_name ?? '—'}</td>
                    <td className="py-2.5 text-gray-500 text-xs">{m.sent_by_email ?? '—'}</td>
                    <td className="py-2.5">
                      <span className={`status-badge text-xs ${st.cls}`} title={m.error ?? undefined}>{st.label}</span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table></KaartTabel>
          {ouder && (
            <p className="pt-3 text-xs text-gray-500">Dit zijn de {aantal} recentste mails. <Link href={`/admin/email/sent?aantal=${aantal + PER_KEER}`} scroll={false} className="underline">Oudere tonen</Link></p>
          )}
        </div>
      )}
    </div>
  )
}
