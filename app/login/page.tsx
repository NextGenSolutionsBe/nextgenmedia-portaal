'use client'

import { useState, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Eye, EyeOff, Loader2 } from 'lucide-react'
import { Suspense } from 'react'
import { Woordmerk } from '@/components/logo'
import { binnenDeApp, netDoorgestuurd } from '@/lib/doorsturen'
import { isTijdelijkeAuthFout } from '@/lib/supabase/auth-fout'
import { vandaagAlsDatum } from '@/lib/personeel/tijd'

function LoginForm() {
  const router = useRouter()
  const params = useSearchParams()
  // Alleen doorsturen bínnen deze app. Een ongevalideerde ?redirect= laat een
  // phishinglink toe die op ons eigen domein start en na het inloggen naar een
  // namaaksite stuurt (open redirect). Zie binnenDeApp voor wat er allemaal extern is.
  const redirect = binnenDeApp(params.get('redirect'))
  // Aangemeld maar nergens toegang toe (geen rol, geen Kantoor-lidmaatschap): zeg dat eerlijk.
  const geenToegang = params.get('reden') === 'geen_toegang'
  const supabase = createClient()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPass, setShowPass] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      // Zonder toegang niet doorsturen: / stuurt meteen terug naar hier en zo leest niemand de melding.
      if (user && !geenToegang && !netDoorgestuurd(sessionStorage)) router.replace(redirect)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) {
      // Geen verbinding, een storing of te veel pogingen zegt niets over het wachtwoord.
      setError(error.status === 429 ? 'Te veel pogingen na elkaar. Wacht even en probeer het dan opnieuw.'
        : isTijdelijkeAuthFout(error) ? 'Inloggen lukt nu even niet. Probeer het zo opnieuw.'
        : 'Ongeldig e-mailadres of wachtwoord')
      setLoading(false)
      return
    }
    router.replace(redirect)
    router.refresh()
  }

  return (
    <form onSubmit={handleLogin} className="space-y-4">
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          E-mailadres
        </label>
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="input-base"
          placeholder="naam@bedrijf.be"
          autoComplete="email"
        />
      </div>
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Wachtwoord
        </label>
        <div className="relative">
          <input
            type={showPass ? 'text' : 'password'}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="input-base pr-10"
            placeholder="••••••••"
            autoComplete="current-password"
          />
          <button
            type="button"
            onClick={() => setShowPass(!showPass)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
          >
            {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {geenToegang && !error && (
        <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Dit account is wel bekend, maar heeft nog geen toegang tot een portaal. Neem contact op met NextGen Agency om je toegang te laten activeren.
        </div>
      )}
      {error && (
        <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {error}
        </div>
      )}

      <button
        type="submit"
        disabled={loading}
        className="w-full flex items-center justify-center gap-2 py-2.5 bg-gray-900 text-white font-medium rounded-md hover:bg-gray-800 transition-colors disabled:opacity-60 text-sm"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        <span>Inloggen</span>
      </button>
    </form>
  )
}

export default function LoginPage() {
  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        {/* Logo */}
        <div className="text-center mb-8">
          <h1 className="sr-only">NextGen Agency</h1>
          <Woordmerk className="h-14 mx-auto mb-5" />
          <p className="label-mono">Portaal toegang</p>
        </div>

        <div className="bg-white rounded-lg border border-gray-200 p-6">
          <Suspense fallback={<div className="h-48 animate-pulse bg-gray-100 rounded-lg" />}>
            <LoginForm />
          </Suspense>
        </div>

        <p className="text-center text-xs text-gray-400 mt-6" suppressHydrationWarning>
          NextGen Agency © {vandaagAlsDatum().getFullYear()}
        </p>
      </div>
    </div>
  )
}
