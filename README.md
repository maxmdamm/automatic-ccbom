# automatic-ccbom
A tool to help especially smaller teams to master the Formula Student Cost & Manufacturing and score more than I did with my 35 points of 150...good luck!

> **Hinweis:** `data/factors.sqlite` (aus ecoinvent abgeleitet) ist wegen der ecoinvent-Lizenz **nicht** in diesem öffentlichen Repo. Mit eigener ecoinvent-Lizenz lässt sie sich mit `tools/build_factors.py` neu bauen (siehe unten).

---

# CCBOM-Tool · Lions Racing Team

Web-App für das Cost Event (FS Rules 2027, Abschnitt S 3): CCBOM pflegen, Kosten und CO2e rechnen, Lücken finden, Explanation File erzeugen und die drei CSVs für den Mass import der Wettbewerbs-Website exportieren.

## Starten

macOS: Doppelklick auf `start.command` (beim ersten Mal Rechtsklick → Öffnen).
Windows: Doppelklick auf `start.bat`.
Linux: `./start.sh`

Beim ersten Start richtet das Skript eine Python-Umgebung ein (braucht Python 3.9 oder neuer, Internet für die Installation). Danach öffnet sich der Browser auf http://localhost:8353.

Miniconda oder Brightway brauchst du dafür nicht. Die CO2e-Faktoren sind schon fertig berechnet in `data/factors.sqlite`.

### Für das ganze Team

Das Tool läuft auf einem Rechner, alle anderen öffnen es im Browser. Beim Start steht im Terminal die Adresse im Team-Netz, z. B. `http://192.168.1.23:8353`. Alle im selben WLAN können damit gleichzeitig arbeiten. Für dauerhaften Betrieb eignet sich ein Werkstatt-PC, ein Raspberry Pi oder ein kleiner Server im Uni-Netz.

Alle Daten liegen in `data/ccbom.sqlite`. Diese Datei regelmäßig sichern (einfach kopieren, wenn der Server aus ist).

Beim ersten Öffnen fragt das Tool nach deinem Namen. Damit wird jede Änderung im Verlauf und im Changelog zugeordnet.

### Gleichzeitig arbeiten

- **Gerade online** (Seitenleiste): wer im selben CCBOM ist und wo, z. B. „Part 353-LV-00012 · Dash Panel“ oder „bearbeitet · …“.
- An jeder Part-Zeile und oben im Part-Fenster siehst du, wer dasselbe Part offen hat.
- Speichert jemand etwas, aktualisieren sich die anderen Ansichten nach ein paar Sekunden von selbst. Während du tippst oder ein Fenster offen hast, wartet die Aktualisierung, bis du fertig bist.
- Haben zwei Leute dieselbe Zeile offen und speichern beide, fragt das Tool den Zweiten, ob er überschreiben will.

### Login mit dem Team-Account (Keycloak / OIDC)

Standardmäßig gibt es keinen Login (Namensfeld, nur für das geschlossene Team-Netz gedacht). Für den dauerhaften Betrieb schaltet ihr den Login mit **OpenID Connect** ein. Sobald `OIDC_ISSUER` gesetzt ist, braucht jede Seite und jede Schnittstelle eine Anmeldung. Name, E-Mail und Profilbild (falls im Token) kommen dann aus dem Login, das Namensfeld entfällt, und Änderungen im Verlauf laufen unter dem Account-Namen.

| Variable | Pflicht | Bedeutung |
| --- | --- | --- |
| `OIDC_ISSUER` | ja | Issuer-URL, bei Keycloak `https://<host>/realms/<realm>` |
| `OIDC_CLIENT_ID` | ja | Client ID |
| `OIDC_CLIENT_SECRET` | ja | Client Secret |
| `PUBLIC_URL` | ja | Öffentliche Adresse, z. B. `https://ccbom.lionsracing.de` |
| `SESSION_SECRET` | ja | Zufälliger String, mindestens 32 Zeichen, signiert das Login-Cookie. Stabil halten. |
| `OIDC_ALLOWED_GROUPS` | nein | Kommagetrennte Gruppen. Nur wer in mindestens einer ist, kommt rein. Leer = alle, die Keycloak akzeptiert. |
| `OIDC_GROUPS_CLAIM` | nein | Name des Gruppen-Claims, Standard `groups` |
| `OIDC_SCOPES` | nein | Standard `openid profile email` |
| `OIDC_SESSION_HOURS` | nein | Gültigkeit des Logins, Standard 12 |
| `OIDC_SSO_LOGOUT` | nein | `1` (Standard): „Abmelden“ beendet auch die Keycloak-Sitzung. `0`: nur die App-Sitzung. |

