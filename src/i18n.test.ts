//! Tests für das Sprachmodul: Übersetzungen, Platzhalter, Spracherkennung.

import { afterEach, describe, expect, it } from "vitest";
import {
  LANG_NAMES,
  detectLang,
  getLang,
  resetLang,
  setLang,
  t,
  tErr,
  translate,
  type Lang,
} from "./i18n";

describe("i18n", () => {
  afterEach(() => {
    resetLang();
  });

  it("übersetzt dieselben Texte in allen drei Sprachen", () => {
    expect(translate("de", "ov.accept")).toBe("Aufnehmen");
    expect(translate("en", "ov.accept")).toBe("Capture");
    expect(translate("es", "ov.accept")).toBe("Capturar");
    // Auch anderslautende Sprachen sind gepflegt
    expect(translate("en", "ov.scroll")).toBe("Scrolling");
    expect(translate("es", "ov.scroll")).toBe("Con desplazamiento");
  });

  it("jede Sprache hat einen Namen", () => {
    expect(LANG_NAMES).toEqual({ de: "Deutsch", en: "English", es: "Español" });
  });

  it("ersetzt Platzhalter", () => {
    expect(translate("en", "ed.saved", { name: "a.mp4" })).toBe("Saved: a.mp4");
    expect(translate("es", "vt.saving", { n: 50 })).toBe("Guardando … 50 %");
    // Unbekannte Platzhalter bleiben stehen
    expect(translate("de", "ed.saved", { x: 1 })).toContain("{name}");
  });

  it("erkennt die Sprache aus der Systemsprache", () => {
    expect(detectLang("en-US")).toBe("en");
    expect(detectLang("es-ES")).toBe("es");
    expect(detectLang("de-DE")).toBe("de");
    expect(detectLang("fr-FR")).toBe("de"); // nicht unterstützt → Deutsch
  });

  it("Sprachwechsel wirkt sofort", () => {
    setLang("en");
    expect(getLang()).toBe("en");
    expect(t("ov.video")).toBe("Video");
    expect(t("tool.crop")).toBe("Crop");
    setLang("es");
    expect(t("tool.crop")).toBe("Recortar");
  });

  it("bekannte Rust-Fehler werden übersetzt, unbekannte bleiben stehen", () => {
    setLang("en");
    expect(tErr("Aufnahme abgebrochen.")).toBe("Recording cancelled.");
    expect(tErr("Da ist etwas schiefgelaufen.")).toBe("Da ist etwas schiefgelaufen.");
  });

  it("Tastaturhinweise enthalten echte kbd-Knoten", () => {
    // Nur prüfen, dass die Marken im Text liegen (Rendering prüft React)
    expect(translate("de", "ov.hintScroll")).toContain("<kbd>Enter</kbd>");
    expect(translate("es", "ov.hintScroll")).toContain("<kbd>Intro</kbd>");
  });

  it("alle Sprachen sind gültige Werte", () => {
    for (const lang of ["de", "en", "es"] as Lang[]) {
      expect(translate(lang, "set.title")).toBeTruthy();
    }
  });
});
