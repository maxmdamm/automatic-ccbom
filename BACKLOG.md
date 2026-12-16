# Backlog

## Team-Login (SSO) mit Profilbild · wartet auf IT

**Ziel:** Anmeldung mit dem Lions-Racing-Team-Account statt Namensfeld. Das Profilbild aus dem Account erscheint in „Gerade online“, an den Part-Zeilen und im Verlauf.

**Status:** umgesetzt als OIDC-Login (Keycloak), siehe README „Login mit dem Team-Account“. Noch offen: Profilbild aus Keycloak lokal zwischenspeichern, Rollen (nur lesen / bearbeiten).

**Vorher mit der IT klären**

- Welches System steckt hinter dem Team-Login (z. B. Microsoft Entra ID / Azure AD, Google Workspace, Keycloak, Nextcloud)?
- Geht OpenID Connect (OIDC)? Wir brauchen eine Client-ID, ein Client-Secret und die Redirect-URL der App (z. B. `http://<server>:8353/auth/callback`).
- Welche Claims bekommen wir: Name, E-Mail, Bild-URL (`picture`)? Bei Microsoft liegt das Foto nicht im Token, sondern hinter Microsoft Graph (`/me/photo/$value`, Scope `User.Read`).
- Auf welchem Rechner läuft das Tool dauerhaft, und unter welcher Adresse? Für OIDC braucht es eine feste URL, am besten mit HTTPS.
- Dürfen alle Team-Mitglieder rein oder nur eine Gruppe (z. B. „Statics/Cost“)?

**Umsetzung, wenn die Antworten da sind**

1. Login-Route `/auth/login` und `/auth/callback` (OIDC Authorization Code Flow), Session-Cookie.
2. API nimmt Name und E-Mail aus der Session statt aus dem `X-User`-Header. Das Namensfeld unten links entfällt.
3. Profilbild beim Login holen und lokal zwischenspeichern (z. B. `data/avatars/<user>.jpg`), damit nicht jeder Browser selbst bei Microsoft/Google anfragt.
4. Presence liefert dann `avatar` als URL. Die Oberfläche ist schon vorbereitet: `avatar()` in `frontend/js/core.js` zeigt ein Bild, sobald `avatar` gesetzt ist, sonst Initialen.
5. Optional: Rollen (nur lesen / bearbeiten / Import-Export) aus Gruppen der IT.

Vorbereitet ist schon: jede Änderung hängt am Nutzernamen (Verlauf, Changelog), die Presence-Einträge haben ein Feld `avatar`.
