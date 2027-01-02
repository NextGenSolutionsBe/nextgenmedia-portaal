import 'server-only'
import { createPublicKey, verify, type JsonWebKey } from 'node:crypto'

/**
 * Een OIDC-token van GitHub Actions nakijken (RS256 met de publieke sleutels
 * van GitHub). Zo kan de release-workflow installers opladen zonder dat er een
 * opslagsleutel in GitHub moet staan. Enkel deze repo, enkel de
 * release-workflow, enkel een tag agent-v* (of handmatig vanaf main).
 */

import { RELEASE_ISSUER as ISSUER, claimsGeldig } from './release-regels'
export { RELEASE_AUDIENCE } from './release-regels'

type Jwk = JsonWebKey & { kid?: string }
let sleutels: { tot: number; keys: Jwk[] } | null = null

async function jwks(): Promise<Jwk[]> {
  if (sleutels && sleutels.tot > Date.now()) return sleutels.keys
  const res = await fetch(`${ISSUER}/.well-known/jwks`, { signal: AbortSignal.timeout(5000), cache: 'no-store' })
  if (!res.ok) throw new Error('jwks')
  const j = await res.json() as { keys?: Jwk[] }
  sleutels = { tot: Date.now() + 60 * 60_000, keys: j.keys ?? [] }
  return sleutels.keys
}

const b64 = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')

export type GithubClaims = { repository: string; ref: string; workflow_ref: string; actor?: string; run_id?: string }

export async function controleerGithubToken(token: string): Promise<GithubClaims | null> {
  const delen = token.split('.')
  if (delen.length !== 3) return null
  try {
    const kop = JSON.parse(b64(delen[0]).toString('utf8')) as { alg?: string; kid?: string }
    if (kop.alg !== 'RS256') return null
    const keys = await jwks()
    const jwk = keys.find((k) => k.kid === kop.kid)
    if (!jwk) return null
    const ok = verify('RSA-SHA256', Buffer.from(`${delen[0]}.${delen[1]}`), createPublicKey({ key: jwk, format: 'jwk' }), b64(delen[2]))
    if (!ok) return null
    const claims = JSON.parse(b64(delen[1]).toString('utf8')) as Record<string, unknown>
    if (!claimsGeldig(claims)) return null
    return {
      repository: String(claims.repository), ref: String(claims.ref), workflow_ref: String(claims.workflow_ref),
      actor: typeof claims.actor === 'string' ? claims.actor : undefined, run_id: typeof claims.run_id === 'string' ? claims.run_id : undefined,
    }
  } catch {
    return null
  }
}
