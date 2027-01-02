/** Regels voor het OIDC-token van GitHub Actions (release van de agent). Pure code, getest. */

export const RELEASE_ISSUER = 'https://token.actions.githubusercontent.com'
export const RELEASE_AUDIENCE = 'ngm-remote-release'
export const RELEASE_REPO = 'nextgensolutionsbe/nextgenmedia-portaal'
export const RELEASE_WORKFLOW = '/.github/workflows/remote-agent-release.yml@'

/** Pure controle van de claims (getest). */
export function claimsGeldig(c: Record<string, unknown>, nu = Math.floor(Date.now() / 1000)): boolean {
  if (c.iss !== RELEASE_ISSUER) return false
  const aud = c.aud
  if (!(aud === RELEASE_AUDIENCE || (Array.isArray(aud) && aud.includes(RELEASE_AUDIENCE)))) return false
  if (typeof c.exp !== 'number' || c.exp < nu) return false
  if (typeof c.nbf === 'number' && c.nbf > nu + 60) return false
  if (String(c.repository ?? '').toLowerCase() !== RELEASE_REPO) return false
  const wf = String(c.workflow_ref ?? '').toLowerCase()
  if (!wf.startsWith(RELEASE_REPO + RELEASE_WORKFLOW)) return false
  const ref = String(c.ref ?? '')
  return ref.startsWith('refs/tags/agent-v') || ref === 'refs/heads/main'
}

