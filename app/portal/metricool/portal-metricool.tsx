'use client'

import { useCallback, useRef, useState } from 'react'
import { AlertTriangle, ExternalLink, MessageSquare } from 'lucide-react'
import { MetricoolCalendarView, type MetricoolCalPost } from '@/components/metricool/calendar-view'
import { METRICOOL_LOGIN_URL } from '@/lib/metricool-feedback'

/** Knop naar de loginpagina van Metricool, om er feedback te geven en posts goed te keuren. */
function FeedbackKnop({ url }: { url: string }) {
  return (
    <div className="card-base flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-gray-300 bg-gray-100">
      <div className="flex items-start gap-3 min-w-0">
        <MessageSquare className="h-5 w-5 shrink-0 mt-0.5 text-gray-700" />
        <div className="min-w-0">
          <p className="font-medium text-sm text-gray-900">Feedback op je geplande posts?</p>
          <p className="text-xs text-gray-600 mt-0.5">Log in bij Metricool om je posts te bekijken, er feedback op te geven en ze goed te keuren. Opent in een nieuw tabblad.</p>
        </div>
      </div>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="btn-primary w-full sm:w-auto justify-center shrink-0"
      >
        Inloggen bij Metricool
        <ExternalLink className="h-4 w-4" />
      </a>
    </div>
  )
}

export function PortalMetricool() {
  const [posts, setPosts] = useState<MetricoolCalPost[]>([])
  const [loading, setLoading] = useState(false)
  const [notConfigured, setNotConfigured] = useState(false)
  const [fout, setFout] = useState<string | null>(null)
  const range = useRef<{ start: string; end: string } | null>(null)

  const fetchPosts = useCallback(async (start: string, end: string) => {
    const vraag = { start, end }
    range.current = vraag
    setLoading(true)
    const res = await fetch(`/api/portal/metricool/posts?start=${start}&end=${end}`).catch(() => null)
    const j = await res?.json().catch(() => null)
    // Intussen naar een andere maand gebladerd: enkel dat antwoord telt nog.
    if (range.current !== vraag) return
    setLoading(false)
    // Een storing is geen lege maand: zeggen dat we de planning even niet kunnen lezen, en laten staan wat er al was.
    if (!res?.ok || !j) { setFout(j?.error || 'De planning is even niet beschikbaar.'); return }
    setFout(null)
    if (j.configured === false) setNotConfigured(true)
    setPosts(j.posts ?? [])
  }, [])

  return (
    <div className="space-y-4">
      <FeedbackKnop url={METRICOOL_LOGIN_URL} />
      {fout && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 flex flex-wrap items-center justify-between gap-2" role="alert">
          <p className="flex gap-2"><AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />{fout}</p>
          <button type="button" onClick={() => range.current && fetchPosts(range.current.start, range.current.end)} disabled={loading} className="btn-secondary !py-1 text-xs">Opnieuw proberen</button>
        </div>
      )}
      {notConfigured ? (
        <div className="card-base text-sm text-gray-500">De planning is momenteel niet beschikbaar. Neem gerust contact op met NextGenMedia.</div>
      ) : (
        <MetricoolCalendarView
          posts={posts}
          loading={loading}
          onRangeChange={fetchPosts}
          showClientName={false}
          colorMode="accent"
        />
      )}
    </div>
  )
}
