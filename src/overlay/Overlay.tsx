//! Vollbild-Overlay zur Auswahl eines Bildschirmbereichs.
//! Das Fenster liegt transparent über dem (virtuellen) Bildschirm.
//! Nach dem Aufziehen bleibt die Auswahl aktiv: sie lässt sich verschieben
//! und über acht Griffpunkte in der Größe ändern. Erst Doppelklick, Enter
//! oder der „Aufnehmen"-Button startet die Aufnahme – ein erneutes Aufziehen
//! (außerhalb des Rahmens) wählt einen neuen Bereich.

import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { api } from "../api";

interface Pt {
  x: number;
  y: number;
}

interface Sel {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

type Drag =
  | { kind: "draw"; start: Pt; prev: Sel | null }
  | { kind: "move"; start: Pt; orig: Sel }
  | { kind: "resize"; handle: Handle; start: Pt; orig: Sel };

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
/** Mindestgröße des Rahmens in CSS-Pixeln. */
const MIN = 8;
/** Trefferzone um die Griffpunkt-Mitte (± px). */
const HIT = 7;

/** Mitte eines Griffpunkts relativ zum Auswahlrahmen. */
function handlePos(s: Sel, h: Handle): Pt {
  const cx = s.x + s.w / 2;
  const cy = s.y + s.h / 2;
  switch (h) {
    case "nw":
      return { x: s.x, y: s.y };
    case "n":
      return { x: cx, y: s.y };
    case "ne":
      return { x: s.x + s.w, y: s.y };
    case "e":
      return { x: s.x + s.w, y: cy };
    case "se":
      return { x: s.x + s.w, y: s.y + s.h };
    case "s":
      return { x: cx, y: s.y + s.h };
    case "sw":
      return { x: s.x, y: s.y + s.h };
    case "w":
      return { x: s.x, y: cy };
  }
}

/** Griffpunkt suchen, dessen Trefferzone den Punkt enthält. */
function hitHandle(s: Sel, p: Pt): Handle | null {
  for (const h of HANDLES) {
    const c = handlePos(s, h);
    if (Math.abs(p.x - c.x) <= HIT && Math.abs(p.y - c.y) <= HIT) return h;
  }
  return null;
}

/** Auswahl an den Bildschirmrändern begrenzen. */
function clampSel(s: Sel): Sel {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(s.w, vw);
  const h = Math.min(s.h, vh);
  return {
    x: Math.max(0, Math.min(s.x, vw - w)),
    y: Math.max(0, Math.min(s.y, vh - h)),
    w,
    h,
  };
}

/** Rahmen an einem Griffpunkt verändern (Kante folgt dem Zeiger). */
function applyResize(h: Handle, o: Sel, p: Pt): Sel {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let l = o.x;
  let t = o.y;
  let r = o.x + o.w;
  let b = o.y + o.h;
  if (h.includes("w")) l = Math.min(p.x, r - MIN);
  if (h.includes("e")) r = Math.max(p.x, l + MIN);
  if (h.includes("n")) t = Math.min(p.y, b - MIN);
  if (h.includes("s")) b = Math.max(p.y, t + MIN);
  // Bildschirmgrenzen
  l = Math.max(0, l);
  t = Math.max(0, t);
  r = Math.min(vw, r);
  b = Math.min(vh, b);
  // Nach dem Begrenzen Mindestgröße erzwingen (Kante „klebt" am Rand)
  if (r - l < MIN) {
    if (h.includes("w")) l = Math.max(0, r - MIN);
    else r = Math.min(vw, l + MIN);
  }
  if (b - t < MIN) {
    if (h.includes("n")) t = Math.max(0, b - MIN);
    else b = Math.min(vh, t + MIN);
  }
  return { x: l, y: t, w: r - l, h: b - t };
}

/** Rahmen verschieben (bleibt im Bildschirm). */
function applyMove(o: Sel, start: Pt, p: Pt): Sel {
  return clampSel({
    ...o,
    x: o.x + (p.x - start.x),
    y: o.y + (p.y - start.y),
  });
}

/** Aufnahme-Modus: Einzelbild, Scrollbild oder Video. */
type Busy = null | "single" | "scroll" | "video";

export default function Overlay() {
  const [sel, setSel] = useState<Sel | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const selRef = useRef<Sel | null>(null);
  selRef.current = sel;
  const busyRef = useRef<Busy>(null);
  busyRef.current = busy;

  // Neues Aufnahme-Event: Auswahl zurücksetzen
  useEffect(() => {
    let dead = false;
    let unlisten: (() => void) | null = null;
    listen("overlay:begin", () => {
      setSel(null);
      setBusy(null);
      setError(null);
      dragRef.current = null;
    })
      .then((u) => {
        if (dead) u();
        else unlisten = u;
      })
      .catch((e) => void api.log(`overlay: ${e}`));
    return () => {
      dead = true;
      unlisten?.();
    };
  }, []);

  const cancel = useCallback(() => {
    setSel(null);
    setError(null);
    dragRef.current = null;
    void api.cancelCapture().catch(() => undefined);
  }, []);

  const run = useCallback(async (s: Sel, mode: Exclude<Busy, null>) => {
    if (busyRef.current) return;
    setBusy(mode);
    setError(null);
    try {
      const req = {
        x: s.x,
        y: s.y,
        w: s.w,
        h: s.h,
        vw: window.innerWidth,
        vh: window.innerHeight,
      };
      if (mode === "single") {
        await api.captureRegion(req);
      } else if (mode === "scroll") {
        await api.captureScrollRegion(req);
      } else {
        // Läuft bis Enter/Hotkey (beenden) bzw. Esc (verwerfen).
        await api.captureVideoRegion(req);
      }
      // Rust versteckt das Overlay bei Erfolg selbst.
      setSel(null);
      setBusy(null);
    } catch (e) {
      // Fehlerfall: Rust zeigt das Overlay wieder – Auswahl erlauben es erneut.
      setBusy(null);
      setError(typeof e === "string" ? e : String(e));
      setSel(null);
    }
  }, []);

  const confirm = useCallback((s: Sel) => run(s, "single"), [run]);

  // Esc → abbrechen/verwerfen, Enter → aufnehmen bzw. Scroll-Aufnahme fertig
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancel();
      } else if (e.key === "Enter") {
        if (busyRef.current === "scroll") {
          // Laufende Scroll-Aufnahme fertigstellen (Ergebnis übernehmen)
          e.preventDefault();
          void api.finishScroll().catch(() => undefined);
        } else if (busyRef.current === "video") {
          // Laufende Videoaufnahme beenden (Datei wird gespeichert)
          e.preventDefault();
          void api.finishVideo().catch(() => undefined);
        } else if (!busyRef.current && selRef.current) {
          e.preventDefault();
          void confirm(selRef.current);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cancel, confirm]);