**Keycloak-Client einrichten (für die IT):**

1. Neuer Client, Typ OpenID Connect, **Client authentication an** (vertraulich), Standard Flow an.
2. Valid redirect URIs: `https://ccbom.lionsracing.de/auth/callback`. Valid post logout redirect URIs: `https://ccbom.lionsracing.de/`.
3. Für die Gruppenprüfung: im Client-Scope einen Mapper „Group Membership“ anlegen, Token Claim Name `groups`, an für ID Token, Access Token und Userinfo. Gruppen werden mit oder ohne führenden Schrägstrich verglichen (`/Team/Cost` entspricht `Team/Cost`).
4. Für das Profilbild liefert Keycloak nur dann etwas, wenn der Claim `picture` per Mapper (Attribut) ausgegeben wird. Ohne ihn zeigt die App Initialen.

Beispiel:

```bash
OIDC_ISSUER=https://sso.example.org/realms/lions OIDC_CLIENT_ID=ccbom OIDC_CLIENT_SECRET=… \
PUBLIC_URL=https://ccbom.lionsracing.de SESSION_SECRET=$(openssl rand -hex 32) \
OIDC_ALLOWED_GROUPS="Team/Cost,Team/Vorstand" .venv/bin/python -m app
```

Ein `Dockerfile` liegt bei. `data/` muss als Volume eingehängt werden (`ccbom.sqlite`, `uploads/`, `factors.sqlite`). TLS und die öffentliche Adresse übernimmt der Reverse-Proxy der IT. Die Prüfadresse für Health-Checks ist `/healthz`. Der Server muss als **ein** Prozess laufen. Rollen gibt es nicht, wer rein darf, darf alles.

### Sprache

Unten links schaltest du zwischen **DE** und **EN** um (pro Browser gespeichert). Die Umschaltung gilt für die ganze Oberfläche, die Prüfmeldungen, die automatisch erzeugten Kosten- und CO2e-Kommentare und das Explanation File. Neue Texte: Deutsch im Code schreiben und die englische Übersetzung in `frontend/js/i18n_en.js` ergänzen.

## Ablauf im Cost Event

1. **CCBOM anlegen** (Projekt-Auswahl oben links → „Neues CCBOM“). Bibliothek aus dem Vorjahr übernehmen oder mit den Beispielwerten starten.
2. **Snapshot importieren** (Import & Export). Auf der Wettbewerbs-Website im Mass import die drei CSVs herunterladen und hier hochladen.
3. **Bibliothek pflegen**: echte Stundensätze, Materialpreise, Wechselkurse. Die Beispielwerte sind nur ein Startpunkt.
4. **Parts befüllen** (CCBOM). Für jedes Part Material, Prozesse, Fastener, Tooling und Overhead mit den Rechnern anlegen. Die Make-or-Buy-Hilfe folgt dem FSG-Entscheidungsbaum.
5. **Prüfung** abarbeiten, bis keine Fehler mehr offen sind.
6. **Exportieren** und auf der Website hochladen: ZIP entpacken, alle drei Dateien zusammen hochladen, Vorschau prüfen, „Apply“.
7. **Neuen Snapshot importieren** mit „Projekt aktualisieren“, damit neue Parts ihre uid und Part-Nr. bekommen.
8. **Dokumente**: Explanation File als PDF drucken und hochladen. Nach der Abgabe das Datum eintragen, dann zeigt der Changelog alle späteren Änderungen (S 3.3.2).

## Stücklisten importieren (z. B. Platinen)

