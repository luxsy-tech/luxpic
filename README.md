# LuxPic

Bildschirmbereich per Tastenkombination aufnehmen und direkt im Editor bearbeiten –
ähnlich zu Snagit, als leichte Desktop-App mit **Tauri 2** (Rust-Backend + React-Frontend).

## Funktionsweise

1. **Strg + Shift + A** drücken (global, funktioniert in jedem Programm – der
   Hotkey ist frei konfigurierbar, siehe unten)
   → Bildschirm wird abgedunkelt, Auswahl-Crosshair erscheint.
2. Bereich aufziehen und loslassen → die Auswahl bleibt stehen und lässt sich
   noch ändern: **innen ziehen** verschiebt den Rahmen, die **acht Griffpunkte**
   (Ecken und Ränder) ändern die Größe. Erst **Doppelklick**, **Enter** oder der
   **„Aufnehmen“**-Button startet die Aufnahme (funktioniert über mehrere
   Monitore, auch bei Systemskalierung ≠ 100 %). Mit **Esc** bricht man ab.
   - **„Scrollbild"** (neben „Aufnehmen"): Der markierte Bereich wird mehrfach
     fotografiert, **während du selbst scrollst** – die Bilder werden zu
     **einem langen Screenshot** zusammengesetzt (z.B. ganze Chats, Artikel
     oder Dialoge, die nicht auf einen Bildschirm passen). Ablauf: Bereich
     aufziehen → „Scrollbild" → die Aufnahme startet; **der Bereich bleibt
     dabei sichtbar** (Rahmen und Abdunklung), deine Maus geht hindurch und
     du scrollst ganz normal weiter. **Beenden tust du selbst:**
     **Enter** oder nochmal **Hotkey** = Ergebnis übernehmen und im Editor
     öffnen, **Esc** = verwerfen. Die Aufnahme läuft unbegrenzt weiter, bis
     du sie beendest (Sicherheitsgrenzen: 600 Schritte bzw. 30.000 px
     Höhe). Liegt kein scrollbarer Inhalt unter der Region, entsteht – wenn
     du sofort beendest – ein normales Einzelfoto.
3. Der Editor öffnet sich automatisch mit dem Screenshot.

Zusätzlich startbar über den Button **„Neue Aufnahme“** im Editor oder das
Tray-Symbol (Rechtsklick → *Neue Aufnahme*).

## Hotkey ändern

Zahnrad-Symbol in der Toolbar → **Einstellungen** → *Ändern* klicken und die
neue Taste bzw. Kombination drücken. Regeln:

- Möglich ist **jede beliebige Einzeltaste** (z. B. F8, Druck) oder eine
  Kombination mit **Strg**, **Alt**, **Shift** bzw. der Windows-Taste
- Einzelne Eingabetasten wie Buchstaben, Ziffern oder Leertaste sind erlaubt,
  werden dann aber in **allen** Programmen blockiert und lassen sich nicht mehr
  tippen – der Dialog warnt entsprechend orange; Kombinationen mit einem
  Modifier sind deshalb empfehlenswert
- `Esc` bricht die Aufnahme ab bzw. schließt den Dialog
- Belegte oder ungültige Kombinationen werden abgelehnt – der alte Hotkey
  bleibt dann aktiv
- Die Auswahl wird gespeichert (`%APPDATA%\com.luxpic.desktop\settings.json`)
  und bei Programmstart automatisch registriert; ist sie inzwischen durch ein
  anderes Programm belegt, fällt LuxPic auf **Strg + Shift + A** zurück
- *Standard* setzt die Tastenkombination zurück

## Verlauf, Vorschauen und Zusammenführen

Jedes Screenshot landet automatisch im Verlauf der laufenden Sitzung:

- **Vorschau-Leiste unten**: Thumbnails aller Aufnahmen mit Zeitstempel –
  Klick auf eine Vorschau wechselt sofort zu diesem Bild; das aktuelle ist
  orange umrandet
