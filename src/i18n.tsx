//! Mehrsprachigkeit: Deutsch, Englisch, Spanisch.
//!
//! Alle Oberflächentexte liegen als Schlüssel vor; die Typen der Übersetzung
//! sind so angelegt, dass jede Sprache JEDEN Schlüssel haben muss (fehlt
//! einer, meldet TypeScript einen Fehler). `t()` liest die aktuell gewählte
//! Sprache; `useT()` sorgt zusätzlich dafür, dass Komponenten bei einem
//! Sprachwechsel neu zeichnen.
//!
//! `tNodes()` übersetzt Texte mit eingebetteten `<kbd>`-Marken und gibt
//! echte React-Knoten zurück (für Tastaturhinweise).

import { useEffect, useReducer, type ReactNode } from "react";
import { emit, listen } from "@tauri-apps/api/event";

export type Lang = "de" | "en" | "es";

export const LANG_NAMES: Record<Lang, string> = {
  de: "Deutsch",
  en: "English",
  es: "Español",
};

/** Sprachkennzeichen für Datum/Zeit-Anzeigen. */
const LOCALES: Record<Lang, string> = {
  de: "de-DE",
  en: "en-GB",
  es: "es-ES",
};

/** Aus der Systemsprache eine unterstützte Sprache ableiten. */
export function detectLang(locale: string): Lang {
  const l = locale.toLowerCase();
  if (l.startsWith("en")) return "en";
  if (l.startsWith("es")) return "es";
  return "de";
}

const STORAGE_KEY = "luxpic.lang";
const LANG_EVENT = "lang:changed";

let current: Lang = "de";
const listeners = new Set<() => void>();
let syncStarted = false;

/** Aus dem lokalen Speicher (oder der Systemsprache) übernehmen. */
function applyStored(): boolean {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(STORAGE_KEY);
  } catch {
    /* z. B. blockierter Speicher */
  }
  const next =
    stored === "de" || stored === "en" || stored === "es"
      ? stored
      : detectLang(typeof navigator === "undefined" ? "de" : navigator.language || "de");
  if (next !== current) {
    current = next;
    return true;
  }
  return false;
}

/** Sprachwahl aus dem lokalen Speicher übernehmen – beim Start jedes Fensters. */
export function initLang(): void {
  if (applyStored()) {
    listeners.forEach((l) => l());
  }
  if (syncStarted) return;
  syncStarted = true;
  // Der Auswahl-Overlay ist ein EIGENES Fenster: Sprachwechsel aus dem
  // Editor per Ereignis weitergeben, damit beide Fenster nachziehen.
  try {
    listen<string>(LANG_EVENT, (e) => {
      const l = e.payload;
      if ((l === "de" || l === "en" || l === "es") && l !== current) {
        current = l;
        listeners.forEach((fn) => fn());
      }
    })
      .then(() => undefined)
      .catch(() => undefined);
  } catch {
    /* ohne Tauri (Tests) gibt es keinen Ereignis-Kanal */
  }
}

/** Erneut aus dem Speicher lesen – z. B. wenn das Overlay sichtbar wird. */
export function refreshLang(): void {
  if (applyStored()) {
    listeners.forEach((l) => l());
  }
}

export function getLang(): Lang {
  return current;
}

export function setLang(lang: Lang): void {
  if (lang === current) return;
  current = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* egal */
  }
  listeners.forEach((l) => l());
  broadcast(lang);
}

export function subscribeLang(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Auf Automatik zurücksetzen: gespeicherte Wahl löschen, Systemwert nutzen. */
export function resetLang(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* egal */
  }
  initLang();
  listeners.forEach((l) => l());
  broadcast(current);
}

/** Sprachwechsel an alle Fenster melden (Editor ⇄ Auswahl-Overlay). */
function broadcast(lang: Lang): void {
  try {
    void emit(LANG_EVENT, lang)?.catch?.(() => undefined);
  } catch {
    /* ohne Tauri (Tests) gibt es keinen Ereignis-Kanal */
  }
}

/** BCP-47-Tag für Datum/Zeit (z. B. "de-DE"). */
export function localeTag(): string {
  return LOCALES[current];
}

/* ------------------------------------------------------------------ */
/* Wörterbuch                                                          */
/* ------------------------------------------------------------------ */

type Triplet = { de: string; en: string; es: string };

