//! Video-Werkzeuge unter der Vorschau: Abspielen, Zeitschnitt (Anfang/Ende),
//! Ausschnitt zeichnen und Export als neues MP4.
//!
//! Die Komponente besitzt den `<video>`-Player selbst, weil sie dessen
//! Dauer und angezeigte Größe für Zeitschnitt und Ausschnitt braucht.
//! Der Ausschnitt wird in einem eigenen Zeichen-Modus aufgezogen, damit
//! Klick auf das Video weiterhin Play/Pause steuert.

import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type VideoInfo } from "../api";

/** Ausschnitt in normalisierten Koordinaten (0..1 relativ zur Anzeige). */
interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Sekunden als mm:ss.d */
function fmt(sec: number): string {
  const s = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
}

export default function VideoTools({
  video,
  url,
  onError,
}: {
  video: VideoInfo;
  url: string;
  onError: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [duration, setDuration] = useState(video.seconds);
  const [current, setCurrent] = useState(0);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(video.seconds);
  const [crop, setCrop] = useState<Crop | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rangeRef = useRef(false); // Ausschnitt-Vorschau läuft gerade

  // Fortschritt des Exports aus Rust
  useEffect(() => {
    let dead = false;
    let unlisten: (() => void) | null = null;
    listen<number>("video:progress", (e) => setProgress(e.payload))
      .then((u) => {
        if (dead) u();
        else unlisten = u;
      })
      .catch(() => undefined);
    return () => {
      dead = true;
      unlisten?.();
    };
  }, []);

  const onLoadedMetadata = () => {
    const v = videoRef.current;
    if (!v) return;
    const d = Number.isFinite(v.duration) ? v.duration : 0;
    setDuration(d);
    setStart(0);
    setEnd(d);
    setCurrent(0);
    setCrop(null);
    setError(null);
  };

  /** Ausschnitt-Vorschau: von `start` bis `end` abspielen. */
  const playRange = () => {
    const v = videoRef.current;
    if (!v) return;
    rangeRef.current = true;
    v.currentTime = start;
    void v.play().catch(() => undefined);
  };

  const onTimeUpdate = () => {
    const v = videoRef.current;
    if (!v) return;
    setCurrent(v.currentTime);
    if (rangeRef.current && v.currentTime >= end) {
      rangeRef.current = false;
      v.pause();
      v.currentTime = start;
    }
  };

  /* ----------------------------- Ausschnitt ---------------------------- */

  const normFromEvent = (clientX: number, clientY: number): { x: number; y: number } => {
    const r = stageRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return { x: 0, y: 0 };
    return {
      x: Math.min(1, Math.max(0, (clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (clientY - r.top) / r.height)),
    };
  };

  const onDrawDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (exporting || e.button !== 0) return;
    const p = normFromEvent(e.clientX, e.clientY);
    setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* egal */
    }
  };

  const onDrawMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    const p = normFromEvent(e.clientX, e.clientY);
    setDrag({ ...drag, x1: p.x, y1: p.y });
  };

  const onDrawUp = () => {
    if (!drag) return;
    const x = Math.min(drag.x0, drag.x1);
    const y = Math.min(drag.y0, drag.y1);
    const w = Math.abs(drag.x1 - drag.x0);
    const h = Math.abs(drag.y1 - drag.y0);
    setDrag(null);
    setDrawing(false);
    // Winzige Ziehbewegung = Versehen → keinen Ausschnitt anlegen
    if (w < 0.02 || h < 0.02) return;
    setCrop({ x, y, w, h });
  };

  const shownCrop = drag
    ? {
        x: Math.min(drag.x0, drag.x1),
        y: Math.min(drag.y0, drag.y1),
        w: Math.abs(drag.x1 - drag.x0),
        h: Math.abs(drag.y1 - drag.y0),
      }
    : crop;

  /* ------------------------------- Export ------------------------------ */

  const doExport = async () => {
    if (exporting) return;
    setExporting(true);
    setProgress(0);
    setError(null);
    try {
      // Angezeigte Videogröße (aus dem Player, sonst die aufgenommene).
      const vw = videoRef.current?.videoWidth || video.width;
      const vh = videoRef.current?.videoHeight || video.height;
      const cropPx = crop
        ? {
            x: Math.round(crop.x * vw),
            y: Math.round(crop.y * vh),
            w: Math.round(crop.w * vw),
            h: Math.round(crop.h * vh),
          }
        : null;
      await api.exportVideo({
        input: video.path,
        start: Math.round(start * 1000),
        end: Math.round(end * 1000),
        crop: cropPx,
      });
      // "video:ready" meldet das Ergebnis → die Vorschau wechselt automatisch.
    } catch (e) {
      setError(typeof e === "string" ? e : String(e));
    } finally {
      setExporting(false);
    }
  };

  const trimmed = start > 0.05 || end < duration - 0.05;
  // Erst nach dem Laden der Metadaten stehen die echten Pixelmaße zur Verfügung.
  const sized = (videoRef.current?.videoWidth || video.width) > 0;

  return (
    <div className="video-tools">
      <div className={`video-stage ${drawing ? "drawing" : ""}`} ref={stageRef}>
        <video
          ref={videoRef}
          controls
          preload="metadata"
          src={url}
          onLoadedMetadata={onLoadedMetadata}
          onTimeUpdate={onTimeUpdate}
          onError={onError}
        />
        {shownCrop && (
          <div
            className="video-crop"
            style={{
              left: `${shownCrop.x * 100}%`,
              top: `${shownCrop.y * 100}%`,
              width: `${shownCrop.w * 100}%`,
              height: `${shownCrop.h * 100}%`,
            }}
          />
        )}
        {drawing && (
          <div
            className="video-draw"
            onPointerDown={onDrawDown}
            onPointerMove={onDrawMove}
            onPointerUp={onDrawUp}
          />
        )}
      </div>

      <div className="video-meta">
        <strong>{video.name}</strong>
        <span>
          {video.width} × {video.height} px · {fmt(duration)} · {video.frames} Frames
        </span>
      </div>

      <div className="video-cut">
        <label>
          <span>Anfang {fmt(start)}</span>
          <input
            type="range"
            min={0}
            max={Math.max(0.1, duration)}
            step={0.1}
            value={Math.min(start, duration)}
            disabled={exporting}
            onChange={(e) => setStart(Math.max(0, Math.min(Number(e.target.value), end - 0.2)))}
          />
        </label>
        <label>
          <span>Ende {fmt(end)}</span>
          <input
            type="range"
            min={0}
            max={Math.max(0.1, duration)}
            step={0.1}
            value={Math.min(end, duration)}
            disabled={exporting}
            onChange={(e) => setEnd(Math.min(duration, Math.max(Number(e.target.value), start + 0.2)))}
          />
        </label>
      </div>

      <div className="video-actions">
        <button type="button" className="tbtn" onClick={playRange} disabled={exporting || duration <= 0}>
          Auswahl abspielen
        </button>
        <button
          type="button"
          className={`tbtn ${drawing ? "primary" : ""}`}
          disabled={exporting || !sized}
          onClick={() => setDrawing((d) => !d)}
        >
          {drawing ? "Zeichnen beenden" : crop ? "Ausschnitt ändern" : "Ausschnitt zeichnen"}
        </button>
        <button
          type="button"
          className="tbtn"
          disabled={!crop || exporting}
          onClick={() => setCrop(null)}
        >
          Ausschnitt aufheben
        </button>
        <button
          type="button"
          className="tbtn primary"
          disabled={exporting || duration <= 0}
          onClick={() => void doExport()}
          title={
            trimmed || crop
              ? "Nur die gewählte Auswahl als neue Datei speichern – die Ursprungsdatei bleibt erhalten"
              : "Kopie der Aufnahme speichern"
          }
        >
          {exporting
            ? `Speichert … ${Math.round(progress * 100)} %`
            : crop || trimmed
              ? "Auswahl speichern"
              : "Kopie speichern"}
        </button>
      </div>

      {error && <div className="video-error">{error}</div>}
      <div className="video-hint">
        „Ausschnitt zeichnen" und im Bild aufziehen · Schieberegler setzen Anfang/Ende · die
        Aufnahme bleibt unverändert
      </div>
    </div>
  );
}