- **Navigation**: ◀ ▶ in der Toolbar oder per Tastatur **Alt + ←** /
  **Alt + →**
- **Dropdown** („2/3 ▾"): Liste mit Zeitstempel, Abmessungen und
  „aktuell"-Markierung
- **Zusammenführen**: im Dropdown per Checkbox Bilder auswählen (standardmäßig
  alle), Richtung **senkrecht/waagerecht** wählen, auf *Zusammenführen* klicken
  – es entsteht ein neues Bild als eigener Verlaufseintrag, die Originale
  bleiben erhalten
- Jeder Eintrag besitzt **eigene Annotationen und ein eigenes Undo-Protokoll**
  (auch beim Hin- und Herspringen)
- **Dauerhaft gespeichert**: Jedes Capture landet automatisch in
  `C:\Users\<Benutzer>\Pictures\LuxPic` (Ordner wird beim ersten Capture
  angelegt); auch Zusammenführungen werden dort abgelegt
- **Nach Neustart**: LuxPic lädt die 12 neuesten Bilder aus diesem Ordner
  chronologisch wieder in den Verlauf – die komplette History bleibt in dem
  Ordner, weitere Bilder sind über *Öffnen …* zugänglich
- Annotationen und Undo-Stände gelten pro Sitzung; endgültige Ergebnisse mit
  Strg+S dauerhaft speichern
- In der Leiste bleiben maximal 12 Einträge (beim nächsten Capture wird der
  älteste verworfen – die Datei bleibt erhalten)

## Autostart

Unter **Einstellungen → Autostart** kann LuxPic bei der Windows-Anmeldung
mitstarten:

- Umschalter im Dialog – kein Adminrechte nötig (Registry-Schlüssel
  `HKCU\...\CurrentVersion\Run`, Wert `LuxPic`)
- Aktiviert startet LuxPic **ohne Fenster** im Hintergrund (nur Tray + Hotkey
  `Entf` bzw. dein gesetzter Hotkey ist sofort bereit); das Fenster öffnet
  sich wie gewohnt nach der ersten Aufnahme oder über das Tray-Symbol
- Der registrierte Pfad zeigt auf die laufende EXE und wird beim erneuten
  Aktualisieren aktualisiert (nach `npm run tauri build` also auf die
  installierte Version umstellen, indem man den Schalter einmal aus- und
  wieder einschaltet)
- Deaktivieren = Schalter aus; der Eintrag wird komplett entfernt

## Auto-Update (GitHub Releases)

LuxPic prüft beim Start automatisch GitHub Releases, lädt gefundene Updates
**im Hintergrund** herunter (Signaturprüfung beim Download) und installiert
nach Klick auf **Jetzt installieren** – die App startet danach automatisch
neu. Genau so, wie es auch Luxbox handhabt.

**Feed ab Werk:**

```
https://github.com/luxsy-tech/luxpic/releases/latest/download/update.json
```

Eine eigene URL unter Einstellungen → Auto-Update überschreibt den Standard
(leeres Feld = wieder GitHub). Gleiche/ältere Versionen werden ignoriert
(kein Downgrade).

**Repository einmalig einrichten:**

1. Auf GitHub das **öffentliche** Repository `luxsy-tech/luxpic` anlegen
   (Feed-URLs sind ohne Anmeldung abrufbar – das Repo muss öffentlich sein)
2. Projekt hochladen (die privaten Schlüssel in `src-tauri/keys/` sind per
   `.gitignore` ausgeschlossen):
   ```powershell
   git init
   git add .
   git commit -m "LuxPic"
   git remote add origin https://github.com/luxsy-tech/luxpic.git
   git push -u origin main
   ```
3. Repository-Secret anlegen (Settings → Secrets and variables → Actions →
   *New repository secret*):
   - **Name:** `TAURI_SIGNING_PRIVATE_KEY`
   - **Wert:** Inhalt der Datei `src-tauri/keys/luxpic-private.key`

**Ein Update veröffentlichen:**

1. Version in `src-tauri/tauri.conf.json` **und** `package.json` erhöhen
2. Tag pushen:
   ```powershell
   git commit -am "Release 0.2.0"
   git tag v0.2.0
   git push origin main v0.2.0
   ```
3. Der Workflow (`.github/workflows/release.yml`, aufgebaut wie der
   Luxbox-Release-Workflow) baut den signierten NSIS-Installer, erzeugt
   `update.json` und legt das Release mit Installer + `.sig` + Manifest an
4. Fertig – LuxPic meldet das Update beim nächsten Start von selbst

**Lokal bauen (ohne GitHub):**

```powershell
powershell -File scripts/build-release.ps1 0.2.0 "https://mein-server/luxpic" "Neuigkeiten …"
```

erzeugt `update-feed/` (Installer + `.sig` + `update.json`) für einen
beliebigen eigenen Server.

**Sicherheit:**

- Jedes Paket wird mit dem privaten Schlüssel signiert; LuxPic prüft die
  Signatur mit dem eingebetteten öffentlichen Schlüssel
  (`tauri.conf.json` → `plugins.updater.pubkey`), **bevor** installiert wird
- Privater Schlüssel: `src-tauri/keys/luxpic-private.key` – niemals committen
  (liegt in `.gitignore`), im Secret nur den Dateiinhalt speichern
- Solange es das Repository noch nicht gibt, erscheint beim Start nur eine
  stillen Meldung im Log (kein Dialog) – angeboten wird erst, was es wirklich
  gibt

## Download (Pakete)

Fertige Installer für Version **1.0.0** liegen im Ordner [`packages/`](packages/)
und im GitHub-Release [v1.0.0](https://github.com/luxsy-tech/luxpic/releases/tag/v1.0.0):

| Plattform | Datei |
| --- | --- |
| Windows | `LuxPic_1.0.0_x64-setup.exe` (NSIS) oder `LuxPic_1.0.0_x64_en-US.msi` |
| Linux | `LuxPic_1.0.0_amd64.AppImage`, `LuxPic_1.0.0_amd64.deb` oder `LuxPic-1.0.0-1.x86_64.rpm` |
| macOS | `LuxPic_1.0.0_x64.dmg` (Intel; Apple Silicon via Rosetta) |

Jede Installerdatei besitzt eine `.sig`-Signatur (die der Updater vor der
Installation prüft); `update.json` ist der Update-Feed. Der Ordner `packages/`
wird bei jedem Release-Tag frisch aus dem Workflow aktualisiert.

## Editor-Werkzeuge

| Werkzeug | Taste | Beschreibung |
| --- | --- | --- |
| Auswählen | V | Klicken = auswählen, Ziehen = verschieben (auch über den Bildrand hinaus – das Bild wächst automatisch, neue Flächen sind transparent), **Griffpunkte = skalieren** (Bilder proportionsgetreu), Entf = löschen, Doppelklick = Text bearbeiten |
| Pfeil | A | Pfeil von Start zur Spitze |
| Freihand | P | Freihand zeichnen |
| Linie | L | Gerade Linie |
| Rechteck | R | Kontur-Rechteck |
| Ellipse | O | Kontur-Ellipse |
| Hervorheben | H | translucente Markierung (Farbe wählbar) |
| Text | T | Textfeld klicken, Enter = fertig, Shift+Enter = Zeilenumbruch |
| Nummerierung | N | Markierung mit automatisch weiterzählender Nummer |
| Unschärfe | B | Bereich unscharf machen (Stärke regelbar) |
| Schwärzen | S | Bereich vollständig abdecken |
| Zuschneiden | C | Ausschnitt ziehen, Enter anwenden, Esc abbrechen |

**Weitere Tasten:** Strg+Z Rückgängig · Strg+Y Wiederholen · Strg+C Kopieren
(in die Zwischenablage) · **Strg+V** fragt, wie ein Bild aus der Zwischenablage
eingefügt wird: *Übereinander* (verschiebbares Objekt, mit Griffpunkten
skalierbar), *Unten anfügen* oder *Oben anfügen* (das Bild wächst, der
bisherige Inhalt und alle Annotationen wandern dabei korrekt mit) ·
Strg+Shift+V als neues Bild im Verlauf · Strg+S Speichern (PNG oder JPEG).

**Zoom:** Mausrad über dem Bild zoomt, in der Statusleiste gibt es
− / Prozent (zurück auf „Anpassen") / +. Ist eine Auswahl aktiv, ändern die
Layer-Knöpte in der Toolbar deren **Reihenfolge** („Auswahl nach vorn /
hinten") – so lässt sich bei überlappenden Objekten bestimmen, was oben
liegt.

**Freies Verschieben:** Objekte (auch eingefügte Bilder) lassen sich beliebig
über den Bildrand hinausziehen bzw. dort hin skalieren. Das Dokument wächst
dann automatisch: nach rechts/unten entsteht neuer Raum, der außerhalb der
Originalaufnahme **transparent** bleibt (PNG behält die Transparenz, JPEG
wird mit weißem Grund gefüllt); nach links/oben wandert der Ursprung des
Bildes und alle Annotationen rücken mit. Einmaliges Strg+Z stellt den
Zustand vorher wieder her.

Farben, Linienstärken und Schriftgrößen wirken auch auf ein bereits
ausgewähltes Objekt (im Werkzeug „Auswählen“).

## Entwicklung voraussetzungen

- **Node.js** ≥ 20 und npm
- **Rust** (rustup) mit dem MSVC-Toolchain
- **Visual Studio Build Tools 2022** mit Komponente
  *„MSVC-v143 – VS C++ x64/x86-Compiler“* (Workload „Desktop-Entwicklung mit C++“)
- **WebView2-Runtime** (unter Windows 10/11 meist vorinstalliert)

## Starten

```powershell
npm install          # Frontend-Abhängigkeiten
npm run tauri dev    # Entwicklungsversion (Hot-Reload)
```

## Bauen

```powershell
npm run tauri build  # erzeugt das Installationspaket unter src-tauri/target/release/
```

## Projektstruktur

```
src/                    Frontend (React + TypeScript)
  main.tsx              Fenster-Auswahl (Editor vs. Overlay)
  editor/               Editor: Canvas, Werkzeuge, History, Rendern
  overlay/              Auswahl-Overlay für die Bildschirmaufnahme
  api.ts                Typisierte Brücke zu den Rust-Kommandos
src-tauri/
  src/lib.rs            Anwendung: Hotkey, Tray, Overlay-Steuerung
  src/capture.rs        Monitor-Ermittlung und Bereichs-Aufnahme (xcap)
  src/commands.rs       IPC-Kommandos (speichern, kopieren, Dialoge …)
  tauri.conf.json       Fenster-Konfiguration (main + overlay)
  icons/icon.svg         Icon-Quelle (Low-Poly-Kamera im Luxbox-Theme)
scripts/
  make-icons.ps1        Alle Icon-Dateien aus icon.svg erzeugen
  build-release.ps1     Signierten Release-Build + update-feed/ erzeugen
  make-update-manifest.mjs  Update-Manifest für den GitHub-Feed erzeugen
```

## Technik-Hinweise

- Die Aufnahme verwendet **xcap** (physische Pixel). Vor dem Start wird
  Per-Monitor-V2-DPI-Awareness gesetzt, damit Koordinaten bei Systemskalierung
  korrekt bleiben.
- Das Overlay ist ein transparentes Vollbildfenster; erst **nach** der Auswahl
  wird es ausgeblendet und der Bereich aufgezeichnet – die eigene Abdunklung
  landet nie im Bild.
- Screenshots liegen dauerhaft unter `%USERPROFILE%\Pictures\LuxPic` und
  werden nie automatisch gelöscht (nur das alte Temp-Verzeichnis
  `%APPDATA%\com.luxpic.desktop\captures\` wird nach 48 Stunden geleert).
- Schließt der Editor, bleibt LuxPic im Tray aktiv (Menü: *Beenden*).