  const point = (e: React.PointerEvent<HTMLDivElement>): Pt => ({
    x: e.clientX,
    y: e.clientY,
  });

  const inside = (s: Sel, p: Pt): boolean =>
    p.x >= s.x && p.x <= s.x + s.w && p.y >= s.y && p.y <= s.y + s.h;

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (busyRef.current) return;
    if (e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* z.B. synthetische Events ohne aktiven Pointer */
    }
    const p = point(e);
    setError(null);
    const s = selRef.current;
    if (s) {
      const h = hitHandle(s, p);
      if (h) {
        dragRef.current = { kind: "resize", handle: h, start: p, orig: s };
        return;
      }
      if (inside(s, p)) {
        dragRef.current = { kind: "move", start: p, orig: s };
        return;
      }
    }
    dragRef.current = { kind: "draw", start: p, prev: s };
    setSel({ x: p.x, y: p.y, w: 0, h: 0 });
  };

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || busyRef.current) return;
    const p = point(e);
    if (d.kind === "draw") {
      setSel({
        x: Math.min(d.start.x, p.x),
        y: Math.min(d.start.y, p.y),
        w: Math.abs(p.x - d.start.x),
        h: Math.abs(p.y - d.start.y),
      });
    } else if (d.kind === "move") {
      setSel(applyMove(d.orig, d.start, p));
    } else {
      setSel(applyResize(d.handle, d.orig, p));
    }
  };

  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* egal */
    }
    if (!d || busyRef.current) return;
    if (d.kind !== "draw") return; // move/resize: Zustand steht bereits
    const p = point(e);
    const s: Sel = {
      x: Math.min(d.start.x, p.x),
      y: Math.min(d.start.y, p.y),
      w: Math.abs(p.x - d.start.x),
      h: Math.abs(p.y - d.start.y),
    };
    const dpr = window.devicePixelRatio || 1;
    if (s.w * dpr < 4 || s.h * dpr < 4) {
      // Klick ohne Zug: vorherige Auswahl stehen lassen (sonst neu beginnen)
      setSel(d.prev);
      return;
    }
    // Auswahl festlegen – NICHT sofort aufnehmen, erst bestätigen.
    setSel(clampSel(s));
  };

  // Doppelklick innerhalb des Rahmens → aufnehmen
  const onDouble = (e: React.MouseEvent<HTMLDivElement>) => {
    if (busyRef.current) return;
    const s = selRef.current;
    if (!s) return;
    const p = { x: e.clientX, y: e.clientY };
    if (inside(s, p)) void confirm(s);
  };

  const dpr = window.devicePixelRatio || 1;
  const badgeAbove = sel ? sel.y > 30 : true;
  const px = sel
    ? `${Math.max(1, Math.round(sel.w * dpr))} × ${Math.max(1, Math.round(sel.h * dpr))} px`
    : "";

  // Der Hinweis darf NICHT in die Aufnahme-Region ragen: Das Scrollbild
  // fotografiert den Bereich mehrfach – ein überlappender Hinweis würde bei
  // jedem Anhängen als schwarzer Balken an der Naht mitkopiert. Lieber
  // unter-/oberhalb des Bereichs platzieren (so wie das Badge).
  const NEED = 58; // Textzeile + Abstand (geschätzte Höhe, konservativ)
  const vh = window.innerHeight;
  // Nur wenn der Hinweis sicher AUSSERHALB der Region steht, darf er bei der
  // Videoaufnahme mitlaufen – sonst wäre er im Bild (und es gibt beim Video
  // keine Naht-Reparatur, die ihn entfernen könnte).
  const hintOutside =
    !sel || sel.y + sel.h + 10 + NEED <= vh || sel.y - 10 - NEED >= 0;
  const hintTop =
    !sel
      ? undefined
      : sel.y + sel.h + 10 + NEED <= vh
        ? sel.y + sel.h + 10 // unterhalb des Bereichs – außerhalb des Fotos
        : sel.y - 10 - NEED >= 0
          ? sel.y - 10 - NEED // oberhalb des Bereichs
          : Math.max(0, vh - NEED); // Bereich füllt die Höhe → unten (Naht-Reparatur fängt das)
  const hintStyle: CSSProperties | undefined =
    hintTop !== undefined && sel
      ? { left: sel.x + sel.w / 2, top: hintTop, bottom: "auto" }
      : undefined;

  return (
    <div
      className={`ov-root ${busy ? "busy" : ""} ${
        busy === "scroll" || busy === "video" ? "scrolling" : ""
      }`}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onDoubleClick={onDouble}
      onContextMenu={(e) => e.preventDefault()}
    >
      {!sel && !error && <div className="ov-full" />}

      {sel && (
        <>
          <div
            className="ov-sel"
            style={{ left: sel.x, top: sel.y, width: sel.w, height: sel.h }}
          >
            {!busy &&
              HANDLES.map((h) => (
                <span key={h} className={`ov-handle ${h}`} aria-hidden />
              ))}
          </div>
          <div
            className="ov-badge"
            style={{
              left: sel.x + sel.w / 2,
              top: badgeAbove ? sel.y - 32 : sel.y + sel.h + 10,
            }}
          >
            {busy ? (
              busy === "scroll" ? (
                "Scrollbild – jetzt selbst scrollen …"
              ) : busy === "video" ? (
                "Video wird aufgenommen … Enter/Hotkey = beenden"
              ) : (
                "Wird aufgenommen …"
              )
            ) : (
              <>
                {px}
                <button
                  type="button"
                  className="ov-accept"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => void confirm(sel)}
                >
                  Aufnehmen
                </button>
                <button
                  type="button"
                  className="ov-accept ov-scroll"
                  title="Bereich mehrfach fotografieren, während du selbst scrollst – wird zu einem langen Bild zusammengesetzt"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => void run(sel, "scroll")}
                >
                  Scrollbild
                </button>
                <button
                  type="button"
                  className="ov-accept ov-video"
                  title="Bereich als Video aufnehmen (30 fps, mit Mauszeiger) – Enter oder Hotkey beendet die Aufnahme"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => void run(sel, "video")}
                >
                  Video
                </button>
              </>
            )}
          </div>
        </>
      )}

      {error && (
        <div className="ov-error" role="alert">
          {error}
          <span className="ov-error-hint"> – Esc zum Schließen, erneut versuchen</span>
        </div>
      )}

      {!error &&
        (busy === "scroll" || (busy === "video" && hintOutside)) && (
        <div className="ov-hint" style={hintStyle}>
          {busy === "video" ? (
            <>
              Video aufnehmen – <kbd>Enter</kbd> oder nochmal <kbd>Hotkey</kbd> = beenden ·{" "}
              <kbd>Esc</kbd> = verwerfen
            </>
          ) : (
            <>
              Selbst scrollen – <kbd>Enter</kbd> oder nochmal <kbd>Hotkey</kbd> = fertig ·{" "}
              <kbd>Esc</kbd> = verwerfen
            </>
          )}
        </div>
      )}

      {!error && !busy && (
        <div className="ov-hint" style={hintStyle}>
          {sel ? (
            <>
              Innen ziehen = verschieben · Griffpunkte = Größe ·{" "}
              <kbd>Doppelklick</kbd> oder <kbd>Enter</kbd> = aufnehmen
            </>
          ) : (
            <>
              Bereich aufziehen und loslassen zum Festlegen · <kbd>Esc</kbd> bricht ab
            </>
          )}
        </div>
      )}
    </div>
  );
}
