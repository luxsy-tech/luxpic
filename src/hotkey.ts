//! Hilfsfunktionen rund um die Tastenkombination:
//! Aufnahme aus Tastaturereignissen, Aufbau der Accelerator-Zeichenkette
//! (Syntax des Tauri-Global-Shortcut-Plugins) und deutsche Anzeige.

const MOD_LABELS: Record<string, string> = {
  Ctrl: "Strg",
  Shift: "Shift",
  Alt: "Alt",
  Super: "Win",
  CmdOrControl: "Strg",
};

const KEY_LABELS: Record<string, string> = {
  Space: "Leertaste",
  Enter: "Enter",
  Escape: "Esc",
  Backspace: "Rücktaste",
  Delete: "Entf",
  Tab: "Tab",
  Insert: "Einfg",
  Home: "Pos1",
  End: "Ende",
  PageUp: "Bild ↑",
  PageDown: "Bild ↓",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  PrintScreen: "Druck",
  CapsLock: "Feststelltaste",
  NumpadAdd: "NUM +",
  NumpadSubtract: "NUM −",
  NumpadEnter: "NUM Enter",
};

const MODIFIER_KEYS = ["Control", "Shift", "Alt", "Meta"];

/** "Ctrl+Shift+A" → ["Strg", "Shift", "A"] */
export function accelTokens(accel: string): string[] {
  return accel.split("+").map((token) => {
    if (MOD_LABELS[token]) return MOD_LABELS[token];
    if (/^Key[A-Z]$/.test(token)) return token.slice(3);
    if (KEY_LABELS[token]) return KEY_LABELS[token];
    return token;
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
  if (e.ctrlKey) mods.push("Strg");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");
  if (e.metaKey) mods.push("Win");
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
    return { error: "Diese Taste wird nicht unterstützt." };
  }

  return { accel: [...mods, key].join("+") };
}
