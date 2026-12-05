//! Vollbild-Overlay zur Auswahl eines Bildschirmbereichs.
//! Das Fenster liegt transparent über dem (virtuellen) Bildschirm;
//! beim Loslassen nimmt Rust den Bereich auf.

import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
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

export default function Overlay() {
  const [sel, setSel] = useState<Sel | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startRef = useRef<Pt | null>(null);
  const selRef = useRef<Sel | null>(null);
  selRef.current = sel;

  // Neues Aufnahme-Event: Auswahl zurücksetzen
  useEffect(() => {
    let dead = false;
    let unlisten: (() => void) | null = null;
    listen("overlay:begin", () => {
      setSel(null);
      setBusy(false);
      setError(null);
      startRef.current = null;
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
    startRef.current = null;
    void api.cancelCapture().catch(() => undefined);
  }, []);

  // Esc → abbrechen
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cancel]);

  const confirm = useCallback(
    async (s: Sel) => {
      setBusy(true);
      setError(null);
      try {
        await api.captureRegion({
          x: s.x,
          y: s.y,
          w: s.w,
          h: s.h,
          vw: window.innerWidth,
          vh: window.innerHeight,
        });
        // Rust versteckt das Overlay bei Erfolg selbst.
        setSel(null);
        setBusy(false);
      } catch (e) {
        // Fehlerfall: Rust zeigt das Overlay wieder – Auswahl erlauben es erneut.
        setBusy(false);
        setError(typeof e === "string" ? e : String(e));
        setSel(null);
      }
    },
    [],
  );

  const point = (e: React.PointerEvent<HTMLDivElement>): Pt => ({
    x: e.clientX,
    y: e.clientY,
  });

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (busy) return;
    if (e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* z.B. synthetische Events ohne aktiven Pointer */
    }
    const p = point(e);
    startRef.current = p;
    setError(null);
    setSel({ x: p.x, y: p.y, w: 0, h: 0 });
  };

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start || busy) return;
    const p = point(e);
    setSel({
      x: Math.min(start.x, p.x),
      y: Math.min(start.y, p.y),
      w: Math.abs(p.x - start.x),
      h: Math.abs(p.y - start.y),
    });
  };

  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    startRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* egal */
    }
    if (!start || busy) return;
    const p = point(e);
    const s: Sel = {
      x: Math.min(start.x, p.x),
      y: Math.min(start.y, p.y),
      w: Math.abs(p.x - start.x),
      h: Math.abs(p.y - start.y),
    };
    const dpr = window.devicePixelRatio || 1;
    if (s.w * dpr < 4 || s.h * dpr < 4) {
      // Klick ohne Zug → abbrechen
      cancel();
      return;
    }
    setSel(s);
    void confirm(s);
  };

  const dpr = window.devicePixelRatio || 1;
  const badgeAbove = sel ? sel.y > 30 : true;

  return (
    <div
      className={`ov-root ${busy ? "busy" : ""}`}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onContextMenu={(e) => e.preventDefault()}
    >
      {!sel && !error && <div className="ov-full" />}

      {sel && (
        <>
          <div
            className="ov-sel"
            style={{ left: sel.x, top: sel.y, width: sel.w, height: sel.h }}
          />
          <div
            className="ov-badge"
            style={{
              left: sel.x + sel.w / 2,
              top: badgeAbove ? sel.y - 32 : sel.y + sel.h + 10,
            }}
          >
            {busy
              ? "Wird aufgenommen …"
              : `${Math.max(1, Math.round(sel.w * dpr))} × ${Math.max(1, Math.round(sel.h * dpr))} px`}
          </div>
        </>
      )}

      {error && (
        <div className="ov-error" role="alert">
          {error}
          <span className="ov-error-hint"> – Esc zum Schließen, erneut versuchen</span>
        </div>
      )}

      {!error && (
        <div className="ov-hint">
          Bereich aufziehen und loslassen zum Aufnehmen · <kbd>Esc</kbd> bricht ab
        </div>
      )}
    </div>
  );
}