Im CCBOM oben auf **Stückliste (CSV)**: Sub-Assembly wählen (z. B. „BSPD PCB“, vorher auf der Website anlegen), CSV aus KiCad, Altium, Eagle oder einem Mouser-/DigiKey-/LCSC-Warenkorb hochladen. Die Spalten werden automatisch erkannt und lassen sich ändern. Jede Zeile wird ein Bought Part (Name = Beschreibung, Kommentar = Hersteller + MPN, Menge) mit einer „Bought Part“-Material-Zeile für den Stückpreis. DNP-Zeilen sind abgewählt. Bei einer neuen Platinen-Revision werden vorhandene Parts über Hersteller + MPN erkannt und aktualisiert.

Die Website speichert nur **25 Zeichen** Part-Name und **40 Zeichen** Kommentar (so in allen bisherigen Snapshots). Das Tool kürzt beim Import und warnt in der Prüfung.

## Gemeinsamer Overhead (Bibliothek → Overhead & Orte)

- **Orte:** Werkstatt, Lager, Fertigungspartner, Lieferanten, Event.
- **Gemeinsame Posten:** Transport (Von → Nach, km, Fahrzeug, Kosten je Fahrt, Ladung je Fahrt → € und kg CO2e je kg Part), Lagerung (Miete, Monate, Anteil, Anzahl Parts, kWh → je Part) oder eine Pauschale je Einheit.
- Im Part wählst du bei Overhead „Gemeinsamer Posten“, oder du wendest einen Posten mit **Auf Parts anwenden** auf ein ganzes System oder Assembly an (Menge = Masse aus den Material-Zeilen oder 1 je Part). Erneutes Anwenden aktualisiert statt zu verdoppeln.
- Ändert ihr einen Posten oder die Emissionsfaktoren, werden alle Zeilen neu gerechnet. Die Herleitung steht im Explanation File (Abschnitt 8).

Im Part-Fenster erklären die Symbole M, P, F, T, O per Klick, was in die Kategorie gehört.

## Diagramme

Seite **Diagramme**: Sankey (System → Assembly → Kategorie), Hot-Spot-Karte (jedes Part als Fläche, Klick öffnet es) und Heatmap (Assemblies × Kategorien), jeweils für CO2e oder Kosten, nur Pflicht-Systeme oder alle. Export als PNG (doppelte Auflösung) oder SVG für Folien und Supporting Material. Unter jedem Diagramm gibt es die Werte als Tabelle.

## Plausibilität

Prüfung → **Plausibilität** vergleicht Made Parts mit gleichem maßgeblichem Material (bzw. gleichem Prozess): Werte, die bei €/kg, CO2e/kg oder Prozesszeit je kg mehr als drei robuste Standardabweichungen vom Median abweichen, werden gelistet (mindestens 4 Vergleichsteile). Dazu die Liste der Made Parts ohne Masse. Die Masse kommt aus dem Feld **Masse Fertigteil** im Part oder aus den Material-Zeilen.

## Supporting Material & QR-Aufkleber

- Im Part unter **Bilder & Zeichnungen** und je Baugruppe über **Bilder der Baugruppe** Fotos und Zeichnungen hochladen (JPG, PNG, WebP; große Fotos werden vor dem Upload verkleinert). Gespeichert unter `data/uploads/`, beim Sichern mitkopieren.
- Dokumente → **Supporting Material** baut daraus das Supporting Material File (S 3.5) und listet Parts ohne Bild.
- Dokumente → **QR-Aufkleber**: ein Aufkleber je Baugruppe der Pflicht-Systeme, der Code führt im Team-Netz direkt zur Baugruppe. Die QR-Bibliothek kommt von cdnjs, dafür braucht der Browser beim Erzeugen einmal Internet.

## Serie & Trade-offs

Seite **Serie & Trade-offs** (S 3.1.1): Serien-Szenarien rechnen ein Part oder eine Baugruppe auf Stückzahlen hoch (Mengenrabatt, Lernkurve nach Wright, Automatisierung, Rüsten je Los, Serienwerkzeug, Verfahrenswechsel je Prozess). Trade-offs vergleichen Varianten nach Kosten, CO2e, Masse sowie € und g CO2e je eingespartem Gramm. Szenarien werden gespeichert, alle Annahmen sind sichtbar.

## Prozessketten (Bibliothek → Prozessketten)