const strings = {
  /* ------------------------------ Allgemein ----------------------- */
  "common.cancel": { de: "Abbrechen", en: "Cancel", es: "Cancelar" },
  "common.close": { de: "Schließen", en: "Close", es: "Cerrar" },
  "common.copy": { de: "Kopieren", en: "Copy", es: "Copiar" },
  "common.save": { de: "Speichern", en: "Save", es: "Guardar" },
  "common.open": { de: "Öffnen", en: "Open", es: "Abrir" },
  "common.apply": { de: "Anwenden", en: "Apply", es: "Aplicar" },
  "common.frames": { de: "{n} Frames", en: "{n} frames", es: "{n} fotogramas" },
  "common.screenshots": {
    de: "{n} Screenshots",
    en: "{n} screenshots",
    es: "{n} capturas",
  },

  /* ------------------------------ Auswahl-Overlay ----------------- */
  "ov.accept": { de: "Aufnehmen", en: "Capture", es: "Capturar" },
  "ov.scroll": { de: "Scrollbild", en: "Scrolling", es: "Con desplazamiento" },
  "ov.video": { de: "Video", en: "Video", es: "Vídeo" },
  "ov.scrollTitle": {
    de: "Bereich mehrfach fotografieren, während du selbst scrollst – wird zu einem langen Bild zusammengesetzt",
    en: "Take multiple shots while you scroll – stitched into one long image",
    es: "Toma varias capturas mientras te desplazas – se combinan en una imagen larga",
  },
  "ov.videoTitle": {
    de: "Bereich als Video aufnehmen (30 fps, mit Mauszeiger) – Enter oder Hotkey beendet die Aufnahme",
    en: "Record the area as video (30 fps, with mouse cursor) – Enter or hotkey stops the recording",
    es: "Graba el área como vídeo (30 fps, con el cursor) – Intro o tecla detiene la grabación",
  },
  "ov.busySingle": { de: "Wird aufgenommen …", en: "Capturing …", es: "Capturando …" },
  "ov.busyScroll": {
    de: "Scrollbild – jetzt selbst scrollen …",
    en: "Scrolling capture – scroll now …",
    es: "Captura con desplazamiento: desplázate ahora …",
  },
  "ov.busyVideo": {
    de: "Video wird aufgenommen … Enter/Hotkey = beenden",
    en: "Recording video … Enter/hotkey = stop",
    es: "Grabando vídeo … Intro/tecla = detener",
  },
  "ov.hintDraw": {
    de: "Bereich aufziehen und loslassen zum Festlegen · <kbd>Esc</kbd> bricht ab",
    en: "Drag an area and release to set it · <kbd>Esc</kbd> cancels",
    es: "Arrastra un área y suéltala para fijarla · <kbd>Esc</kbd> cancela",
  },
  "ov.hintSel": {
    de: "Innen ziehen = verschieben · Griffpunkte = Größe · <kbd>Doppelklick</kbd> oder <kbd>Enter</kbd> = aufnehmen",
    en: "Drag inside = move · Handles = resize · <kbd>Double-click</kbd> or <kbd>Enter</kbd> = capture",
    es: "Arrastrar dentro = mover · Tiradores = tamaño · <kbd>Doble clic</kbd> o <kbd>Intro</kbd> = capturar",
  },
  "ov.hintScroll": {
    de: "Selbst scrollen – <kbd>Enter</kbd> oder nochmal <kbd>Hotkey</kbd> = fertig · <kbd>Esc</kbd> = verwerfen",
    en: "Scroll yourself – <kbd>Enter</kbd> or <kbd>Hotkey</kbd> again = done · <kbd>Esc</kbd> = discard",
    es: "Desplázate tú mismo – <kbd>Intro</kbd> o <kbd>Tecla</kbd> otra vez = listo · <kbd>Esc</kbd> = descartar",
  },
  "ov.hintVideo": {
    de: "Video aufnehmen – <kbd>Enter</kbd> oder nochmal <kbd>Hotkey</kbd> = beenden · <kbd>Esc</kbd> = verwerfen",
    en: "Recording video – <kbd>Enter</kbd> or <kbd>Hotkey</kbd> again = stop · <kbd>Esc</kbd> = discard",
    es: "Grabando vídeo – <kbd>Intro</kbd> o <kbd>Tecla</kbd> otra vez = detener · <kbd>Esc</kbd> = descartar",
  },
  "ov.errClose": {
    de: " – Esc zum Schließen, erneut versuchen",
    en: " – Esc to close, try again",
    es: " – Esc para cerrar, reintentar",
  },
  "ov.px": { de: "{w} × {h} px", en: "{w} × {h} px", es: "{w} × {h} px" },

  /* ------------------------------ Editor -------------------------- */
  "ed.tagline": {
    de: "Bildschirmbereich aufnehmen und direkt bearbeiten.",
    en: "Capture a screen area and edit it right away.",
    es: "Captura un área de pantalla y edítala al instante.",
  },
  "ed.capture": { de: "Screenshot aufnehmen", en: "Take screenshot", es: "Tomar captura" },
  "ed.openImage": { de: "Bild öffnen …", en: "Open image …", es: "Abrir imagen …" },
  "ed.ready": { de: "Bereit", en: "Ready", es: "Listo" },
  "ed.hotkeyNote": { de: "Neue Aufnahme", en: "New capture", es: "Nueva captura" },
  "ed.textPlaceholder": {
    de: "Text eingeben …",
    en: "Type text …",
    es: "Escribir texto …",
  },
  "ed.historyLoaded": {
    de: "Verlauf geladen: {n} Screenshots",
    en: "History loaded: {n} screenshots",
    es: "Historial cargado: {n} capturas",
  },
  "ed.updateAvailable": {
    de: "Update verfügbar: Version {v}",
    en: "Update available: version {v}",
    es: "Actualización disponible: versión {v}",
  },
  "ed.screenshotLoaded": {
    de: "Screenshot geladen ({w} × {h})",
    en: "Screenshot loaded ({w} × {h})",
    es: "Captura cargada ({w} × {h})",
  },
  "ed.screenshotFailed": {
    de: "Screenshot konnte nicht geladen werden.",
    en: "The screenshot could not be loaded.",
    es: "No se pudo cargar la captura.",
  },
  "ed.videoSaved": {
    de: "Video gespeichert: {name}",
    en: "Video saved: {name}",
    es: "Vídeo guardado: {name}",
  },
  "ed.cropped": { de: "Zugeschnitten: {w} × {h} px", en: "Cropped: {w} × {h} px", es: "Recortado: {w} × {h} px" },
  "ed.combined": {
    de: "Kombination erstellt: {w} × {h} px aus {n} Screenshots",
    en: "Combination created: {w} × {h} px from {n} screenshots",
    es: "Combinación creada: {w} × {h} px de {n} capturas",
  },
  "ed.combineFailed": {
    de: "Kombination konnte nicht im Verlauf gespeichert werden: {e}",
    en: "The combination could not be saved to history: {e}",
    es: "No se pudo guardar la combinación en el historial: {e}",
  },
  "ed.pasted": {
    de: "Aus der Zwischenablage eingefügt ({w} × {h})",
    en: "Pasted from clipboard ({w} × {h})",
    es: "Pegado desde el portapapeles ({w} × {h})",
  },
  "ed.pasteFailed": {
    de: "Das Bild aus der Zwischenablage konnte nicht geladen werden.",
    en: "The clipboard image could not be loaded.",
    es: "No se pudo cargar la imagen del portapapeles.",
  },
  "ed.pastedBelow": {
    de: "Unten eingefügt ({w} × {h} px) – Strg+Z macht rückgängig",
    en: "Appended below ({w} × {h} px) – Ctrl+Z undoes",
    es: "Añadido abajo ({w} × {h} px) – Ctrl+Z deshace",
  },
  "ed.pastedAbove": {
    de: "Oben eingefügt ({w} × {h} px) – Strg+Z macht rückgängig",
    en: "Prepended above ({w} × {h} px) – Ctrl+Z undoes",
    es: "Añadido arriba ({w} × {h} px) – Ctrl+Z deshace",
  },
  "ed.inserted": {
    de: "Bild eingefügt – jetzt mit der Maus verschieben",
    en: "Image inserted – move it with the mouse now",
    es: "Imagen insertada – muévela con el ratón",
  },
  "ed.insertedScaled": {
    de: "Bild eingefügt (verkleinert) – jetzt mit der Maus verschieben",
    en: "Image inserted (scaled down) – move it with the mouse now",
    es: "Imagen insertada (reducida) – muévela con el ratón",
  },
  "ed.copied": {
    de: "In die Zwischenablage kopiert",
    en: "Copied to clipboard",
    es: "Copiado al portapapeles",
  },
  "ed.noClipboardImage": {
    de: "Die Zwischenablage enthält kein Bild.",
    en: "The clipboard does not contain an image.",
    es: "El portapapeles no contiene ninguna imagen.",
  },
  "ed.clipboardFailed": {
    de: "Das Bild aus der Zwischenablage konnte nicht geladen werden.",
    en: "The clipboard image could not be loaded.",
    es: "No se pudo cargar la imagen del portapapeles.",
  },
  "ed.opened": { de: "Bild geöffnet", en: "Image opened", es: "Imagen abierta" },
  "ed.openFailed": {
    de: "Das Bild konnte nicht geladen werden.",
    en: "The image could not be loaded.",
    es: "No se pudo cargar la imagen.",
  },
  "ed.saved": { de: "Gespeichert: {name}", en: "Saved: {name}", es: "Guardado: {name}" },
  "ed.hotkeyChanged": {
    de: "Hotkey geändert: {accel}",
    en: "Hotkey changed: {accel}",
    es: "Tecla rápida cambiada: {accel}",
  },
  "ed.zoom": { de: "Zoom", en: "Zoom", es: "Zoom" },
  "ed.zoomOut": {
    de: "Kleiner (Mausrad über dem Bild)",
    en: "Smaller (mouse wheel over the image)",
    es: "Más pequeño (rueda sobre la imagen)",
  },
  "ed.zoomReset": { de: "Auf Anpassen zurücksetzen", en: "Reset to fit", es: "Ajustar a la ventana" },
  "ed.zoomIn": {
    de: "Größer (Mausrad über dem Bild)",
    en: "Larger (mouse wheel over the image)",
    es: "Más grande (rueda sobre la imagen)",
  },
  "ed.statusVideo": { de: "Video · {name}", en: "Video · {name}", es: "Vídeo · {name}" },
  "ed.comboPrefix": { de: "Kombi {time}", en: "Combo {time}", es: "Combo {time}" },
  "ed.comboLabel": {
    de: "Kombination ({n})",
    en: "Combination ({n})",
    es: "Combinación ({n})",
  },
  "ed.currentMark": { de: " · aktuell", en: " · current", es: " · actual" },
  "ed.trayHint": {
    de: "Nach dem Schließen des Editors läuft LuxPic im Tray weiter – der Hotkey bleibt aktiv.",
    en: "When you close the editor, LuxPic keeps running in the tray – the hotkey stays active.",
    es: "Al cerrar el editor, LuxPic sigue en la bandeja – la tecla rápida sigue activa.",
  },
  "ed.statusVideoMeta": {
    de: "{w} × {h} px · {n} Frames",
    en: "{w} × {h} px · {n} frames",
    es: "{w} × {h} px · {n} fotogramas",
  },

  /* ------------------------------ Werkzeuge ----------------------- */
  "tool.select": { de: "Auswählen", en: "Select", es: "Seleccionar" },
  "tool.arrow": { de: "Pfeil", en: "Arrow", es: "Flecha" },
  "tool.pen": { de: "Freihand", en: "Pen", es: "Lápiz" },
  "tool.line": { de: "Linie", en: "Line", es: "Línea" },
  "tool.rect": { de: "Rechteck", en: "Rectangle", es: "Rectángulo" },
  "tool.ellipse": { de: "Ellipse", en: "Ellipse", es: "Elipse" },
  "tool.highlight": { de: "Hervorheben", en: "Highlight", es: "Resaltar" },
  "tool.text": { de: "Text", en: "Text", es: "Texto" },
  "tool.marker": { de: "Nummerierung", en: "Marker", es: "Numeración" },
  "tool.blur": { de: "Unschärfe", en: "Blur", es: "Desenfoque" },
  "tool.blackout": { de: "Schwärzen", en: "Blackout", es: "Ocultar" },
  "tool.crop": { de: "Zuschneiden", en: "Crop", es: "Recortar" },
  "toolHint.select": {
    de: "Klicken: auswählen · Ziehen: verschieben · Entf/Rücktaste: löschen · Doppelklick: Text bearbeiten",
    en: "Click: select · Drag: move · Del/Backspace: delete · Double-click: edit text",
    es: "Clic: seleccionar · Arrastrar: mover · Supr/Retroceso: borrar · Doble clic: editar texto",
  },
  "toolHint.arrow": {
    de: "Ziehen: Pfeil von Start zur Spitze",
    en: "Drag: arrow from start to tip",
    es: "Arrastrar: flecha desde el inicio hasta la punta",
  },
  "toolHint.pen": {
    de: "Ziehen: freihand zeichnen",
    en: "Drag: draw freehand",
    es: "Arrastrar: dibujar a mano alzada",
  },
  "toolHint.line": {
    de: "Ziehen: Linie zeichnen",
    en: "Drag: draw a line",
    es: "Arrastrar: dibujar una línea",
  },
  "toolHint.rect": {
    de: "Ziehen: Rechteck zeichnen",
    en: "Drag: draw a rectangle",
    es: "Arrastrar: dibujar un rectángulo",
  },
  "toolHint.ellipse": {
    de: "Ziehen: Ellipse zeichnen",
    en: "Drag: draw an ellipse",
    es: "Arrastrar: dibujar una elipse",
  },
  "toolHint.highlight": {
    de: "Ziehen: Textbereich hervorheben",
    en: "Drag: highlight a text area",
    es: "Arrastrar: resaltar un área de texto",
  },
  "toolHint.text": {
    de: "Klicken: Text einfügen",
    en: "Click: insert text",
    es: "Clic: insertar texto",
  },
  "toolHint.marker": {
    de: "Klicken: nummerierte Markierung setzen",
    en: "Click: place a numbered marker",
    es: "Clic: colocar un marcador numerado",
  },
  "toolHint.blur": {
    de: "Ziehen: Bereich unscharf machen",
    en: "Drag: blur an area",
    es: "Arrastrar: desenfocar un área",
  },
  "toolHint.blackout": {
    de: "Ziehen: Bereich schwärzen",
    en: "Drag: black out an area",
    es: "Arrastrar: ocultar un área",
  },
  "toolHint.crop": {
    de: "Ziehen: Ausschnitt wählen · Enter anwenden · Esc abbrechen",
    en: "Drag: choose a crop · Enter to apply · Esc to cancel",
    es: "Arrastrar: elegir recorte · Intro para aplicar · Esc para cancelar",
  },

  /* ------------------------------ Toolbar ------------------------- */
  "tb.cropSelect": { de: "Ausschnitt wählen", en: "Choose crop", es: "Elegir recorte" },
  "tb.fontSize": { de: "Schriftgröße", en: "Font size", es: "Tamaño de fuente" },
  "tb.colorSwatch": { de: "Farbe {color}", en: "Color {color}", es: "Color {color}" },
  "tb.selectForCombine": {
    de: "{name} für Zusammenführung auswählen",
    en: "Select {name} for combining",
    es: "Seleccionar {name} para combinar",
  },
  "tb.combineVertical": { de: "↕ Senkrecht", en: "↕ Vertical", es: "↕ Vertical" },
  "tb.combineHorizontal": { de: "↔ Waagerecht", en: "↔ Horizontal", es: "↔ Horizontal" },
  "tb.combineRun": {
    de: "Zusammenführen ({n})",
    en: "Combine ({n})",
    es: "Combinar ({n})",
  },
  "tb.apply": { de: "Anwenden (Enter)", en: "Apply (Enter)", es: "Aplicar (Intro)" },
  "tb.cancel": { de: "Abbrechen (Esc)", en: "Cancel (Esc)", es: "Cancelar (Esc)" },
  "tb.customColor": { de: "Eigene Farbe", en: "Custom color", es: "Color personalizado" },
  "tb.lineWidth": { de: "Linienstärke", en: "Line width", es: "Grosor de línea" },
  "tb.raise": { de: "Auswahl nach vorn", en: "Bring selection forward", es: "Traer selección al frente" },
  "tb.lower": { de: "Auswahl nach hinten", en: "Send selection backward", es: "Enviar selección atrás" },
  "tb.prev": { de: "Vorheriges Bild (Alt + ←)", en: "Previous image (Alt + ←)", es: "Imagen anterior (Alt + ←)" },
  "tb.prevLabel": { de: "Vorheriges Bild", en: "Previous image", es: "Imagen anterior" },
  "tb.history": { de: "Screenshot-Verlauf", en: "Screenshot history", es: "Historial de capturas" },
  "tb.next": { de: "Nächstes Bild (Alt + →)", en: "Next image (Alt + →)", es: "Imagen siguiente (Alt + →)" },
  "tb.nextLabel": { de: "Nächstes Bild", en: "Next image", es: "Imagen siguiente" },
  "tb.combine": {
    de: "Richtung der Zusammenführung wechseln",
    en: "Switch combine direction",
    es: "Cambiar dirección de combinación",
  },
  "tb.undo": { de: "Rückgängig (Strg+Z)", en: "Undo (Ctrl+Z)", es: "Deshacer (Ctrl+Z)" },
  "tb.redo": { de: "Wiederholen (Strg+Y)", en: "Redo (Ctrl+Y)", es: "Rehacer (Ctrl+Y)" },
  "tb.copyTitle": { de: "Kopieren (Strg+C)", en: "Copy (Ctrl+C)", es: "Copiar (Ctrl+C)" },
  "tb.saveTitle": { de: "Speichern (Strg+S)", en: "Save (Ctrl+S)", es: "Guardar (Ctrl+S)" },
  "tb.openTitle": { de: "Bild öffnen …", en: "Open image …", es: "Abrir imagen …" },
  "tb.new": { de: "Neue Aufnahme", en: "New capture", es: "Nueva captura" },
  "tb.settings": { de: "Einstellungen", en: "Settings", es: "Ajustes" },

  /* ------------------------------ Einstellungen ------------------- */
  "set.title": { de: "Einstellungen", en: "Settings", es: "Ajustes" },
  "set.default": { de: "Standard", en: "Default", es: "Predeterminado" },
  "set.hotkeyWarning": {
    de: "Achtung: Diese Taste wird dann in allen Programmen die Eingabe blockieren und nicht mehr als Zeichen getippt. Zum Ändern jederzeit „Ändern“ drücken oder auf „Standard“ zurücksetzen.",
    en: "Warning: this key will then block input in all programs and can no longer be typed as a character. Press “Change” at any time or reset to “Default”.",
    es: "Advertencia: esta tecla bloqueará la entrada en todos los programas y ya no se podrá escribir como carácter. Pulsa “Cambiar” en cualquier momento o restablece a “Predeterminado”.",
  },
  "set.hotkey": {
    de: "Aufnahme-Tastenkombination",
    en: "Capture hotkey",
    es: "Tecla rápida de captura",
  },
  "set.pressKey": {
    de: "Taste drücken",
    en: "Press a key",
    es: "Pulsa una tecla",
  },
  "set.change": { de: "Ändern", en: "Change", es: "Cambiar" },
  "set.defaultTitle": { de: "Standard: {key}", en: "Default: {key}", es: "Predeterminado: {key}" },
  "set.hotkeyHint": {
    de: "Kombinationen mit <kbd>Strg</kbd>, <kbd>Alt</kbd> oder <kbd>Shift</kbd> plus Buchstabe sind zuverlässig. Die Aufnahme startet sofort, wenn du die Taste drückst. <kbd>Esc</kbd> bricht ab, <kbd>Esc</kbd> schließt das Fenster.",
    en: "Combinations with <kbd>Ctrl</kbd>, <kbd>Alt</kbd> or <kbd>Shift</kbd> plus a letter are reliable. Capture starts as soon as you press the key. <kbd>Esc</kbd> cancels, <kbd>Esc</kbd> closes the window.",
    es: "Las combinaciones con <kbd>Ctrl</kbd>, <kbd>Alt</kbd> o <kbd>Mayús</kbd> más una letra son fiables. La captura comienza al pulsar. <kbd>Esc</kbd> cancela, <kbd>Esc</kbd> cierra la ventana.",
  },
  "set.language": { de: "Sprache", en: "Language", es: "Idioma" },
  "set.langAuto": {
    de: "Automatisch (System)",
    en: "Automatic (system)",
    es: "Automático (sistema)",
  },
  "set.update": { de: "Auto-Update", en: "Auto-update", es: "Actualización automática" },
  "set.check": { de: "Nach Updates suchen", en: "Check for updates", es: "Buscar actualizaciones" },
  "set.checking": { de: "Suche …", en: "Checking …", es: "Buscando …" },
  "set.updateFound": {
    de: "Update verfügbar: Version {v}",
    en: "Update available: version {v}",
    es: "Actualización disponible: versión {v}",
  },
  "set.updateCurrent": {
    de: " (aktuell {v})",
    en: " (current {v})",
    es: " (actual {v})",
  },
  "set.installing": { de: "Wird installiert …", en: "Installing …", es: "Instalando …" },
  "set.installingHint": {
    de: "LuxPic startet nach dem Update automatisch neu.",
    en: "LuxPic restarts automatically after the update.",
    es: "LuxPic se reinicia automáticamente tras la actualización.",
  },
  "set.downloading": {
    de: "Update wird im Hintergrund geladen …",
    en: "Downloading update in the background …",
    es: "Descargando la actualización en segundo plano …",
  },
  "set.downloadFailed": {
    de: "Download fehlgeschlagen: {msg}",
    en: "Download failed: {msg}",
    es: "Error en la descarga: {msg}",
  },
  "set.retry": { de: "Erneut versuchen", en: "Try again", es: "Reintentar" },
  "set.install": { de: "Jetzt installieren", en: "Install now", es: "Instalar ahora" },
  "set.upToDate": {
    de: "Kein Update verfügbar – du bist auf dem neuesten Stand",
    en: "No update available – you are up to date",
    es: "No hay actualizaciones – estás al día",
  },
  "set.upToDateVersion": { de: " (Version {v})", en: " (version {v})", es: " (versión {v})" },
  "set.autostart": { de: "Autostart", en: "Autostart", es: "Inicio automático" },
  "set.autostartOn": {
    de: "Mit Windows starten – ohne Fenster, nur Tray + Hotkey",
    en: "Start with Windows – no window, tray + hotkey only",
    es: "Iniciar con Windows – sin ventana, solo bandeja + tecla",
  },
  "set.autostartOff": {
    de: "Mit Windows starten",
    en: "Start with Windows",
    es: "Iniciar con Windows",
  },
  "set.autostartEnabled": {
    de: "Autostart aktiviert – LuxPic startet künftig ohne Fenster im Tray.",
    en: "Autostart enabled – LuxPic will start in the tray without a window.",
    es: "Inicio automático activado – LuxPic se iniciará en la bandeja sin ventana.",
  },
  "set.autostartDisabled": {
    de: "Autostart deaktiviert.",
    en: "Autostart disabled.",
    es: "Inicio automático desactivado.",
  },
  "set.autostartPath": {
    de: "Startet: {path} --hidden",
    en: "Starts: {path} --hidden",
    es: "Inicia: {path} --hidden",
  },
  "set.updateHint": {
    de: "LuxPic sucht beim Programmstart automatisch nach Updates und lädt Funde im Hintergrund. Standard-Feed: <kbd>github.com/luxsy-tech/luxpic</kbd> – eine eigene URL hier überschreibt den Standard (leeres Feld = wieder GitHub). Der Feed liefert eine <kbd>update.json</kbd> mit signiertem Installer. Version: <b>{v}</b>",
    en: "LuxPic checks for updates at startup and downloads them in the background. Default feed: <kbd>github.com/luxsy-tech/luxpic</kbd> – enter your own URL here to override it (empty = GitHub again). The feed provides an <kbd>update.json</kbd> with a signed installer. Version: <b>{v}</b>",
    es: "LuxPic busca actualizaciones al iniciar y las descarga en segundo plano. Feed predeterminado: <kbd>github.com/luxsy-tech/luxpic</kbd> – introduce otra URL para reemplazarlo (vacío = GitHub de nuevo). El feed ofrece un <kbd>update.json</kbd> con instalador firmado. Versión: <b>{v}</b>",
  },

  /* ------------------------------ Video-Werkzeuge ----------------- */
  "vt.playRange": {
    de: "Auswahl abspielen",
    en: "Play selection",
    es: "Reproducir selección",
  },
  "vt.drawStart": { de: "Ausschnitt zeichnen", en: "Draw crop", es: "Dibujar recorte" },
  "vt.drawStop": { de: "Zeichnen beenden", en: "Finish drawing", es: "Terminar de dibujar" },
  "vt.drawEdit": { de: "Ausschnitt ändern", en: "Change crop", es: "Cambiar recorte" },
  "vt.cropClear": { de: "Ausschnitt aufheben", en: "Clear crop", es: "Quitar recorte" },
  "vt.saveSelection": { de: "Auswahl speichern", en: "Save selection", es: "Guardar selección" },
  "vt.saveCopy": { de: "Kopie speichern", en: "Save a copy", es: "Guardar copia" },
  "vt.saveSelectionTitle": {
    de: "Nur die gewählte Auswahl als neue Datei speichern – die Ursprungsdatei bleibt erhalten",
    en: "Save only the selection as a new file – the original recording stays unchanged",
    es: "Guardar solo la selección como archivo nuevo – la grabación original no cambia",
  },
  "vt.saveCopyTitle": {
    de: "Kopie der Aufnahme speichern",
    en: "Save a copy of the recording",
    es: "Guardar una copia de la grabación",
  },
  "vt.saving": { de: "Speichert … {n} %", en: "Saving … {n} %", es: "Guardando … {n} %" },
  "vt.cutStart": { de: "Anfang {time}", en: "Start {time}", es: "Inicio {time}" },
  "vt.cutEnd": { de: "Ende {time}", en: "End {time}", es: "Fin {time}" },
  "vt.meta": {
    de: "{w} × {h} px · {dur} · {n} Frames",
    en: "{w} × {h} px · {dur} · {n} frames",
    es: "{w} × {h} px · {dur} · {n} fotogramas",
  },
  "vt.hint": {
    de: "„Ausschnitt zeichnen“ und im Bild aufziehen · Schieberegler setzen Anfang/Ende · die Aufnahme bleibt unverändert",
    en: "Use “Draw crop” and drag in the image · sliders set start/end · the recording stays unchanged",
    es: "Usa “Dibujar recorte” y arrastra en la imagen · los deslizadores fijan inicio/fin · la grabación no cambia",
  },

  /* ------------------------------ Einfügen-Dialog ----------------- */
  "ps.title": { de: "Bild einfügen", en: "Paste image", es: "Pegar imagen" },
  "ps.sizeLine": {
    de: "{w} × {h} px aus der Zwischenablage – soll das Bild wohin?",
    en: "{w} × {h} px from the clipboard – where should the image go?",
    es: "{w} × {h} px del portapapeles – ¿dónde debe ir la imagen?",
  },
  "ps.over": { de: "Übereinander", en: "On top", es: "Encima" },
  "ps.overDesc": {
    de: "als verschiebbares Objekt auf das Bild legen",
    en: "place as a movable object on the image",
    es: "colocar como objeto movible sobre la imagen",
  },
  "ps.below": { de: "Unten anfügen", en: "Append below", es: "Añadir abajo" },
  "ps.belowDesc": {
    de: "Bild wächst nach unten, Inhalt bleibt liegen",
    en: "image grows downward, content stays in place",
    es: "la imagen crece hacia abajo, el contenido no se mueve",
  },
  "ps.above": { de: "Oben anfügen", en: "Prepend above", es: "Añadir arriba" },
  "ps.aboveDesc": {
    de: "Bild wächst nach oben, Inhalt rutscht mit",
    en: "image grows upward, content shifts with it",
    es: "la imagen crece hacia arriba, el contenido se desplaza",
  },
  "ps.hint": {
    de: "<kbd>Esc</kbd> bricht ab · <kbd>Strg</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd> fügt immer als Objekt ein",
    en: "<kbd>Esc</kbd> cancels · <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd> always pastes as an object",
    es: "<kbd>Esc</kbd> cancela · <kbd>Ctrl</kbd>+<kbd>Mayús</kbd>+<kbd>V</kbd> siempre pega como objeto",
  },

  /* ------------------------------ Tastennamen --------------------- */
  "key.ctrl": { de: "Strg", en: "Ctrl", es: "Ctrl" },
  "key.shift": { de: "Shift", en: "Shift", es: "Mayús" },
  "key.alt": { de: "Alt", en: "Alt", es: "Alt" },
  "key.win": { de: "Win", en: "Win", es: "Win" },
  "key.space": { de: "Leertaste", en: "Space", es: "Espacio" },
  "key.enter": { de: "Enter", en: "Enter", es: "Intro" },
  "key.escape": { de: "Esc", en: "Esc", es: "Esc" },
  "key.backspace": { de: "Rücktaste", en: "Backspace", es: "Retroceso" },
  "key.delete": { de: "Entf", en: "Del", es: "Supr" },
  "key.tab": { de: "Tab", en: "Tab", es: "Tab" },
  "key.insert": { de: "Einfg", en: "Ins", es: "Insert" },
  "key.home": { de: "Pos1", en: "Home", es: "Inicio" },
  "key.end": { de: "Ende", en: "End", es: "Fin" },
  "key.pageUp": { de: "Bild ↑", en: "PgUp", es: "AvPág" },
  "key.pageDown": { de: "Bild ↓", en: "PgDn", es: "RePág" },
  "key.printScreen": { de: "Druck", en: "PrtSc", es: "ImprPant" },
  "key.capsLock": { de: "Feststelltaste", en: "CapsLock", es: "BloqMayús" },
  "key.numpadAdd": { de: "NUM +", en: "Num +", es: "Num +" },
  "key.numpadSubtract": { de: "NUM -", en: "Num -", es: "Num -" },
  "key.numpadEnter": { de: "NUM Enter", en: "Num Enter", es: "Num Intro" },
  "key.hotkey": { de: "Hotkey", en: "hotkey", es: "tecla rápida" },
  "hotkey.unsupported": {
    de: "Diese Taste wird nicht unterstützt.",
    en: "This key is not supported.",
    es: "Esta tecla no es compatible.",
  },

  /* ------------------------------ Rust-Fehlermeldungen ------------- */
  "err.emptyRegion": {
    de: "Der Auswahlbereich ist leer.",
    en: "The selection is empty.",
    es: "La selección está vacía.",
  },
  "err.videoTooSmall": {
    de: "Der Auswahlbereich ist zu klein für ein Video.",
    en: "The selection is too small for a video.",
    es: "La selección es demasiado pequeña para un vídeo.",
  },
  "err.aborted": {
    de: "Aufnahme abgebrochen.",
    en: "Recording cancelled.",
    es: "Grabación cancelada.",
  },
  "err.noFrame": {
    de: "Es wurde kein Frame aufgenommen.",
    en: "No frame was recorded.",
    es: "No se grabó ningún fotograma.",
  },
  "err.encoder": {
    de: "Encoder lieferte keine Bilddaten.",
    en: "The encoder returned no image data.",
    es: "El codificador no devolvió datos de imagen.",
  },
  "err.cropTooSmall": {
    de: "Der Ausschnitt ist zu klein.",
    en: "The crop is too small.",
    es: "El recorte es demasiado pequeño.",
  },
  "err.noImage": {
    de: "Im gewählten Bereich liegt kein Bild.",
    en: "There is no image in the selected range.",
    es: "No hay imagen en el rango seleccionado.",
  },
  "err.videoMissing": {
    de: "Die Video-Datei wurde nicht gefunden.",
    en: "The video file was not found.",
    es: "No se encontró el archivo de vídeo.",
  },
  "err.outside": {
    de: "Der Auswahlbereich liegt außerhalb aller Monitore.",
    en: "The selection is outside all monitors.",
    es: "La selección está fuera de todos los monitores.",
  },
  "err.noMonitor": {
    de: "Kein Monitor gefunden.",
    en: "No monitor found.",
    es: "No se encontró ningún monitor.",
  },
  "err.imageCreate": {
    de: "Bild konnte nicht erzeugt werden.",
    en: "The image could not be created.",
    es: "No se pudo crear la imagen.",
  },
  "err.imageEncode": {
    de: "Das Bild konnte nicht kodiert werden.",
    en: "The image could not be encoded.",
    es: "No se pudo codificar la imagen.",
  },
} satisfies Record<string, Triplet>;

