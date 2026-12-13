//! Hilfsfunktionen rund um die Tastenkombination:
//! Aufnahme aus Tastaturereignissen, Aufbau der Accelerator-Zeichenkette
//! (Syntax des Tauri-Global-Shortcut-Plugins) und deutsche Anzeige.

import { t, type TranslationKey } from "./i18n";

const MOD_LABELS: Record<string, TranslationKey> = {
  Ctrl: "key.ctrl",
  Shift: "key.shift",
  Alt: "key.alt",
  Super: "key.win",
  CmdOrControl: "key.ctrl",
};

const KEY_LABELS: Record<string, TranslationKey> = {
  Space: "key.space",
  Enter: "key.enter",
  Escape: "key.escape",
  Backspace: "key.backspace",
  Delete: "key.delete",
  Tab: "key.tab",
  Insert: "key.insert",
  Home: "key.home",
  End: "key.end",
  PageUp: "key.pageUp",
  PageDown: "key.pageDown",
  PrintScreen: "key.printScreen",
  CapsLock: "key.capsLock",
  NumpadAdd: "key.numpadAdd",
  NumpadSubtract: "key.numpadSubtract",
  NumpadEnter: "key.numpadEnter",
};

/** Pfeiltasten sind sprachunabhängige Symbole. */
const ARROW_LABELS: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

const MODIFIER_KEYS = ["Control", "Shift", "Alt", "Meta"];

/** "Ctrl+Shift+A" → ["Strg", "Shift", "A"] */
export function accelTokens(accel: string): string[] {
  return accel.split("+").map((token) => {
    const mod = MOD_LABELS[token];
    if (mod) return t(mod);
    if (/^Key[A-Z]$/.test(token)) return token.slice(3);
    const key = KEY_LABELS[token];
    if (key) return t(key);
    return ARROW_LABELS[token] ?? token;
  });
}

/** Anzeigezeichenkette "Strg + Shift + A" (für Titel/Tooltips). */
export function accelToDisplay(accel: string): string {
  return accelTokens(accel).join(" + ");
}

/** Nur Modifier gedrückt? */
export function isModifierKey(key: string): boolean {
  return MODIFIER_KEYS.includes(key);
}

/** Modifier-Vorschau beim Aufnehmen, z. B. "Strg + Shift + …" */
function modifierPreview(e: KeyboardEvent): string[] {
  const mods: string[] = [];
  if (e.ctrlKey) mods.push(t("key.ctrl"));
  if (e.altKey) mods.push(t("key.alt"));
  if (e.shiftKey) mods.push(t("key.shift"));
  if (e.metaKey) mods.push(t("key.win"));
  mods.push("…");
  return mods;
}

/** KeyCode → Token für den Accelerator (layout-unabhängig über e.code). */
function keyToken(e: KeyboardEvent): string | null {
  const code = e.code;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F[0-9]{1,2}$/.test(code)) return code;
  if (/^(Arrow|Numpad)/.test(code)) return code;
  if (code === "Space" || code === "PrintScreen") return code;
  if (code && /^[A-Za-z][A-Za-z0-9]*$/.test(code)) return code;
  // Fallback über e.key (einzelne Zeichen → Versalien)
  const key = e.key;
  if (key === "Dead" || key === "Process" || !key) return null;
  if (key.length === 1) return key.toUpperCase();
  return key;
}

export interface KeyAttempt {
  /** Accelerator, wenn eine gültige Kombination entstanden ist. */
  accel?: string;
  /** Anzeigefehler (z. B. ungültige Taste). */
  error?: string;
  /** Laufende Vorschau, solange nur Modifier gehalten werden. */
  preview?: string;
}

/** Tasten, die auch ohne Modifier unbedenklich als Hotkey taugen. */
const SAFE_BARE_KEYS = /^(F[0-9]{1,2}|PrintScreen|ScrollLock|Pause|NumLock)$/;

/**
 * „Riskant“ = einzelne Taste ohne Modifier, die dann in allen Programmen
 * nicht mehr zum Tippen nutzbar ist (z. B. ein Buchstabe oder Leertaste).
 */
export function isRiskyBareHotkey(accel: string): boolean {
  return !accel.includes("+") && !SAFE_BARE_KEYS.test(accel);
}

/**
 * Wertet ein Tastatur-Event beim Aufnehmen aus.
 * Erlaubt sind Einzeltasten UND Kombinationen mit Strg/Alt/Shift/Super.
 */
export function interpretKey(e: KeyboardEvent): KeyAttempt {
  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Super");

  if (isModifierKey(e.key)) {
    return { preview: modifierPreview(e).join(" + ") };
  }

  const key = keyToken(e);
  if (!key) {
    return { error: t("hotkey.unsupported") };
  }

  return { accel: [...mods, key].join("+") };
}