Die FSG erwartet jeden Prozess in seinen einzelnen Schritten. 16 Standard-Ketten sind angelegt (FDM-Druck, CNC-Fräsen 3-/5-Achs, Drehen, Laser, Wasserstrahl, Abkanten, WIG-Schweißen Alu/Stahl, CFK-Prepreg, Vakuuminfusion, SMD-Bestückung, Kabelbaum, Eloxieren und Pulvern extern, Montage), jeweils von der Fertigungsvorbereitung über Rüsten, Bearbeiten, Nacharbeit und Prüfen bis zur Montage. Im Part unter Prozesse **Kette anwenden**: Kennwerte eingeben (z. B. Druckzeit, Nahtlänge), alle Schritte werden als einzelne Zeilen angelegt.

- Arbeitsschritte: Zeit × Lohnsatz. Maschinenschritte: Zeit × Maschinensatz, CO2e über Leistung × Strommix. Schweißen: CO2e aus Idemat je Meter Naht. Eloxieren/Pulvern: Menge × Preis, CO2e aus ecoinvent je m².
- Ketten sind editierbar (Schritte, Reihenfolge, Formeln mit den Eingaben, Datensätze).
- CAD-Konstruktion ist nicht enthalten (S 3.4.18), die Fertigungsvorbereitung (STL, CAM, Slicen) schon.
- Die Prüfung warnt, wenn ein Made Part nur einen einzigen Prozessschritt hat. Das Explanation File listet die verwendeten Ketten (Abschnitt 9).

## 3D-Bauteil-Heatmap (Diagramme → 3D-Modell)

Gesamtmodell als **STEP** (.stp/.step), **GLB/glTF** oder STL hochladen (bis mehrere hundert MB, gespeichert unter `data/uploads/`). Die Teile werden grün (günstig) über gelb bis rot (teuer) eingefärbt, nach Kosten oder CO2e **je Stück**, verteilt nach Rang, damit wenige teure Teile nicht alles dominieren. Grau = nicht zugeordnet, hellgrau = ohne Wert. Klick auf ein Teil zeigt Name, € je Stück, CO2e je Stück und „Zum Bauteil“. Export als PNG.

- Zuordnung automatisch über die Part-Nr. im CAD-Namen (z. B. `353-FR-00001 Pedal-1`, auch `353-ET-A0001-013P`) oder den Part-Namen. Rest per Klick zuordnen, die Zuordnung wird gespeichert.
- three.js und OpenCascade (für STEP) kommen von jsdelivr, der Browser braucht dafür Internet. STEP wird im Browser gelesen; bei sehr großen Modellen dauert das. GLB ist deutlich schneller. Tipp: nur LV und FR exportieren.

## Kostenziele (Übersicht)

Je Pflicht-System (und optional je Baugruppe) ein Ziel für Kosten und CO2e festlegen (Top-down). Die Übersicht zeigt Ziel gegen Ist aus dem CCBOM (Bottom-up) mit Ampel und einem Verlauf (Glide Path): Das Tool speichert jeden Tag einen Stand je System. Die Ziele mit ihrer Herleitung stehen im Explanation File (Abschnitt 10).

## Lohnsätze

Lohnsatz = Bruttolohn × (1 + Sozialabgaben + Schulung/Verwaltung) / produktive Zeit × (1 + Gemeinkosten). Faustregel produktive Zeit 75 % (rund 1.600 h/Jahr). Studentische Arbeit und gesponserte Teile werden zu realen Industriekosten angesetzt; die Prüfung meldet Teile, die als gesponsert, kostenlos oder übernommen markiert sind, aber 0 € haben.

## Rechner

| Rechner | Kosten | CO2e |
| --- | --- | --- |
| Material | Masse × €/kg | Masse × Faktor (ecoinvent, Ersatz Idemat) |
| Stundensatz | Zeit × Satz | Zeit × Maschinenleistung × Strommix DE |
| Datensatz | Menge × Preis | Menge × beliebiger ecoinvent-Datensatz (kg, m², kWh, tkm …) |
| Transport | Betrag | Masse × Strecke × Faktor je tkm |
| Werkzeug | Werkzeugkosten / Teile | Werkzeug-CO2e / Teile |
| Fremdwährung | Betrag × Kurs | – |

