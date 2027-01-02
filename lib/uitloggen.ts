import { createClient } from '@/lib/supabase/client'
import { wisRecent } from '@/lib/paginas-register'

/** De namen van de sessiecookies van Supabase in deze browser (ook als ze in stukken staan). */
export const sessieCookies = (alles: string): string[] =>
  alles.split(';').map((c) => c.split('=')[0].trim()).filter((n) => /^sb-.+-auth-token(\.\d+)?$/.test(n))

/**
 * Uitloggen, op elk scherm hetzelfde. Eerst de tweede stap van deze sessie weg op de server (opnieuw inloggen vraagt
 * weer een code), dan de login zelf, en wat dit tabblad onthield (bv. een getekende handtekening). Daarna laadt de
 * pagina echt opnieuw: de terugknop van de browser haalt dan niets meer uit het geheugen.
 */
export async function uitloggen(): Promise<void> {
  try { await fetch('/api/auth/2fa/logout', { method: 'POST' }) } catch { /* uitloggen mag nooit blokkeren */ }
  const { error } = await createClient().auth.signOut().catch((e: unknown) => ({ error: e }))
  // De loginserver antwoordt even niet: de sessie gaat dan toch uit deze browser.
  if (error) for (const naam of sessieCookies(document.cookie)) document.cookie = `${naam}=; path=/; max-age=0`
  wisRecent()
  try { sessionStorage.clear() } catch { /* privémodus */ }
  window.location.replace('/login')
}