export type TranslationKey = keyof typeof strings;

/** Übersetzung in der aktuell gewählten Sprache. */
export function t(key: TranslationKey, vars?: Record<string, string | number>): string {
  return translate(current, key, vars);
}

/** Übersetzung in einer bestimmten Sprache. */
export function translate(
  lang: Lang,
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  const raw = strings[key][lang] ?? strings[key].de;
  return vars
    ? raw.replace(/\{(\w+)\}/g, (m, name: string) =>
        name in vars ? String(vars[name]) : m,
      )
    : raw;
}

/** Texte mit `<kbd>`-/`<b>`-Marken als React-Knoten. */
export function tNodes(
  key: TranslationKey,
  vars?: Record<string, string | number>,
): ReactNode[] {
  const raw = t(key, vars);
  return raw
    .split(/(<kbd>[\s\S]*?<\/kbd>|<b>[\s\S]*?<\/b>|<strong>[\s\S]*?<\/strong>)/g)
    .map((part, i) => {
      const kbd = /^<kbd>([\s\S]*?)<\/kbd>$/.exec(part);
      if (kbd) return <kbd key={i}>{kbd[1]}</kbd>;
      const bold = /^<(?:b|strong)>([\s\S]*?)<\/(?:b|strong)>$/.exec(part);
      if (bold) return <strong key={i}>{bold[1]}</strong>;
      return part;
    });
}