Bought Parts bekommen automatisch 0 CO2e auf der Material-Zeile (S 3.4.9, S 3.4.11). Ändert ihr einen Stundensatz oder Materialpreis in der Bibliothek, rechnet das Tool alle Zeilen neu, die ihn nutzen.

## Upload-Format

Der Export hält sich an die Regeln des Mass imports:

- Dateinamen behalten den Präfix des importierten Snapshots.
- Bestehende Zeilen behalten ihre `*_uid`. Neue Parts bekommen `NEW-<id>` als temporären Schlüssel, ihre Subparts verweisen darauf.
- Gelöschte Zeilen tragen `delete = 1` (auf der Website endgültig). Lokal kannst du ein Löschen bis zum Export zurücknehmen.
- Kosten mit Dezimalpunkt und 2 Nachkommastellen, CO2e mit 8.
- Assemblies sind nur Referenz. Neue Assemblies auf der Website anlegen und den Snapshot neu importieren.

Test mit dem FSG26-Snapshot: Import und sofortiger Export ergeben dieselben Werte in allen drei Dateien.

## CO2e-Daten

- **ecoinvent 3.9.1 cut-off** ist die Hauptquelle. `tools/build_factors.py` liest die ecoSpold02-Einheitsprozesse, baut die Technosphären-Matrix und löst sie einmal (wie Brightway). Ergebnis: Cradle-to-Gate-GWP je Referenzeinheit für alle 21.238 Aktivitäten.
- Methode: IPCC 2021 GWP100 (AR6). Biogenes CO2 = 0, CO2 aus Landnutzung zählt mit. Die Faktoren für CO2, CH4, N2O, SF6 und die gängigen F-Gase stehen im Skript.
- **Idemat 2025** ist nur Ersatz (Spalte „Carbon Footprint kgCO2e“). Die Prüfung weist auf jede Idemat-Nutzung hin.
- Kontrollwerte: Stahl niedriglegiert 2,01 · Aluminium Knetlegierung 13,94 · Strom DE Niederspannung 0,44 kg CO2e/kWh · LKW 16–32 t EURO6 0,185 kg CO2e/tkm.

Faktor-Datenbank neu bauen (nur nötig bei neuer ecoinvent- oder Idemat-Version):

```bash
python3 -m venv .venv-tools && .venv-tools/bin/pip install lxml "numpy<2" scipy openpyxl
.venv-tools/bin/python tools/build_factors.py --ecoinvent "../ecoinvent 3.9.1_cutoff_ecoSpold02" --idemat "../Ecoinvent & Idemat with Miniconda/Idemat_2025RevA6.xlsx"
```

**Lizenz:** `data/factors.sqlite` ist aus ecoinvent abgeleitet. Nur im Rahmen eurer ecoinvent-Lizenz im Team nutzen und das Tool nicht öffentlich ins Internet stellen. Idemat ist für Studierende CC BY-NC.

## Aufbau

```
app/          Python-Backend (FastAPI, SQLite)
  server.py   API
  calc.py     Formeln, Stundensätze, Prüfregeln
  csvio.py    Import/Export im Format der Website
  seed.py     Start-Bibliothek
frontend/     Oberfläche (HTML, CSS, JavaScript ohne Build-Schritt), Lions Racing Team LR27
data/         factors.sqlite (CO2e), ccbom.sqlite (eure Daten)
tools/        build_factors.py
```

## Bearbeitungssperre für Parts

Öffnet jemand ein Part, sperrt der Server es für alle anderen (ein Bearbeiter je Part). Andere sehen es nur zur Ansicht, Schreibzugriffe lehnt der Server mit HTTP 423 ab. Die Sperre hängt am Heartbeat des Browser-Tabs (4 s) und fällt nach 30 s ohne Lebenszeichen oder beim Schließen automatisch weg. Sammelaktionen (BOM-Import, Overhead zuweisen, Excel-Import) prüfen die Sperre nicht. Die Sperren liegen im Arbeitsspeicher, daher nur ein Serverprozess.

Docker: `docker-compose.example.yml` ist die Vorlage für den Betrieb. Das Image wurde gebaut und getestet (Start ohne und mit Login-Variablen, Gesundheitscheck, Datenbank im Volume). Der Container läuft als Benutzer 10001, das Datenverzeichnis auf dem Host muss ihm gehören.
