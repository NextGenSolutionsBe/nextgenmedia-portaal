# NGM Remote (desktop-agent)

Een kleine app voor Mac en Windows waarmee je je **eigen laptop** overneemt vanaf je gsm, via het portaal (`/admin/remote`). De app zit enkel in de menubalk (Mac) of het systeemvak (Windows), zonder venster en zonder Dock-icoon.

Wat de agent doet: het scherm delen (WebRTC) en muis en toetsenbord nabootsen. **Niets anders**: geen terminal, geen bestanden, geen opdrachten op afstand, geen code van buitenaf. Muis en toetsenbord lopen enkel over de versleutelde WebRTC-datakanalen, nooit via Supabase.

## Hoe het werkt

- **Koppelen**: menu → Koppel deze laptop → code aanvragen in het portaal (`/admin/remote/koppelen?agent=1`) en invullen, of de link `ngm-remote://koppel?code=…` openen (de app vraagt dan eerst te bevestigen). De app krijgt een eigen account (enkel voor deze laptop), versleuteld bewaard met `safeStorage`.
- **Online**: het verborgen agentvenster zit op het privékanaal `remote:apparaat:<id>` (presence + heartbeat om de 20 s), en is binnen enkele seconden terug na de slaapstand of een ander netwerk.
- **Sessie**: de gsm vraagt een sessie aan; de agent kijkt ze na in de databank (bestaat, voor deze laptop, nog vers), en weigert als remote control uit staat, de laptop vergrendeld is, rechten ontbreken of de versie te oud is. Daarna deelt hij het scherm en maakt hij de WebRTC-offer.
- **Tijdens een sessie**: een rode rand rond het scherm (niet zichtbaar in de opname), een melding "<voornaam> bekijkt dit scherm vanaf de gsm", rood icoon, het scherm valt niet in slaap, en **Sessie stoppen** in het menu stopt meteen.
- Stopt vanzelf na 15 minuten zonder invoer, na 4 uur, als de gsm 60 s op de achtergrond staat, of als de verbinding na drie pogingen niet terugkomt.

Alles wat het portaal zelf vraagt (koppelen, TURN, versie, updates) loopt via het hoofdproces: het portaal stuurt geen CORS-headers.

## Lokaal bouwen

```bash
cd remote-agent
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci   # zonder de variabele: met Electron om lokaal te starten
npm run typecheck
npm run build            # esbuild → dist/
npm start                # starten (enkel op een Mac of Windows)
npm run dist:mac         # installers in release/ (op een Mac)
npm run dist:win         # installer in release/ (op Windows)
npm run iconen           # iconen opnieuw maken uit public/merk/ster-*.png (Pillow)
```

Een ander portaal (bv. een preview): `NGM_REMOTE_PORTAAL=https://…` bij het starten.

## Release

```bash
git tag agent-v0.1.0 && git push origin agent-v0.1.0
```

De workflow `.github/workflows/remote-agent-release.yml` bouwt op macOS en Windows, ondertekent als de geheimen er zijn en laadt de bestanden op naar het portaal met het OIDC-token van GitHub (geen opslagsleutel in GitHub). Met de hand kan ook: Actions → Remote agent release → Run workflow, **vanaf main**, met een versie (het portaal aanvaardt enkel tags `agent-v*` of main).

De Mac-versie is één universal app (Apple silicon en Intel): één `.dmg` om te downloaden en één `latest-mac.yml`. Windows: één installer per gebruiker (geen beheerdersrechten nodig).

Updates: de app kijkt bij het starten en om de 6 uur, downloadt op de achtergrond en installeert enkel als er geen sessie loopt. Is de versie ouder dan het minimum, dan weigert de app sessies ("Update de agent eerst").

## GitHub-geheimen (allemaal optioneel)

| Geheim | Waarvoor |
| --- | --- |
| `CSC_LINK` | Developer ID Application-certificaat (.p12) in base64 |
| `CSC_KEY_PASSWORD` | Wachtwoord van dat .p12 |
| `APPLE_API_KEY` | Inhoud van de App Store Connect API-sleutel (.p8), om te notariseren |
| `APPLE_API_KEY_ID` | Key ID van die sleutel |
| `APPLE_API_ISSUER` | Issuer ID |
| `APPLE_TEAM_ID` | Team-ID van het Apple-account |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET` | Service principal voor Azure Artifact Signing |
| `AZURE_SIGNING_ENDPOINT` | Bv. `https://weu.codesigning.azure.net` |
| `AZURE_SIGNING_ACCOUNT` | Naam van het Artifact Signing-account |
| `AZURE_CERT_PROFILE` | Naam van het certificaatprofiel |
| `AZURE_PUBLISHER_NAME` | De naam in het certificaat (moet exact kloppen) |

### Zonder ondertekenen

- **Mac zonder certificaat**: de app is ad-hoc ondertekend en niet genotariseerd. macOS zegt bij het eerste openen dat de ontwikkelaar niet geverifieerd is: rechtsklik op de app → Open, of Systeeminstellingen → Privacy en beveiliging → Toch openen. Na elke update vraagt macOS de rechten (schermopname, toegankelijkheid) mogelijk opnieuw, want een ad-hoc handtekening verandert bij elke build.
- **Mac met certificaat, zonder API-sleutel**: ondertekend maar niet genotariseerd; dezelfde waarschuwing bij het eerste openen.
- **Windows zonder Azure**: de installer is niet ondertekend; SmartScreen toont "Windows heeft uw pc beveiligd" → Meer info → Toch uitvoeren.

## macOS: rechten

De app heeft twee rechten nodig, het venster **Rechten controleren** (menu) toont ze met een knop naar de juiste instelling:

1. **Schermopname** (Privacy en beveiliging → Schermopname en systeemaudio-opname).
2. **Toegankelijkheid** (Privacy en beveiliging → Toegankelijkheid), om muis en toetsenbord te bedienen.

Net aangezet? Druk op **Herstarten**: macOS ziet een nieuw recht pas na een herstart van de app. Sinds macOS 15 vraagt macOS af en toe opnieuw of de app je scherm mag blijven opnemen; dat kan pas weg met de entitlement *Persistent Content Capture* van Apple (zie `build/entitlements.mac.persistent-capture.plist`, één regel in `electron-builder.config.cjs` om aan te zetten).

## Windows: beperkingen

- Vensters die als beheerder draaien (UAC) kan een gewone app niet bedienen; het UAC-venster zelf en het vergrendelscherm ook niet (Windows staat dat enkel toe voor systeemdiensten). Je ziet ze wel, maar klikken en typen komen er niet aan.
- Is de laptop vergrendeld, dan weigert de agent een sessie ("Ontgrendel hem eerst").
- Tekst wordt als Unicode getypt (SendInput), dus `€`, `é` en `ç` komen juist aan, ook met een AZERTY-toetsenbord.

## Logboek

Electron-log, roterend bestand van hoogstens 5 MB:
- Mac: `~/Library/Logs/NGM Remote/main.log`
- Windows: `%APPDATA%\NGM Remote\logs\main.log`

Er komt nooit beeld, getypte tekst, invoer, tokens, wachtwoorden of SDP in het logboek.