/**
 * Bekannte Rust-Fehlermeldungen übersetzen. Unbekannte Texte (mit
 * dynamischen Anteilen oder technische Fehler) bleiben unverändert.
 */
export function tErr(msg: string): string {
  const found = RUST_ERROR_KEYS[msg];
  return found ? t(found) : msg;
}

const RUST_ERROR_KEYS: Partial<Record<string, TranslationKey>> = {
  "Der Auswahlbereich ist leer.": "err.emptyRegion",
  "Der Auswahlbereich ist zu klein für ein Video.": "err.videoTooSmall",
  "Aufnahme abgebrochen.": "err.aborted",
  "Es wurde kein Frame aufgenommen.": "err.noFrame",
  "Encoder lieferte keine Bilddaten.": "err.encoder",
  "Der Ausschnitt ist zu klein.": "err.cropTooSmall",
  "Im gewählten Bereich liegt kein Bild.": "err.noImage",
  "Die Video-Datei wurde nicht gefunden.": "err.videoMissing",
  "Der Auswahlbereich liegt außerhalb aller Monitore.": "err.outside",
  "Kein Monitor gefunden.": "err.noMonitor",
  "Bild konnte nicht erzeugt werden.": "err.imageCreate",
  "Das Bild konnte nicht kodiert werden.": "err.imageEncode",
};

/** Hook: liefert `t` und löst Neuzeichnen bei Sprachwechsel aus. */
export function useT(): (key: TranslationKey, vars?: Record<string, string | number>) => string {
  const [, force] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeLang(force), []);
  return t;
}
