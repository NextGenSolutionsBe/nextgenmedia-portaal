'use client'

import { zekerWeten } from '@/lib/bevestig'
import { useEffect, useState } from 'react'
import { Users, Plus, Loader2, X, Trash2, KeyRound, Mail, Power, Crown, Eye } from 'lucide-react'
import { toast } from 'sonner'
import {
  PORTAL_MODULES, MODULE_ACTIONS, MODULE_LABELS, MODULE_IMPLEMENTED, ACTION_LABELS, PRESETS,
  presetPermissions, permissionSummary, metStandaard, STANDAARD_AAN, type Permissions, type PresetKey, type PortalModule,
} from '@/lib/portal-permissions'
import { enkelGewijzigd } from '@/lib/enkel-gewijzigd'
import { stuurToegangsmail } from './toegangsmail'

type CU = {
  id: string; name: string | null; email: string | null; phone: string | null
  role_label: string | null; active: boolean; permissions: Permissions
  created_at: string; last_login_at: string | null
}

export function ClientUsers({ clientId, clientName, ownerEmail }: { clientId: string; clientName: string; ownerEmail?: string | null }) {
  const [users, setUsers] = useState<CU[]>([])
  const [loading, setLoading] = useState(true)
  const [fout, setFout] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [editing, setEditing] = useState<CU | null>(null)

  const load = async () => {
    try {
      const res = await fetch(`/api/admin/clients/${clientId}/users`, { cache: 'no-store' })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error)
      setUsers(j.users ?? []); setFout(null)
    } catch (e) { setFout(e instanceof Error && e.message ? e.message : 'De gebruikers konden niet geladen worden.') } finally { setLoading(false) }
  }
  useEffect(() => { load() /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [])

  const toggleActive = async (u: CU) => {
    try {
      const res = await fetch(`/api/admin/clients/${clientId}/users/${u.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active: !u.active }),
      })
      if (!res.ok) throw new Error((await res.json()).error)
      toast.success(u.active ? 'Gedeactiveerd' : 'Geactiveerd')
      load()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
  }

  const del = async (u: CU) => {
    if (!(await zekerWeten(`Subaccount ${u.email} verwijderen? Het login-account wordt ook verwijderd.`))) return
    try {
      const res = await fetch(`/api/admin/clients/${clientId}/users/${u.id}`, { method: 'DELETE' })
      const uit = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(uit.error)
      if (uit.waarschuwing) toast.warning(uit.waarschuwing); else toast.success('Subaccount verwijderd')
      load()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Mislukt') }
  }

  return (
    <div className="card-base space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-sm text-gray-900 flex items-center gap-2">
          <Users className="h-4 w-4 text-gray-400" />
          Gebruikers & rechten
        </h2>
        <button onClick={() => setCreateOpen(true)} className="btn-secondary text-xs"><Plus className="h-3.5 w-3.5" />Gebruiker</button>
      </div>

      {/* Hoofdaccount — altijd volledige toegang, niet bewerkbaar als subaccount */}
      <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-gray-200 bg-gray-50">
        <div className="min-w-0">
          <div className="text-sm font-medium truncate flex items-center gap-2">
            <Crown className="h-3.5 w-3.5 text-gray-500" />
            Hoofdaccount
            <span className="status-badge bg-gray-200 text-gray-900">Eigenaar</span>
          </div>
          <div className="text-xs text-gray-500 truncate">{ownerEmail || '—'}</div>
          <div className="text-[11px] text-gray-500 flex items-center gap-1"><Eye className="h-3 w-3" />Ziet: alle modules</div>
        </div>
      </div>

      {loading ? (
        <div className="text-center py-4 text-gray-400"><Loader2 className="h-4 w-4 animate-spin mx-auto" /></div>
      ) : fout ? (
        <p className="text-sm text-red-700">{fout} <button type="button" onClick={load} className="underline">Opnieuw proberen</button></p>
      ) : users.length === 0 ? (
        <p className="text-sm text-gray-400">Nog geen extra gebruikers. Voeg een subaccount toe om rechten per persoon te beheren.</p>
      ) : (
        <div className="space-y-2">
          {users.map((u) => (
            <div key={u.id} className="flex items-center justify-between gap-2 p-2.5 rounded-lg border border-gray-100">
              <div className="min-w-0">
                <div className="text-sm font-medium truncate flex items-center gap-2">
                  {u.name || u.email}
                  <span className="status-badge bg-gray-100 text-gray-600">Subaccount</span>
                  {!u.active && <span className="status-badge bg-red-100 text-red-600">Inactief</span>}
                </div>
                <div className="text-xs text-gray-400 truncate">{u.email} · {u.role_label || '—'}</div>
                <div className="text-[11px] text-gray-500 truncate flex items-center gap-1"><Eye className="h-3 w-3 shrink-0" />Ziet: {permissionSummary(u.permissions)}</div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button onClick={() => setEditing(u)} className="h-7 px-2 rounded-lg text-xs hover:bg-gray-100 text-gray-600">Bewerk</button>
                <button onClick={() => toggleActive(u)} title={u.active ? 'Deactiveren' : 'Activeren'} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-gray-100 text-gray-600"><Power className="h-3.5 w-3.5" /></button>
                <button onClick={() => del(u)} title="Verwijderen" className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-red-50 text-red-400"><Trash2 className="h-3.5 w-3.5" /></button>
              </div>
            </div>
          ))}
        </div>
      )}

      {createOpen && <UserDialog clientId={clientId} clientName={clientName} onClose={() => setCreateOpen(false)} onDone={() => { setCreateOpen(false); load() }} />}
      {editing && <UserDialog clientId={clientId} clientName={clientName} user={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); load() }} />}
    </div>
  )
}

/** Elke actie apart aan of uit, bv. "contracts.sign": zo gaat enkel mee wat je zelf aan- of uitvinkte. */
const perActie = (p: Permissions) => Object.fromEntries(PORTAL_MODULES.flatMap((m) => MODULE_ACTIONS[m].map((a) => [`${m}.${a}`, p[m]?.[a] === true])))

function UserDialog({
  clientId, clientName, user, onClose, onDone,
}: { clientId: string; clientName: string; user?: CU; onClose: () => void; onDone: () => void }) {
  const isEdit = !!user
  const [name, setName] = useState(user?.name ?? '')
  const [email, setEmail] = useState(user?.email ?? '')
  const [phone, setPhone] = useState(user?.phone ?? '')
  const [password, setPassword] = useState('')
  const [roleLabel, setRoleLabel] = useState<string>(user?.role_label ?? 'Eigenaar')
  const [perms, setPerms] = useState<Permissions>(metStandaard(user?.permissions ?? presetPermissions('eigenaar')))
  /** De rechten zoals ze bij het openen stonden. Een preset is een keuze voor alles: dan gaat elke actie mee. */
  const [beginRechten, setBeginRechten] = useState<Record<string, boolean>>(() => perActie(perms))
  const [sendMail, setSendMail] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Waarom de toegangsmail niet vertrok. Het account bestaat dan al: enkel de mail kan nog opnieuw.
  const [mailFout, setMailFout] = useState<string | null>(null)
  const [mailSleutel] = useState(() => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`))
  const anderAdres = isEdit && !!email.trim() && email.trim().toLowerCase() !== (user?.email ?? '').toLowerCase()

  const applyPreset = (key: PresetKey) => {
    const p = PRESETS.find((x) => x.key === key)
    setBeginRechten({})
    setPerms(metStandaard(presetPermissions(key)))
    if (p) setRoleLabel(p.label)
  }

  const toggle = (m: PortalModule, a: string) => setPerms((p) => {
    const mod = { ...(p[m] ?? {}) }
    // Standaard-aan-module (Meeting boeken): uit = uitdrukkelijk false bewaren.
    if (mod[a]) { if (STANDAARD_AAN.includes(m)) mod[a] = false; else delete mod[a] } else mod[a] = true
    return { ...p, [m]: mod }
  })

  const stuurMail = async (): Promise<boolean> => {
    const fout = await stuurToegangsmail({ naam: name, email, wachtwoord: password, clientId, klant: clientName, loginLink: `${window.location.origin}/login`, sleutel: mailSleutel })
    if (fout) setMailFout(fout)
    return !fout
  }

  const mailOpnieuw = async () => {
    setSaving(true)
    try { if (await stuurMail()) { toast.success('Toegangsmail verstuurd'); onDone() } } finally { setSaving(false) }
  }

  const submit = async () => {
    if (!email.trim()) { setError('E-mail is verplicht'); return }
    if (!isEdit && password.length < 8) { setError('Wachtwoord van minstens 8 tekens vereist'); return }
    if (isEdit && password && password.length < 8) { setError('Wachtwoord moet minstens 8 tekens zijn'); return }
    setSaving(true); setError(null)
    try {
      // Een leeg veld gaat leeg mee: zo wist de server de naam of het nummer.
      const velden = { name, email, phone, role_label: roleLabel }
      const rechten = enkelGewijzigd(perActie(perms), beginRechten)
      const body = {
        // Bij aanpassen enkel wat je zelf veranderde: de login en de rechten die een collega intussen zette, blijven.
        ...(user
          ? { ...enkelGewijzigd(velden, { name: user.name ?? '', email: user.email ?? '', phone: user.phone ?? '', role_label: user.role_label ?? '' }), ...(Object.keys(rechten).length ? { rechten } : {}) }
          : { ...velden, permissions: perms }),
        ...(password ? { password } : {}),
      }
      const url = isEdit ? `/api/admin/clients/${clientId}/users/${user!.id}` : `/api/admin/clients/${clientId}/users`
      const res = await fetch(url, { method: isEdit ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const j = await res.json(); if (!res.ok) throw new Error(j.error)

      // Optioneel: handmatige toegangsmail (geen automail). Vertrekt ze niet, dan blijft het venster open.
      if (!isEdit && sendMail && !(await stuurMail())) return
      if (j.waarschuwing) toast.error(j.waarschuwing, { duration: 15000 })
      else toast.success(isEdit ? 'Opgeslagen' : 'Subaccount aangemaakt')
      onDone()
    } catch (e) { setError(e instanceof Error ? e.message : 'Fout') } finally { setSaving(false) }
  }

  const inp = 'w-full px-3 py-2 text-sm border border-gray-200 rounded-lg'
  const lbl = 'block text-xs font-medium text-gray-600 mb-1'
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b border-gray-100 sticky top-0 bg-white">
          <h3 className="font-semibold">{isEdit ? 'Gebruiker bewerken' : 'Nieuwe gebruiker'}</h3>
          <button onClick={mailFout ? onDone : onClose} className="h-7 w-7 flex items-center justify-center rounded-lg hover:bg-gray-100"><X className="h-4 w-4" /></button>
        </div>
        {mailFout ? (
        <div className="p-5 space-y-3">
          <div className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Het account is aangemaakt, maar de toegangsmail vertrok niet: {mailFout}</div>
          <div className="text-sm space-y-1">
            <div><span className="text-gray-500">Login:</span> <span className="font-medium break-all">{email.trim()}</span></div>
            <div><span className="text-gray-500">Tijdelijk wachtwoord:</span> <span className="font-mono font-medium break-all">{password}</span></div>
          </div>
          <p className="text-xs text-gray-500">Het wachtwoord zie je enkel hier. Verstuur de mail opnieuw of geef de gegevens zelf door.</p>
          <div className="flex gap-2 pt-1">
            <button onClick={mailOpnieuw} disabled={saving} className="btn-primary flex-1 justify-center">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}Mail opnieuw versturen</button>
            <button onClick={onDone} className="btn-secondary">Sluiten</button>
          </div>
        </div>
        ) : (
        <div className="p-5 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <div><label className={lbl}>Naam</label><input className={inp} value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div><label className={lbl}>Rol/preset-naam</label><input className={inp} value={roleLabel} onChange={(e) => setRoleLabel(e.target.value)} /></div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div><label className={lbl}>E-mail *</label><input type="email" className={inp} value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <div><label className={lbl}>Telefoon</label><input className={inp} value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
          </div>
          <div>
            <label className={lbl}><KeyRound className="h-3 w-3 inline mr-1" />{isEdit ? 'Nieuw wachtwoord (optioneel)' : 'Wachtwoord *'}</label>
            <input type="text" className={inp} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={isEdit ? 'Laat leeg om niet te wijzigen' : 'Min. 8 tekens'} />
          </div>
          {anderAdres && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Dit adres is ook de login. Geef je de login door aan iemand anders, stel dan ook een nieuw wachtwoord in: de vorige kent het oude nog.</div>
          )}

          <div>
            <label className={lbl}>Preset</label>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button key={p.key} onClick={() => applyPreset(p.key)} title={p.description} className="text-xs px-2.5 py-1 rounded-lg border border-gray-200 bg-white hover:bg-gray-50">{p.label}</button>
              ))}
            </div>
          </div>

          {/* Rechtenmatrix */}
          <div className="border border-gray-100 rounded-xl p-3 space-y-2">
            <div className="text-xs font-medium text-gray-600">Rechten (handmatig aanpasbaar)</div>
            {PORTAL_MODULES.map((m) => {
              const live = MODULE_IMPLEMENTED[m]
              return (
                <div key={m} className={live ? '' : 'opacity-50'}>
                  <div className="text-xs font-semibold text-gray-700 flex items-center gap-1.5">
                    {MODULE_LABELS[m]}
                    {!live && <span className="status-badge bg-gray-100 text-gray-400 text-[9px]">Binnenkort</span>}
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 mt-0.5">
                    {MODULE_ACTIONS[m].map((a) => (
                      <label key={a} className={`flex items-center gap-1 text-[11px] ${live ? 'text-gray-600' : 'text-gray-400 cursor-not-allowed'}`}>
                        <input type="checkbox" disabled={!live} checked={perms[m]?.[a] === true} onChange={() => toggle(m, a)} />
                        {ACTION_LABELS[a] ?? a}
                      </label>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>

          {!isEdit && (
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={sendMail} onChange={(e) => setSendMail(e.target.checked)} />
              <Mail className="h-3.5 w-3.5 text-gray-400" /> Verstuur toegangsmail (met login + wachtwoord)
            </label>
          )}

          {error && <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</div>}
          <div className="flex gap-2 pt-1">
            <button onClick={submit} disabled={saving} className="btn-primary flex-1 justify-center">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{isEdit ? 'Opslaan' : 'Aanmaken'}</button>
            <button onClick={onClose} className="btn-secondary">Annuleer</button>
          </div>
        </div>
        )}
      </div>
    </div>
  )
}
