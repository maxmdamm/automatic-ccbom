# CCBOM MCP-Server

Damit KI-Assistenten (Claude Desktop, Claude Code u. a.) direkt mit CCBOM arbeiten können: Parts lesen, Regelchecks ansehen, Emissionsfaktoren suchen, Subparts anlegen und ändern.

Der Server läuft auf deinem Rechner (stdio) und spricht über die normale REST-API mit der CCBOM-Web-App. Er geht durch dieselbe Bearbeitungssperre wie die Oberfläche: Er sperrt das Part, speichert, gibt es wieder frei. Bearbeitet gerade jemand das Part, antwortet das Tool mit dem Namen und ändert nichts. Gelöscht wird über den MCP-Server nichts (keine Parts, Projekte oder Bibliothekseinträge).

## Werkzeuge

Lesen: `list_projects`, `project_overview`, `list_parts`, `get_part`, `check_project`, `plausibility_check`, `search_factors`, `get_factor`, `get_library`, `get_changelog`, `who_is_online`
Schreiben: `create_part`, `update_part`, `add_subpart`, `update_subpart`

## Installation

```bash
cd mcp_server
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
```

## Anbindung

Claude Desktop (`claude_desktop_config.json`) oder `.mcp.json` für Claude Code:

```json
{
  "mcpServers": {
    "ccbom": {
      "command": "/PFAD/zu/mcp_server/.venv/bin/python",
      "args": ["/PFAD/zu/mcp_server/ccbom_mcp.py"],
      "env": {
        "CCBOM_URL": "https://ccbom.lionsracing.de",
        "CCBOM_TOKEN": "dein-persönlicher-token"
      }
    }
  }
}
```

Claude Code: `claude mcp add ccbom -e CCBOM_URL=... -e CCBOM_TOKEN=... -- /PFAD/.venv/bin/python /PFAD/ccbom_mcp.py`

| Variable | Bedeutung |
|---|---|
| `CCBOM_URL` | Adresse der App (Standard `http://127.0.0.1:8353`) |
| `CCBOM_TOKEN` | Persönlicher API-Token, nötig wenn die App mit Team-Login (Keycloak) läuft |
| `CCBOM_USER` | Name im Verlauf, wenn die App ohne Login läuft (Standard „KI“) |
| `CCBOM_READONLY=1` | Nur Lese-Werkzeuge anbieten |

## API-Tokens auf dem Server (für die IT)

Mit Keycloak-Login steht die App hinter dem Login, ein MCP-Server kann keinen Browser-Login machen. Darum gibt es zusätzlich persönliche Tokens, in der Umgebung des Containers:

```
CCBOM_API_TOKENS="Max (KI)=<zufälliger Token, mind. 24 Zeichen>,Anna (KI)=<anderer Token>"
```

Der Name erscheint im Verlauf, in „Gerade online“ und an der Bearbeitungssperre, so ist sichtbar, dass die Änderung von der KI eines Mitglieds kam. Token erzeugen: `python3 -c "import secrets;print(secrets.token_urlsafe(32))"`. Tokens gelten nur für `/api/*` und nur, wenn `OIDC_ISSUER` gesetzt ist. Ein Token entzieht man, indem man ihn aus der Variable nimmt und den Container neu startet.

Hinweis: Ein Token hat vollen Zugriff, wie ein eingeloggtes Mitglied. Nicht in Chats oder ins Repo schreiben.
