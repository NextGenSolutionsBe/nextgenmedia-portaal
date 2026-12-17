# Remote control

Teamleden nemen vanaf hun gsm hun eigen laptop over: live beeld, tikken om te klikken, typen met het toetsenbord van de gsm. Drie delen:

1. **Desktop-agent** (`remote-agent/`, Electron) op de laptop: koppelt de laptop aan één account, staat online op een privékanaal, deelt het scherm tijdens een sessie en bootst muis en toetsenbord na.
2. **Portaal**: `/admin/remote` (overzicht met live status), `/admin/remote/koppelen` (op de laptop zelf openen), `/remote/<apparaat-id>` (sessiescherm op de gsm, liggend, schermvullend).
3. **Backend**: tabellen `remote_*` in Supabase, privékanalen `remote:apparaat:<id>` (Realtime met RLS), API-routes, TURN van Cloudflare.

Het gedeelde protocol (kanaal, signaling, datakanalen, berichten, tijden) staat in `lib/remote/protocol.ts`. De statusregels in `lib/remote/model.ts`.

## Eén computer, één account

Elke laptop stuurt bij het koppelen een sha256 van zijn machine-id (`machine_hash`). Een actieve koppeling is uniek per machine (`remote_apparaten_machine_actief`). Is de computer al gekoppeld aan iemand anders, dan weigert `/api/remote/koppel` met 409 en de naam van de eigenaar. Dezelfde eigenaar die opnieuw koppelt (nieuwe installatie) krijgt dezelfde laptop terug met nieuwe inloggegevens. Ontkoppelen (in de app door de eigenaar, of in het menu van de agent) maakt de computer weer vrij.

## Toegang

- Overnemen: de eigenaar, of wie de eigenaar toegang gaf (`remote_toegang`). Admins zien van elke laptop de status, maar nemen niet over zonder toegang.
- Een sessie starten vraagt een geldige tweede stap (dezelfde als de rest van het portaal) en een actief teamaccount.
- Lopt er al een sessie, dan mag enkel de eigenaar die overnemen; de oude stopt.
- Elke laptop heeft een eigen technisch account in Supabase Auth (`app_metadata.rol = 'remote_apparaat'`, e-mail `remote-<id>@apparaten.nextgenmedia.be`, willekeurig wachtwoord van 64 tekens). Dat account kan niets lezen buiten zijn eigen rij, zijn sessies en zijn kanaal (nagekeken op 13 dec 2026: elke bestaande policy vraagt een rol, een klant, een partner of een teamprofiel). De middleware weigert zo'n account overal in het portaal.

## API

Portaal (cookie-sessie, achter de middleware, module `remote`):

| Route | Wat |
| --- | --- |
| `GET /api/admin/remote` | Overzicht: `{ ik, versie, apparaten, team }`. Met `?apparaat=<id>` één laptop. |
| `POST /api/admin/remote/koppelcode` | Nieuwe code (8 tekens, 10 min, max 3 actief). `{ code, leesbaar, id, verloopt_op, link }` |
| `GET /api/admin/remote/koppelcode?id=` | Is de code al gebruikt? `{ gebruikt, verlopen, apparaat }` |
| `POST /api/admin/remote/sessies` | `{ apparaat_id }` → `{ sessie_id, kanaal, ice_servers, relay, platform }` |
| `GET /api/admin/remote/sessies?apparaat=` | Sessiegeschiedenis |
| `POST /api/admin/remote/sessies/<id>/stop` | Stoppen (`{ reden }`) |
| `POST /api/admin/remote/turn` | `{ sessie_id }` → verse `ice_servers` |
| `PATCH /api/admin/remote/apparaten/<id>` | Hernoemen (eigenaar) |
| `DELETE /api/admin/remote/apparaten/<id>` | Ontkoppelen (eigenaar) |
| `POST /api/admin/remote/apparaten/<id>/toegang` | `{ gebruiker_id, actie: 'geef' | 'neem' }` (eigenaar) |
| `GET /api/admin/remote/download?platform=mac|windows` | Ondertekende link van 5 minuten naar de nieuwste installer |

Agent (`Authorization: Bearer <access token van het apparaat-account>`, buiten de middleware-gate):

| Route | Wat |
| --- | --- |
| `POST /api/remote/koppel` | Zonder login, met de koppelcode. `{ code, naam, platform, os_versie, agent_versie, schermen, machine_id }` → `{ apparaat_id, naam, eigenaar_naam, email, wachtwoord, supabase_url, supabase_key }` (één keer). 409 `al_gekoppeld` als de computer bij iemand anders hoort. Hoogstens 5 pogingen per IP per 10 minuten. |
| `POST /api/remote/agent/turn` | `{ sessie_id }` → `{ ice_servers }` |
| `POST /api/remote/agent/ontkoppel` | De agent ontkoppelt zichzelf |
| `GET /api/remote/versie` | `{ nieuwste, minimum }` |
| `GET /api/remote/updates/<bestand>` | Feed voor electron-updater (`latest.yml`, `latest-mac.yml`, installers) |
| `POST /api/remote/release` | Enkel voor GitHub Actions (OIDC-token van deze repo, tag `agent-v*`): uploadlinks en de nieuwe versie zetten |

Rechtstreeks in Supabase doet de agent enkel: inloggen, het kanaal, `rpc('remote_heartbeat', { p })` elke 20 s, zijn sessie lezen (`remote_sessies`, RLS) en `rpc('remote_sessie_update', …)`.

## Wat jullie zelf regelen

- `CLOUDFLARE_TURN_KEY_ID` en `CLOUDFLARE_TURN_KEY_API_TOKEN` in Vercel (Cloudflare Realtime TURN). Zonder werkt het enkel als gsm en laptop rechtstreeks verbinding krijgen (meestal op hetzelfde wifi).
- Apple Developer Program (Developer ID + notarisatie) en Azure Artifact Signing voor ondertekende installers; GitHub-secrets in `remote-agent/README.md`. Zonder ondertekening bouwt de workflow toch, maar dan waarschuwen macOS en Windows bij het openen.
- De minimumversie zet je in `app_settings.remote_agent.minimum`.
