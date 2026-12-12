//! LuxPic-Editor: Canvas mit Annotations-Werkzeugen, History,
//! Speichern/Kopieren und Anbindung an die Aufnahme über Rust.

import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { convertFileSrc } from "@tauri-apps/api/core";
import { api, type CaptureResult, type UpdateInfo } from "../api";
import type { Annotation, Crop, Doc, DocImage, HistoryTab, Rect, Snapshot, TextEditState, ToolId } from "../types";
import { uid } from "../types";
import {
  annBounds,
  clampRect,
  cornersOf,
  drawScene,
  hitTest,
  intersects,
  isResizable,
  normRect,
  resetBlurCache,
  translate,
} from "./render";
import Toolbar, { type HistoryUi } from "./Toolbar";
import SettingsDialog from "./Settings";
import PasteDialog, { type PasteMode } from "./PasteDialog";
import HotkeyChips from "../HotkeyChips";
import { accelToDisplay } from "../hotkey";
import { IconCamera, IconOpen } from "./Icons";

const EMPTY_DOC: Doc = { image: null, crop: { x: 0, y: 0, w: 0, h: 0 }, annotations: [] };

/** Maximale Anzahl Einträge im Screenshot-Verlauf. */
const MAX_TABS = 12;

function timeLabel(t: number): string {
  return new Date(t).toLocaleTimeString("de-DE", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** Anzeigename aus Dateiname: "LuxPic_2026-12-05_14-33-12-483" -> "14:33:12". */
function historyLabel(name: string): string {
  const m = /_(\d{2})-(\d{2})-(\d{2})(?:-\d+)?$/.exec(name);
  const time = m ? `${m[1]}:${m[2]}:${m[3]}` : name;
  return name.includes("Kombi") ? `Kombi ${time}` : time;
}

/** Ein aufgenommenes Video (Vorschau im Editor). */
interface VideoInfo {
  path: string;
  name: string;
  width: number;
  height: number;
  seconds: number;
  frames: number;
}

interface Pt {
  x: number;
  y: number;
}

interface DrawInter {
  kind: "draw";
  start: Pt;
  points: number[];
}
interface CropInter {
  kind: "crop";
  start: Pt;
}
interface DragInter {
  kind: "drag";
  id: string;
  start: Pt;
  origin: Snapshot;
  moved: boolean;
}
interface ResizeInter {
  kind: "resize";
  id: string;
  /** Ecke:0 = oben links,1 = oben rechts,2 = unten rechts,3 = unten links */
  corner: number;
  start: Pt;
  origin: Snapshot;
  moved: boolean;
}
type Interact = DrawInter | CropInter | DragInter | ResizeInter | null;

interface Style {
  color: string;
  width: number;
  size: number;
  strength: number;
}

const TOOL_HINTS: Record<ToolId, string> = {
  select: "Klicken: auswählen · Ziehen: verschieben · Entf/Rücktaste: löschen · Doppelklick: Text bearbeiten",
  arrow: "Ziehen: Pfeil von Start zur Spitze",
  pen: "Ziehen: freihand zeichnen",
  line: "Ziehen: Linie zeichnen",
  rect: "Ziehen: Rechteck zeichnen",
  ellipse: "Ziehen: Ellipse zeichnen",
  highlight: "Ziehen: Textbereich hervorheben",
  text: "Klicken: Text einfügen",
  marker: "Klicken: nummerierte Markierung setzen",
  blur: "Ziehen: Bereich unscharf machen",
  blackout: "Ziehen: Bereich schwärzen",
  crop: "Ziehen: Ausschnitt wählen · Enter anwenden · Esc abbrechen",
};

const KEY_TOOLS: Record<string, ToolId> = {
  v: "select",
  a: "arrow",
  p: "pen",
  l: "line",
  r: "rect",
  o: "ellipse",
  h: "highlight",
  t: "text",
  n: "marker",
  b: "blur",
  s: "blackout",
  c: "crop",
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

export default function Editor() {
  const [doc, setDoc] = useState<Doc>(EMPTY_DOC);
  const [tool, setTool] = useState<ToolId>("arrow");
  const [color, setColor] = useState("#ff3b30");
  const [strokeWidth, setStrokeWidth] = useState(4);
  const [fontSize, setFontSize] = useState(24);
  const [blurStrength, setBlurStrength] = useState(16);
  const [sel, setSel] = useState<string | null>(null);
  const [draft, setDraft] = useState<Annotation | null>(null);
  const [cropDraft, setCropDraft] = useState<Rect | null>(null);
  const [textEdit, setTextEdit] = useState<TextEditState | null>(null);
  const [hist, setHist] = useState({ past: 0, future: 0 });
  const [toast, setToast] = useState<string | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [hotkey, setHotkey] = useState("Ctrl+Shift+A");
  const [hotkeyDefault, setHotkeyDefault] = useState("Ctrl+Shift+A");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [tabs, setTabs] = useState<HistoryTab[]>([]);
  const [tabIndex, setTabIndex] = useState(-1);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [combineDir, setCombineDir] = useState<"v" | "h">("v");
  /** Wartendes Clipboard-Bild bis zur Platzierungsentscheidung. */
  const [pastePending, setPastePending] = useState<HTMLImageElement | null>(null);
  /** Zoom: "fit" = an Fenster anpassen, Zahl = fester Faktor. */
  const [zoom, setZoom] = useState<"fit" | number>("fit");
  /** Zuletzt aufgenommenes Video (Vorschau mit Abspielsteuerung). */
  const [video, setVideo] = useState<VideoInfo | null>(null);
  /** Base64-Rückfall, falls das Asset-Protokoll die Datei nicht liefert. */
  const [videoFallbackUrl, setVideoFallbackUrl] = useState("");
  const videoFallback = useRef(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const docRef = useRef(doc);
  const pastRef = useRef<Snapshot[]>([]);
  const futureRef = useRef<Snapshot[]>([]);
  const interRef = useRef<Interact>(null);
  const cancelTextRef = useRef(false);
  const toastTimer = useRef<number | null>(null);
  const tabsRef = useRef<HistoryTab[]>([]);
  const tabIndexRef = useRef(-1);
  const filmRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    docRef.current = doc;
  }, [doc]);

  // Video-URL: Asset-Protokoll (direkt aus der Datei, kein Einlesen).
  // Schlägt das fehl (z.B. Scope), liest ein Fallback den Inhalt als Base64.
  useEffect(() => {
    videoFallback.current = false;
    setVideoFallbackUrl("");
  }, [video]);

  const videoUrl = videoFallbackUrl || (video ? convertFileSrc(video.path) : "");

  // Aktuellen Hotkey aus Rust holen (ggf. gespeicherte Abweichung vom Standard)
  useEffect(() => {
    let dead = false;
    api
      .getSettings()
      .then((s) => {
        if (dead) return;
        setHotkey(s.hotkey);
        setHotkeyDefault(s.default);
      })
      .catch((e) => void api.log(`get_settings: ${String(e)}`));
    return () => {
      dead = true;
    };
  }, []);

  // Beim Start: dauerhaften Verlauf aus Pictures\LuxPic laden (die neuesten
  // MAX_TABS Bilder, chronologisch) – auch nach Neustart verfügbar.
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const items = await api.listHistory();
        if (dead || items.length === 0) return;
        const recent = items.slice(-MAX_TABS);
        const loaded = await Promise.all(
          recent.map(async (it) => {
            try {
              const b64 = await api.readFileB64(it.path);
              const img = await new Promise<HTMLImageElement | null>((resolve) => {
                const i = new Image();
                i.onload = () => resolve(i);
                i.onerror = () => resolve(null);
                i.src = `data:image/png;base64,${b64}`;
              });
              if (!img) return null;
              const entry: HistoryTab = {
                id: uid(),
                image: img,
                crop: { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight },
                annotations: [],
                past: [],
                future: [],
                label: historyLabel(it.name),
                created: it.mtime * 1000,
                checked: true,
              };
              return entry;
            } catch {
              return null;
            }
          }),
        );
        if (dead) return;
        const hist = loaded.filter((t): t is HistoryTab => t !== null);
        if (hist.length === 0) return;

        // Falls schon ein Capture lief (Race): Live-Zustand behalten,
        // History davor einsortieren.
        const current = flushCurrent(tabsRef.current);
        const merged = [...hist, ...current];
        applyTabs(merged, merged.length - 1);
        resetBlurCache();
        if (current.length === 0) {
          const last = merged[merged.length - 1];
          setDoc({ image: last.image, crop: { ...last.crop }, annotations: [] });
          pastRef.current = [];
          futureRef.current = [];
          syncHist();
          setSel(null);
          setDraft(null);
          setCropDraft(null);
          setTextEdit(null);
          setTool((t) => (t === "select" ? "arrow" : t));
        }
        showToast(`Verlauf geladen: ${hist.length} Screenshots`);
      } catch (e) {
        void api.log(`history-load: ${String(e)}`);
      }
    })();
    return () => {
      dead = true;
    };
  }, []);

  /* ----------------------------- History ----------------------------- */

  const snapshot = (d: Doc): Snapshot => ({
    image: d.image,
    crop: { ...d.crop },
    annotations: d.annotations.slice(),
  });

  const syncHist = useCallback(() => {
    setHist({ past: pastRef.current.length, future: futureRef.current.length });
  }, []);

  const record = useCallback(
    (s: Snapshot) => {
      pastRef.current.push(s);
      if (pastRef.current.length > 250) pastRef.current.shift();
      futureRef.current = [];
      syncHist();
    },
    [syncHist],
  );

  const undo = useCallback(() => {
    const s = pastRef.current.pop();
    if (!s) return;
    futureRef.current.push(snapshot(docRef.current));
    setDoc((d) => ({ ...d, image: s.image, crop: s.crop, annotations: s.annotations }));
    setSel(null);
    setCropDraft(null);
    syncHist();
  }, [syncHist]);

  const redo = useCallback(() => {
    const s = futureRef.current.pop();
    if (!s) return;
    pastRef.current.push(snapshot(docRef.current));
    setDoc((d) => ({ ...d, image: s.image, crop: s.crop, annotations: s.annotations }));
    setSel(null);
    setCropDraft(null);
    syncHist();
  }, [syncHist]);

  /* ------------------------------ Toast ------------------------------ */

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  // Auto-Update: kurze Zeit nach dem Start im Feed suchen (falls URL
  // hinterlegt) und bei Fund den Einstellungs-Dialog mit Angebot öffnen.
  useEffect(() => {
    let dead = false;
    const timer = window.setTimeout(() => {
      api
        .checkForUpdate()
        .then((info) => {
          if (dead || !info) return;
          setUpdateInfo(info);
          setSettingsOpen(true);
          showToast(`Update verfügbar: Version ${info.version}`);
        })
        .catch((e) => void api.log(`update-check: ${String(e)}`));
    }, 6000);
    return () => {
      dead = true;
      window.clearTimeout(timer);
    };
  }, [showToast]);

  /* --------------------------- Bild laden ---------------------------- */

  /** Aktuellen Live-Zustand in seinen Verlaufs-Eintrag zurückschreiben. */
  const flushCurrent = (list: HistoryTab[]): HistoryTab[] => {
    const i = tabIndexRef.current;
    if (i < 0 || i >= list.length || !docRef.current.image) return list;
    const copy = [...list];
    copy[i] = {
      ...copy[i],
      image: docRef.current.image,
      crop: { ...docRef.current.crop },
      annotations: docRef.current.annotations,
      past: [...pastRef.current],
      future: [...futureRef.current],
    };
    return copy;
  };

  const applyTabs = (all: HistoryTab[], index: number) => {
    tabsRef.current = all;
    setTabs(all);
    tabIndexRef.current = index;
    setTabIndex(index);
  };

  /** Neuen Eintrag anhängen (Capture oder geöffnetes Bild) und aktivieren. */
  const addTab = (image: DocImage, w: number, h: number, label?: string) => {
    const now = Date.now();
    const entry: HistoryTab = {
      id: uid(),
      image,
      crop: { x: 0, y: 0, w, h },
      annotations: [],
      past: [],
      future: [],
      label: label ?? timeLabel(now),
      created: now,
      checked: true,
    };
    let all = flushCurrent(tabsRef.current);
    all = [...all, entry];
    if (all.length > MAX_TABS) all = all.slice(all.length - MAX_TABS);
    applyTabs(all, all.length - 1);
    resetBlurCache();
    setDoc({ image, crop: { ...entry.crop }, annotations: [] });
    pastRef.current = [];
    futureRef.current = [];
    syncHist();
    setSel(null);
    setDraft(null);
    setCropDraft(null);
    setTextEdit(null);
    setHistoryOpen(false);
    setTool((t) => (t === "select" ? "arrow" : t));
  };

  /** Zwischen zwei Verlaufseinträgen wechseln (Annotationen/Undo bleiben erhalten). */
  const switchTo = (id: string) => {
    const list = tabsRef.current;
    const i = list.findIndex((t) => t.id === id);
    if (i < 0 || i === tabIndexRef.current) return;
    const all = flushCurrent(list);
    const t = all[i];
    applyTabs(all, i);
    resetBlurCache();
    setDoc({ image: t.image, crop: { ...t.crop }, annotations: t.annotations });
    pastRef.current = t.past;
    futureRef.current = t.future;
    syncHist();
    setSel(null);
    setDraft(null);
    setCropDraft(null);
    setTextEdit(null);
    setVideo(null); // Bild anzeigen statt Video
  };

  const goPrev = () => {
    const i = tabIndexRef.current;
    if (i > 0) switchTo(tabsRef.current[i - 1].id);
  };

  const goNext = () => {
    const i = tabIndexRef.current;
    if (i >= 0 && i < tabsRef.current.length - 1) switchTo(tabsRef.current[i + 1].id);
  };

  const toggleCheck = (id: string) => {
    const all = tabsRef.current.map((t) => (t.id === id ? { ...t, checked: !t.checked } : t));
    applyTabs(all, tabIndexRef.current);
  };

  const loadCapture = useCallback(
    async (result?: CaptureResult) => {
      setVideo(null); // Neues Bild übernimmt die Vorschau
      try {
        const b64 = await api.getCaptureB64();
        const img = new Image();
        img.onload = () => {
          addTab(img, img.naturalWidth, img.naturalHeight);
          showToast(`Screenshot geladen (${img.naturalWidth} × ${img.naturalHeight})`);
        };
        img.onerror = () => showToast("Screenshot konnte nicht geladen werden.");
        img.src = `data:image/png;base64,${b64}`;
      } catch (e) {
        showToast(typeof e === "string" ? e : String(e));
      }
      void result;
    },
    [addTab, showToast],
  );

  /** Rückfall: Wenn das Asset-Protokoll die Datei nicht liefert, wird sie
   *  als Base64 eingelesen (garantiert Abspielbarkeit, nur langsamer). */
  const loadVideoFallback = useCallback(() => {
    if (!video || videoFallback.current) return;
    videoFallback.current = true;
    api
      .readFileB64(video.path)
      .then((b64) => setVideoFallbackUrl(`data:video/mp4;base64,${b64}`))
      .catch((e) => void api.log(`video-fallback: ${String(e)}`));
  }, [video]);

  // Rust meldet: Aufnahme fertig / Fehler
  useEffect(() => {
    let dead = false;
    const unlisteners: Array<() => void> = [];
    const reg = <T,>(evt: string, handler: (payload: T) => void) => {
      listen<T>(evt, (e) => handler(e.payload))
        .then((u) => {
          if (dead) u();
          else unlisteners.push(u);
        })
        .catch((e) => void api.log(`listen ${evt}: ${e}`));
    };
    reg<CaptureResult>("capture:ready", (p) => void loadCapture(p));
    reg<string>("capture:error", (msg) => showToast(msg));
    reg<VideoInfo>("video:ready", (p) => {
      setVideo(p);
      showToast(`Video gespeichert: ${p.name}`);
    });
    return () => {
      dead = true;
      unlisteners.forEach((u) => u());
    };
  }, [loadCapture, showToast]);

  /* --------------------------- Fenstergröße -------------------------- */

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      setBox({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const dpr = window.devicePixelRatio || 1;
  const fitScale = (() => {
    if (!doc.image || box.w <= 0 || box.h <= 0) return 1;
    const fit = Math.min((box.w - 40) / doc.crop.w, (box.h - 40) / doc.crop.h);
    return Math.max(0.02, Math.min(fit, 8));
  })();
  const scale = zoom === "fit" ? fitScale : zoom;

  /** Zoomfaktor relativ zum aktuellen Stand ändern. */
  const zoomBy = (f: number) => {
    setZoom((z) => {
      const base = z === "fit" ? fitScale : z;
      return Math.min(8, Math.max(0.05, base * f));
    });
  };
  const zoomByRef = useRef(zoomBy);
  zoomByRef.current = zoomBy;

  // Mausrad über dem Bild zoomt
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!docRef.current.image) return;
      e.preventDefault();
      zoomByRef.current(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  /* ---------------------------- Zeichnen ----------------------------- */

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
    drawScene(ctx, doc, { selectedId: sel, draft, cropDraft });
  }, [doc, sel, draft, cropDraft, scale, dpr]);

  /* ------------------- Vorschau-Leiste (Thumbnails) ------------------ */

  const renderThumbAt = (i: number) => {
    const strip = filmRef.current;
    if (!strip) return;
    const t = tabsRef.current[i];
    const c = strip.querySelectorAll("canvas")[i] as HTMLCanvasElement | undefined;
    if (!t || !c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const d: Doc =
      i === tabIndexRef.current
        ? docRef.current
        : { image: t.image, crop: t.crop, annotations: t.annotations };
    if (!d.image || !d.crop.w || !d.crop.h) return;
    ctx.fillStyle = "#0e0f13";
    ctx.fillRect(0, 0, c.width, c.height);
    const composed = composeDoc(d, false);
    if (!composed) return;
    const sc = Math.min(c.width / d.crop.w, c.height / d.crop.h);
    const w = d.crop.w * sc;
    const h = d.crop.h * sc;
    ctx.drawImage(composed, (c.width - w) / 2, (c.height - h) / 2, w, h);
  };

  // Alle Vorschauen neu zeichnen, wenn sich der Verlauf ändert
  useEffect(() => {
    tabs.forEach((_, i) => renderThumbAt(i));
  }, [tabs, tabIndex]);

  // Aktuelle Vorschau bei Änderungen am Dokument aktualisieren
  useEffect(() => {
    renderThumbAt(tabIndexRef.current);
  }, [doc]);

  // Aktuelles Thumbnail in die Sicht scrollen
  useEffect(() => {
    const strip = filmRef.current;
    if (!strip) return;
    const el = strip.querySelectorAll(".thumb")[tabIndexRef.current] as HTMLElement | undefined;
    el?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }, [tabIndex, tabs.length]);

  /* --------------------------- Hilfen -------------------------------- */

  const toDoc = (e: { clientX: number; clientY: number; currentTarget: HTMLCanvasElement }): Pt => {
    const r = e.currentTarget.getBoundingClientRect();
    // Roh – auch außerhalb der Fläche, damit frei verschoben werden kann
    return {
      x: (e.clientX - r.left) / scale,
      y: (e.clientY - r.top) / scale,
    };
  };

  /** Auf die sichtbare Fläche begrenzen (für neue Zeichnungen/Klicks). */
  const clampPt = (p: Pt): Pt => {
    const d = docRef.current;
    return { x: clamp(p.x, 0, d.crop.w), y: clamp(p.y, 0, d.crop.h) };
  };

  /**
   * Muss das Dokument wachsen, damit die Box vollständig sichtbar wird?
   * Rechts/unten wird das Fenster erweitert – der Bereich jenseits der
   * Quellaufnahme bleibt transparent. Links/oben wandert der Ursprung,
   * alle Annotationen werden um den Versatz mitgeschoben.
   * Liefert null, wenn nichts zu wachsen ist.
   */
  const ensureVisible = (
    box: Rect,
  ): { shiftX: number; shiftY: number; crop: Crop } | null => {
    const c = docRef.current.crop;
    const gL = Math.max(0, Math.round(-box.x));
    const gT = Math.max(0, Math.round(-box.y));
    const gR = Math.max(0, Math.round(box.x + box.w - c.w));
    const gB = Math.max(0, Math.round(box.y + box.h - c.h));
    if (gL === 0 && gT === 0 && gR === 0 && gB === 0) return null;
    return {
      shiftX: gL,
      shiftY: gT,
      crop: { x: c.x - gL, y: c.y - gT, w: c.w + gL + gR, h: c.h + gT + gB },
    };
  };

  const styleNow = (): Style => ({
    color,
    width: strokeWidth,
    size: fontSize,
    strength: blurStrength,
  });

  const makeDraft = (t: ToolId, inter: DrawInter, p: Pt, s: Style): Annotation | null => {
    switch (t) {
      case "arrow":
      case "line":
        return {
          id: "draft",
          type: t,
          x1: inter.start.x,
          y1: inter.start.y,
          x2: p.x,
          y2: p.y,
          color: s.color,
          width: s.width,
        };
      case "pen":
        return { id: "draft", type: "pen", points: [...inter.points], color: s.color, width: s.width };
      case "rect":
      case "ellipse":
      case "highlight":
      case "blackout": {
        const r = normRect(inter.start.x, inter.start.y, p.x, p.y);
        return { id: "draft", type: t, ...r, color: s.color, width: s.width };
      }
      case "blur": {
        const r = normRect(inter.start.x, inter.start.y, p.x, p.y);
        return { id: "draft", type: "blur", ...r, strength: s.strength };
      }
      default:
        return null;
    }
  };

  const pushPoint = (inter: DrawInter, p: Pt) => {
    const pts = inter.points;
    if (pts.length >= 2) {
      const lx = pts[pts.length - 2];
      const ly = pts[pts.length - 1];
      if (Math.hypot(p.x - lx, p.y - ly) < 1.2) return;
    }
    inter.points.push(p.x, p.y);
  };

  const drawIsBigEnough = (t: ToolId, inter: DrawInter, p: Pt, a: Annotation | null): boolean => {
    if (!a) return false;
    switch (a.type) {
      case "arrow":
      case "line":
        return Math.hypot(p.x - inter.start.x, p.y - inter.start.y) >= 4;
      case "pen":
        return inter.points.length >= 6;
      case "rect":
      case "ellipse":
      case "highlight":
      case "blackout":
      case "blur":
        return a.w >= 3 && a.h >= 3;
      default:
        return true;
    }
  };

  const addAnn = (a: Annotation) => {
    record(snapshot(docRef.current));
    setDoc((prev) => ({ ...prev, annotations: [...prev.annotations, a] }));
  };

  const deleteSelected = () => {
    const id = sel;
    if (!id) return;
    const d = docRef.current;
    if (!d.annotations.some((a) => a.id === id)) {
      setSel(null);
      return;
    }
    record(snapshot(d));
    setDoc((prev) => ({ ...prev, annotations: prev.annotations.filter((a) => a.id !== id) }));
    setSel(null);
  };

  /* --------------------------- Texteingabe --------------------------- */

  const beginTextEdit = (p: Pt, existingId: string | null) => {
    const d = docRef.current;
    const pre = snapshot(d);
    let x = p.x;
    let y = p.y;
    let text = "";
    let size = fontSize;
    let col = color;

    if (existingId) {
      const a = d.annotations.find((v) => v.id === existingId);
      if (a && a.type === "text") {
        x = a.x;
        y = a.y;
        text = a.text;
        size = a.size;
        col = a.color;
      }
      setDoc((prev) => ({ ...prev, annotations: prev.annotations.filter((v) => v.id !== existingId) }));
      setSel(null);
    }

    cancelTextRef.current = false;
    setTextEdit({ x, y, text, color: col, size, editId: existingId, preDoc: pre });
  };

  const commitTextEdit = (finalText: string) => {
    const te = textEdit;
    setTextEdit(null);
    if (!te) return;

    if (finalText.trim() === "") {
      if (te.editId) {
        // Leeres Ergebnis → vorherigen Zustand wiederherstellen
        setDoc((prev) => ({ ...prev, crop: te.preDoc.crop, annotations: te.preDoc.annotations }));
      }
      return;
    }

    const id = te.editId ?? uid();
    record(te.preDoc);
    setDoc((prev) => ({
      ...prev,
      annotations: [
        ...prev.annotations.filter((a) => a.id !== te.editId),
        { id, type: "text", x: te.x, y: te.y, text: finalText, color: te.color, size: te.size },
      ],
    }));
    if (te.editId) setSel(id);
  };

  const cancelTextEdit = () => {
    const te = textEdit;
    setTextEdit(null);
    if (te?.editId) {
      setDoc((prev) => ({ ...prev, crop: te.preDoc.crop, annotations: te.preDoc.annotations }));
    }
  };

  /* ---------------------------- Zuschneiden -------------------------- */

  const applyCrop = () => {
    const cd = cropDraft;
    const d = docRef.current;
    if (!cd || !d.image) return;
    const c = d.crop;
    const raw = clampRect(cd, { x: 0, y: 0, w: c.w, h: c.h });
    // Ganzzahlige Pixelkoordinaten – Fließkommazahlen würden sich in
    // Maßangaben und Canvas-Abmessungen fortpflanzen.
    const rx = Math.min(Math.max(0, Math.round(raw.x)), Math.max(0, c.w - 1));
    const ry = Math.min(Math.max(0, Math.round(raw.y)), Math.max(0, c.h - 1));
    const r = {
      x: rx,
      y: ry,
      w: Math.min(Math.max(1, Math.round(raw.x + raw.w) - rx), c.w - rx),
      h: Math.min(Math.max(1, Math.round(raw.y + raw.h) - ry), c.h - ry),
    };
    setCropDraft(null);
    if (r.w < 4 || r.h < 4) return;

    const ctx = canvasRef.current?.getContext("2d") ?? null;
    record(snapshot(d));
    const kept = d.annotations
      .map((a) => translate(a, -r.x, -r.y))
      .filter((a) => !ctx || intersects(annBounds(ctx, a), { x: 0, y: 0, w: r.w, h: r.h }));
    setDoc({
      ...d,
      crop: { x: c.x + r.x, y: c.y + r.y, w: r.w, h: r.h },
      annotations: kept,
    });
    setSel(null);
    resetBlurCache();
    showToast(`Zugeschnitten: ${r.w} × ${r.h} px`);
  };

  /* -------------------------- Zeiger-Events -------------------------- */

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = docRef.current;
    if (!d.image || textEdit) return;
    if (e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* z.B. synthetische Events ohne aktiven Pointer */
    }
    const p = toDoc(e);

    if (tool === "select") {
      const ctx = e.currentTarget.getContext("2d");
      // 1) Griffpunkt der ausgewählten Form?
      const current = d.annotations.find((a) => a.id === sel);
      if (current && ctx && isResizable(current.type)) {
        const b = annBounds(ctx, current);
        const tol = 10 / scale;
        const idx = cornersOf(b).findIndex(
          ([hx, hy]) => Math.abs(p.x - hx) <= tol && Math.abs(p.y - hy) <= tol,
        );
        if (idx >= 0) {
          interRef.current = {
            kind: "resize",
            id: current.id,
            corner: idx,
            start: p,
            origin: snapshot(d),
            moved: false,
          };
          return;
        }
      }
      // 2) Annotation unter dem Zeiger?
      const hit = ctx ? hitTest(ctx, d, p.x, p.y, 9 / scale) : null;
      if (hit) {
        setSel(hit.id);
        interRef.current = { kind: "drag", id: hit.id, start: p, origin: snapshot(d), moved: false };
      } else {
        setSel(null);
        interRef.current = null;
      }
      return;
    }

    if (tool === "text") {
      beginTextEdit(clampPt(p), null);
      return;
    }
    if (tool === "marker") {
      const nums = d.annotations.filter((a) => a.type === "marker").map((a) => (a.type === "marker" ? a.n : 0));
      const n = nums.length ? Math.max(...nums) + 1 : 1;
      const pc = clampPt(p);
      addAnn({ id: uid(), type: "marker", x: pc.x, y: pc.y, n, color, size: fontSize });
      return;
    }
    if (tool === "crop") {
      interRef.current = { kind: "crop", start: p };
      setCropDraft(normRect(p.x, p.y, p.x, p.y));
      return;
    }

    const ps = clampPt(p);
    const inter: DrawInter = { kind: "draw", start: ps, points: [ps.x, ps.y] };
    interRef.current = inter;
    setDraft(makeDraft(tool, inter, ps, styleNow()));
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const inter = interRef.current;
    if (!inter || textEdit) return;
    const p = toDoc(e);

    if (inter.kind === "draw") {
      const pc = clampPt(p);
      if (tool === "pen") pushPoint(inter, pc);
      setDraft(makeDraft(tool, inter, pc, styleNow()));
    } else if (inter.kind === "crop") {
      setCropDraft(normRect(inter.start.x, inter.start.y, p.x, p.y));
    } else if (inter.kind === "drag") {
      const dx = p.x - inter.start.x;
      const dy = p.y - inter.start.y;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) inter.moved = true;
      if (!inter.moved) return;
      const id = inter.id;
      const base = inter.origin.annotations;
      // Ziel-Box prüfen – Dokument wächst bei Bedarf (rechts/unten
      // transparent, links/oben wandert der Ursprung mit)
      const moved = base.map((a) => (a.id === id ? translate(a, dx, dy) : a));
      const target = moved.find((a) => a.id === id);
      const ctx = e.currentTarget.getContext("2d");
      const grow = target && ctx ? ensureVisible(annBounds(ctx, target)) : null;
      const sx = grow ? grow.shiftX : 0;
      const sy = grow ? grow.shiftY : 0;
      setDoc((prev) => ({
        ...prev,
        crop: grow ? grow.crop : prev.crop,
        annotations: moved.map((a) => (sx || sy ? translate(a, sx, sy) : a)),
      }));
    } else if (inter.kind === "resize") {
      const ctx = e.currentTarget.getContext("2d");
      const a0 = inter.origin.annotations.find((x) => x.id === inter.id);
      if (!ctx || !a0) return;
      const b0 = annBounds(ctx, a0);
      // Anker = gegenüberliegende Ecke (bleibt fix)
      const [ax, ay] = cornersOf(b0)[(inter.corner + 2) % 4];
      let geom: { x: number; y: number; w: number; h: number };
      let patched: Annotation;
      if (a0.type === "image") {
        // Bilder behalten das Seitenverhältnis
        const aspect = a0.w / Math.max(1, a0.h);
        const nw = Math.max(16, Math.abs(p.x - ax));
        const nh = Math.max(16, nw / aspect);
        geom = {
          x: Math.round(p.x < ax ? ax - nw : ax),
          y: Math.round(p.y < ay ? ay - nh : ay),
          w: Math.round(nw),
          h: Math.round(nh),
        };
        patched = { ...a0, ...geom };
      } else if (
        a0.type === "rect" ||
        a0.type === "ellipse" ||
        a0.type === "highlight" ||
        a0.type === "blackout" ||
        a0.type === "blur"
      ) {
        const r = normRect(ax, ay, p.x, p.y);
        if (r.w < 4 || r.h < 4) return;
        geom = { x: r.x, y: r.y, w: r.w, h: r.h };
        patched = { ...a0, ...geom };
      } else {
        return; // nicht skalierbar (isResizable sollte das ausschließen)
      }
      // Ziel-Box prüfen – Dokument wächst bei Bedarf
      const geom0 = { ...geom };
      const grow = ensureVisible(geom);
      const sx = grow ? grow.shiftX : 0;
      const sy = grow ? grow.shiftY : 0;
      geom.x += sx;
      geom.y += sy;
      if (sx !== 0 || sy !== 0 || geom0.x !== b0.x || geom0.y !== b0.y || Math.abs(geom0.w - b0.w) > 0.5 || Math.abs(geom0.h - b0.h) > 0.5) {
        patched = { ...a0, ...geom };
        inter.moved = true;
        const id = inter.id;
        const base = inter.origin.annotations;
        setDoc((prev) => ({
          ...prev,
          crop: grow ? grow.crop : prev.crop,
          annotations: base.map((x) =>
            x.id === id ? patched : sx || sy ? translate(x, sx, sy) : x,
          ),
        }));
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const inter = interRef.current;
    interRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* egal */
    }
    if (!inter || textEdit) return;
    const p = toDoc(e);

    if (inter.kind === "draw") {
      if (tool === "pen") pushPoint(inter, p);
      const a = makeDraft(tool, inter, p, styleNow());
      setDraft(null);
      if (drawIsBigEnough(tool, inter, p, a) && a) addAnn(a);
      return;
    }

    if (inter.kind === "crop") {
      setCropDraft(normRect(inter.start.x, inter.start.y, p.x, p.y));
      return;
    }

    // drag / resize
    if (inter.moved) {
      record(inter.origin);
    }
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (tool !== "select" || !docRef.current.image) return;
    const p = toDoc(e);
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    const a = hitTest(ctx, docRef.current, p.x, p.y, 9 / scale);
    if (a && a.type === "text") beginTextEdit(p, a.id);
  };

  /* ---------------------------- Tastatur ----------------------------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Einfügen-Dialog: Esc schließt, sonst keine Kürzel
      if (pastePending) {
        if (e.key === "Escape") {
          e.preventDefault();
          setPastePending(null);
        }
        return;
      }
      // Einstellungs-Dialog hat eigene Tastaturlogik
      if (settingsOpen) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.tagName === "SELECT" || t.isContentEditable)
      ) {
        return;
      }
      // Verlauf: Alt + Pfeiltasten
      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        goPrev();
        return;
      }
      if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        goNext();
        return;
      }
      const mod = e.ctrlKey || e.metaKey;

      if (mod && !e.altKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && !e.altKey && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
        return;
      }
      if (mod && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveImage();
        return;
      }
      if (mod && !e.altKey && e.key.toLowerCase() === "c") {
        if (docRef.current.image) {
          e.preventDefault();
          void copyImage();
        }
        return;
      }
      if (mod && !e.altKey && e.key.toLowerCase() === "v") {
        e.preventDefault();
        void pasteFromClipboard(e.shiftKey);
        return;
      }
      if (e.key === "Escape") {
        if (cropDraft) setCropDraft(null);
        else if (sel) setSel(null);
        return;
      }
      if (e.key === "Enter") {
        if (cropDraft) {
          e.preventDefault();
          applyCrop();
        }
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (sel) {
          e.preventDefault();
          deleteSelected();
        }
        return;
      }
      if (mod || e.altKey) return;
      const nt = KEY_TOOLS[e.key.toLowerCase()];
      if (nt) {
        e.preventDefault();
        selectTool(nt);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /* --------------------------- Aktionen ------------------------------ */

  const selectTool = (t: ToolId) => {
    setTool(t);
    setDraft(null);
    setCropDraft(null);
    setTextEdit(null);
    if (t === "highlight") setColor("#ffcc00");
    if (t === "blackout") setColor("#000000");
    if (t !== "select") setSel(null);
  };

  const changeColor = (c: string) => {
    setColor(c);
    const id = sel;
    if (!id) return;
    const d = docRef.current;
    const a = d.annotations.find((v) => v.id === id);
    if (!a || a.type === "blur" || a.type === "image") return;
    record(snapshot(d));
    setDoc((prev) => ({
      ...prev,
      annotations: prev.annotations.map((v) => (v.id === id ? { ...v, color: c } : v)),
    }));
  };

  const changeStrokeWidth = (w: number) => {
    setStrokeWidth(w);
    const id = sel;
    if (!id) return;
    const d = docRef.current;
    const a = d.annotations.find((v) => v.id === id);
    if (!a || !["arrow", "line", "pen", "rect", "ellipse"].includes(a.type)) return;
    record(snapshot(d));
    setDoc((prev) => ({
      ...prev,
      annotations: prev.annotations.map((v) => (v.id === id ? { ...v, width: w } : v)),
    }));
  };

  const changeFontSize = (n: number) => {
    setFontSize(n);
    const id = sel;
    if (!id) return;
    const d = docRef.current;
    const a = d.annotations.find((v) => v.id === id);
    if (!a || (a.type !== "text" && a.type !== "marker")) return;
    record(snapshot(d));
    setDoc((prev) => ({
      ...prev,
      annotations: prev.annotations.map((v) => (v.id === id ? { ...v, size: n } : v)),
    }));
  };

  const newCapture = () => {
    void api.newCapture().catch((e) => showToast(typeof e === "string" ? e : String(e)));
  };

  const openImage = async () => {
    try {
      const target = await api.pickOpenPath();
      if (!target) return;
      const b64 = await api.readFileB64(target.path);
      const img = new Image();
      img.onload = () => {
        addTab(img, img.naturalWidth, img.naturalHeight);
        showToast("Bild geöffnet");
      };
      img.onerror = () => showToast("Das Bild konnte nicht geladen werden.");
      img.src = `data:${target.mime};base64,${b64}`;
    } catch (e) {
      showToast(typeof e === "string" ? e : String(e));
    }
  };

  /** Ein Dokument (z. B. Verlaufseintrag) rendern – Basis + Annotationen. */
  const composeDoc = (d: Doc, fillWhite: boolean): HTMLCanvasElement | null => {
    if (!d.image) return null;
    const c = document.createElement("canvas");
    c.width = d.crop.w;
    c.height = d.crop.h;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    if (fillWhite) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);
    }
    drawScene(ctx, d, {});
    return c;
  };

  const compose = (fillWhite: boolean) => composeDoc(docRef.current, fillWhite);

  /** Ausgewählte Verlaufseintraege zu einem Bild zusammenfuehren. */
  const combineSelected = () => {
    const all = flushCurrent(tabsRef.current);
    applyTabs(all, tabIndexRef.current);
    const chosen = all.filter((t) => t.checked);
    if (chosen.length < 2) return;

    const parts: HTMLCanvasElement[] = [];
    for (const t of chosen) {
      const c = composeDoc({ image: t.image, crop: t.crop, annotations: t.annotations }, false);
      if (c) parts.push(c);
    }
    if (parts.length < 2) return;

    const vertical = combineDir === "v";
    const W = vertical
      ? Math.max(...parts.map((p) => p.width))
      : parts.reduce((s, p) => s + p.width, 0);
    const H = vertical
      ? parts.reduce((s, p) => s + p.height, 0)
      : Math.max(...parts.map((p) => p.height));

    const out = document.createElement("canvas");
    out.width = W;
    out.height = H;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, W, H);
    let x = 0;
    let y = 0;
    for (const p of parts) {
      if (vertical) {
        ctx.drawImage(p, Math.round((W - p.width) / 2), y);
        y += p.height;
      } else {
        ctx.drawImage(p, x, Math.round((H - p.height) / 2));
        x += p.width;
      }
    }

    addTab(out, W, H, `Kombination (${parts.length})`);
    showToast(`Kombination erstellt: ${W} × ${H} px aus ${parts.length} Screenshots`);
    // Dauerhaft im Verlauf ablegen (Pictures\LuxPic)
    void (async () => {
      try {
        const b64 = await toB64(out, "image/png");
        await api.saveToHistory(b64);
      } catch (e) {
        showToast(
          `Kombination konnte nicht im Verlauf gespeichert werden: ${typeof e === "string" ? e : String(e)}`,
        );
      }
    })();
  };

  const toB64 = async (canvas: HTMLCanvasElement, type: string, quality?: number): Promise<string> => {
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, type, quality));
    if (!blob) throw new Error("Das Bild konnte nicht kodiert werden.");
    const buf = new Uint8Array(await blob.arrayBuffer());
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < buf.length; i += chunk) {
      binary += String.fromCharCode(...buf.subarray(i, i + chunk));
    }
    return btoa(binary);
  };

  const copyImage = async () => {
    try {
      const c = compose(false);
      if (!c) return;
      const b64 = await toB64(c, "image/png");
      await api.copyImage(b64);
      showToast("In die Zwischenablage kopiert");
    } catch (e) {
      showToast(typeof e === "string" ? e : String(e));
    }
  };

  /**
   * Bild aus der Zwischenablage (Strg+V).
   * - Mit offenem Bild: Platzierungs-Dialog (übereinander / unten / oben)
   * - Strg+Shift+V oder kein Bild offen: als neuer Verlaufseintrag
   */
  const pasteFromClipboard = async (asNew: boolean) => {
    try {
      const clip = await api.readClipboardImage();
      if (!clip) {
        showToast("Die Zwischenablage enthält kein Bild.");
        return;
      }
      const img = new Image();
      img.onload = () => {
        const d = docRef.current;
        if (!asNew && d.image) {
          setPastePending(img);
        } else {
          addTab(img, img.naturalWidth, img.naturalHeight);
          showToast(
            `Aus der Zwischenablage eingefügt (${img.naturalWidth} × ${img.naturalHeight})`,
          );
        }
      };
      img.onerror = () =>
        showToast("Das Bild aus der Zwischenablage konnte nicht geladen werden.");
      img.src = `data:image/png;base64,${clip.b64}`;
    } catch (e) {
      showToast(typeof e === "string" ? e : String(e));
    }
  };

  /** Platzierung nach dem Einfügen-Dialog. */
  const applyPaste = (mode: PasteMode) => {
    const img = pastePending;
    if (!img) return;
    const d = docRef.current;
    setPastePending(null);
    if (mode === "over") {
      if (d.image) pasteAsObject(d, img);
      return;
    }
    stackPaste(d, img, mode);
  };

  /**
   * Clipboard-Bild flach unter (mode "below") oder über ("above") das
   * offene Bild setzen. Die Breite bleibt konstant – das Clipboard-Bild
   * wird auf die Breite skaliert (nie vergrößert). Beim Einfügen oben
   * rutscht der alte Inhalt mitsamt allen Annotationen nach unten.
   */
  const stackPaste = (d: Doc, clip: HTMLImageElement, mode: "below" | "above") => {
    if (!d.image) return;
    const oldW = d.crop.w;
    const oldH = d.crop.h;
    const s = Math.min(1, oldW / clip.naturalWidth);
    const w = Math.max(1, Math.round(clip.naturalWidth * s));
    const h = Math.max(1, Math.round(clip.naturalHeight * s));
    const newH = oldH + h;
    const x = Math.round((oldW - w) / 2);

    const out = document.createElement("canvas");
    out.width = oldW;
    out.height = newH;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, oldW, newH);
    const base = composeDoc(d, false);
    if (mode === "below") {
      if (base) ctx.drawImage(base, 0, 0);
      ctx.drawImage(clip, x, oldH, w, h);
    } else {
      ctx.drawImage(clip, x, 0, w, h);
      if (base) ctx.drawImage(base, 0, h);
    }

    record(snapshot(docRef.current));
    setDoc((prev) => ({
      ...prev,
      image: out,
      crop: { x: 0, y: 0, w: oldW, h: newH },
      annotations:
        mode === "above" ? prev.annotations.map((a) => translate(a, 0, h)) : prev.annotations,
    }));
    resetBlurCache();
    setSel(null);
    showToast(
      `${mode === "below" ? "Unten" : "Oben"} eingefügt (${oldW} × ${newH} px) – Strg+Z macht rückgängig`,
    );
  };

  /** Auswahl in der Zeichenreihenfolge verschieben (1 = nach vorn). */
  const moveSelectionLayer = (dir: 1 | -1) => {
    const id = sel;
    if (!id) return;
    const d = docRef.current;
    const idx = d.annotations.findIndex((a) => a.id === id);
    const to = idx + dir;
    if (idx < 0 || to < 0 || to >= d.annotations.length) return;
    record(snapshot(d));
    setDoc((prev) => {
      const arr = prev.annotations.slice();
      const [item] = arr.splice(idx, 1);
      arr.splice(to, 0, item);
      return { ...prev, annotations: arr };
    });
  };

  /**
   * Clipboard-Bild als verschiebbares Objekt ins offene Bild einfügen:
   * zentriert, maximal in Bildgröße skaliert, direkt ausgewählt.
   */
  const pasteAsObject = (d: Doc, clipImg: HTMLImageElement) => {
    const s = Math.min(
      1,
      d.crop.w / clipImg.naturalWidth,
      d.crop.h / clipImg.naturalHeight,
    );
    const w = Math.max(1, Math.round(clipImg.naturalWidth * s));
    const h = Math.max(1, Math.round(clipImg.naturalHeight * s));
    const x = Math.round((d.crop.w - w) / 2);
    const y = Math.round((d.crop.h - h) / 2);

    const id = uid();
    record(snapshot(docRef.current));
    setDoc((prev) => ({
      ...prev,
      annotations: [...prev.annotations, { id, type: "image", x, y, w, h, image: clipImg }],
    }));
    setTool("select");
    setSel(id);
    showToast(
      s < 1
        ? "Bild eingefügt (verkleinert) – jetzt mit der Maus verschieben"
        : "Bild eingefügt – jetzt mit der Maus verschieben",
    );
  };

  const defaultFileName = () => {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    return `LuxPic_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(
      d.getMinutes(),
    )}${p(d.getSeconds())}.png`;
  };

  const saveImage = async () => {
    try {
      if (!docRef.current.image) return;
      const target = await api.pickSavePath(defaultFileName());
      if (!target) return;
      const jpg = target.format === "jpg";
      const c = compose(jpg);
      if (!c) return;
      const b64 = await toB64(c, jpg ? "image/jpeg" : "image/png", 0.92);
      await api.write(target.path, b64);
      const short = target.path.split(/[\\/]/).pop() ?? target.path;
      showToast(`Gespeichert: ${short}`);
    } catch (e) {
      showToast(typeof e === "string" ? e : String(e));
    }
  };

  /* ----------------------------- Render ------------------------------ */

  const selAnn = doc.annotations.find((a) => a.id === sel) ?? null;
  const selectedToolContext = (selAnn?.type ?? null) as ToolId | null;
  const selIndex = sel ? doc.annotations.findIndex((a) => a.id === sel) : -1;

  const historyUi: HistoryUi = {
    count: tabs.length,
    index: Math.max(0, tabIndex),
    open: historyOpen,
    dir: combineDir,
    items: tabs.map((t, i) => ({
      id: t.id,
      name: t.label,
      sub: `${i === tabIndex ? doc.crop.w : t.crop.w} × ${
        i === tabIndex ? doc.crop.h : t.crop.h
      } px${i === tabIndex ? " · aktuell" : ""}`,
      checked: t.checked,
      current: i === tabIndex,
    })),
    combineCount: tabs.filter((t) => t.checked).length,
    onPrev: goPrev,
    onNext: goNext,
    onToggleOpen: () => setHistoryOpen((o) => !o),
    onClose: () => setHistoryOpen(false),
    onSwitch: switchTo,
    onCheck: toggleCheck,
    onCombine: combineSelected,
    onToggleDir: () => setCombineDir((d) => (d === "v" ? "h" : "v")),
  };
  const cursor =
    tool === "select" ? "default" : tool === "text" ? "text" : tool === "marker" ? "crosshair" : "crosshair";
  const canvasW = Math.max(1, Math.round(doc.crop.w * scale));
  const canvasH = Math.max(1, Math.round(doc.crop.h * scale));

  return (
    <div className="editor">
      <Toolbar
        tool={tool}
        onTool={selectTool}
        color={color}
        onColor={changeColor}
        strokeWidth={strokeWidth}
        onStrokeWidth={changeStrokeWidth}
        fontSize={fontSize}
        onFontSize={changeFontSize}
        blurStrength={blurStrength}
        onBlurStrength={setBlurStrength}
        selectedToolContext={selectedToolContext}
        hasImage={!video && !!doc.image}
        canUndo={hist.past > 0}
        canRedo={hist.future > 0}
        onUndo={undo}
        onRedo={redo}
        onCopy={() => void copyImage()}
        onSave={() => void saveImage()}
        onOpen={() => void openImage()}
        onNew={newCapture}
        cropPending={!!cropDraft}
        onCropApply={applyCrop}
        onCropCancel={() => setCropDraft(null)}
        hotkeyDisplay={accelToDisplay(hotkey)}
        onSettings={() => setSettingsOpen(true)}
        history={historyUi}
        selection={
          selAnn && tool === "select" && selIndex >= 0
            ? {
                // Nach vorn = höherer Index (wird zuletzt gezeichnet)
                canRaise: selIndex < doc.annotations.length - 1,
                canLower: selIndex > 0,
              }
            : null
        }
        onRaise={() => moveSelectionLayer(1)}
        onLower={() => moveSelectionLayer(-1)}
      />


      <div className="content" ref={containerRef}>
        {video ? (
          <div className="video-wrap">
            <video
              key={video.path}
              controls
              preload="metadata"
              src={videoUrl}
              onError={() => void loadVideoFallback()}
            />
            <div className="video-meta">
              <strong>{video.name}</strong>
              <span>
                {video.width} × {video.height} px · {video.seconds.toFixed(1)} s ·{" "}
                {video.frames} Frames
              </span>
            </div>
          </div>
        ) : doc.image ? (
          <div className="canvas-wrap" style={{ width: canvasW, height: canvasH }}>
            <canvas
              ref={canvasRef}
              width={Math.max(1, Math.round(doc.crop.w * scale * dpr))}
              height={Math.max(1, Math.round(doc.crop.h * scale * dpr))}
              style={{ width: canvasW, height: canvasH, cursor }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onDoubleClick={onDoubleClick}
            />
            {textEdit && (
              <textarea
                className="text-editor"
                autoFocus
                spellCheck={false}
                value={textEdit.text}
                placeholder="Text eingeben …"
                style={{
                  left: textEdit.x * scale,
                  top: textEdit.y * scale,
                  fontSize: textEdit.size * scale,
                  color: textEdit.color,
                  width: `${(Math.max(4, ...textEdit.text.split("\n").map((l) => l.length)) * textEdit.size * 0.62 + 18) * scale}px`,
                  minHeight: textEdit.size * 1.5 * scale,
                }}
                onChange={(e) => setTextEdit((t) => (t ? { ...t, text: e.target.value } : t))}
                onBlur={(e) => {
                  if (cancelTextRef.current) {
                    cancelTextRef.current = false;
                    cancelTextEdit();
                  } else {
                    commitTextEdit(e.currentTarget.value);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    cancelTextRef.current = true;
                    e.currentTarget.blur();
                  } else if (e.key === "Enter" && (e.shiftKey || e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    e.currentTarget.blur();
                  } else if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    e.currentTarget.blur();
                  }
                  e.stopPropagation();
                }}
                onPointerDown={(e) => e.stopPropagation()}
              />
            )}
          </div>
        ) : (
          <div className="empty">
            <div className="empty-card">
              <div className="logo">
                Lux<span>Pic</span>
              </div>
              <p>Bildschirmbereich aufnehmen und direkt bearbeiten.</p>
              <div className="empty-actions">
                <button type="button" className="tbtn primary big" onClick={newCapture}>
                  <IconCamera size={20} />
                  <span>Screenshot aufnehmen</span>
                  <HotkeyChips accel={hotkey} className="hotkeys" />
                </button>
                <button type="button" className="tbtn big" onClick={() => void openImage()}>
                  <IconOpen size={20} />
                  <span>Bild öffnen …</span>
                </button>
              </div>
              <p className="hint">
                Nach dem Schließen des Editors läuft LuxPic im Tray weiter – der Hotkey bleibt aktiv.
              </p>
            </div>
          </div>
        )}
      </div>

      {tabs.length > 0 && (
        <div className="filmstrip" ref={filmRef}>
          {tabs.map((t, i) => (
            <button
              key={t.id}
              type="button"
              className={`thumb ${i === tabIndex ? "current" : ""}`}
              onClick={() => switchTo(t.id)}
              title={`${t.label} – ${i === tabIndex ? doc.crop.w : t.crop.w} × ${
                i === tabIndex ? doc.crop.h : t.crop.h
              } px`}
            >
              <canvas width={96} height={54} />
              <span className="thumb-cap">{t.label}</span>
            </button>
          ))}
        </div>
      )}

      <footer className="statusbar">
        <span className="status-tool">
          {video
            ? `Video · ${video.name}`
            : doc.image
              ? `${labelOf(tool)} · ${TOOL_HINTS[tool]}`
              : "Bereit"}
        </span>
        <span className="spacer" />
        {video && (
          <span>
            {video.width} × {video.height} px · {video.frames} Frames
          </span>
        )}
        {doc.image && !video && (
          <>
            <span>
              {doc.crop.w} × {doc.crop.h} px
            </span>
            <span className="zoom-group" role="group" aria-label="Zoom">
              <button
                type="button"
                className="tbtn tiny"
                title="Kleiner (Mausrad über dem Bild)"
                onClick={() => zoomBy(1 / 1.25)}
              >
                −
              </button>
              <button
                type="button"
                className="tbtn tiny zoom-value"
                title="Auf Anpassen zurücksetzen"
                onClick={() => setZoom("fit")}
              >
                {Math.round(scale * 100)} %
              </button>
              <button
                type="button"
                className="tbtn tiny"
                title="Größer (Mausrad über dem Bild)"
                onClick={() => zoomBy(1.25)}
              >
                +
              </button>
            </span>
          </>
        )}
        <span className="hotkey-note">
          <HotkeyChips accel={hotkey} className="chips" /> Neue Aufnahme
        </span>
      </footer>

      {toast && <div className="toast">{toast}</div>}

      <SettingsDialog
        open={settingsOpen}
        hotkey={hotkey}
        defaultHotkey={hotkeyDefault}
        initialUpdate={updateInfo}
        onClose={() => setSettingsOpen(false)}
        onSaved={(a) => {
          setHotkey(a);
          showToast(`Hotkey geändert: ${accelToDisplay(a)}`);
        }}
      />

      {pastePending && (
        <PasteDialog
          width={pastePending.naturalWidth}
          height={pastePending.naturalHeight}
          onChoose={applyPaste}
          onCancel={() => setPastePending(null)}
        />
      )}
    </div>
  );
}

const LABELS: Record<ToolId, string> = {
  select: "Auswählen",
  arrow: "Pfeil",
  pen: "Freihand",
  line: "Linie",
  rect: "Rechteck",
  ellipse: "Ellipse",
  highlight: "Hervorheben",
  text: "Text",
  marker: "Nummerierung",
  blur: "Unschärfe",
  blackout: "Schwärzen",
  crop: "Zuschneiden",
};

function labelOf(t: ToolId): string {
  return LABELS[t] ?? t;
}
