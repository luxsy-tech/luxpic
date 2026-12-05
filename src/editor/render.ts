//! Zeichnet das Dokument (Bild + Annotationen) auf ein Canvas und
//! enthält Treffertest-/Geometrie-Hilfen für den Editor.

import type { Annotation, Crop, Doc, DocImage, Rect } from "../types";

const TEXT_FONT = '"Segoe UI", system-ui, -apple-system, sans-serif';

/* ------------------------------------------------------------------ */
/* Blur-Cache: pro Bild/Ausschnitt/Stärke wird die unscharfe Variante  */
/* des Basisbildes nur einmal berechnet.                               */
/* ------------------------------------------------------------------ */

let cacheImage: DocImage | null = null;
let cacheCropKey = "";
let cacheMap = new Map<number, HTMLCanvasElement>();

export function resetBlurCache(): void {
  cacheImage = null;
  cacheCropKey = "";
  cacheMap = new Map();
}

/** Randbreite, die das Blur-Canvas über das Bild hinaus wächst. */
function blurMargin(strength: number): number {
  return Math.min(strength * 2, 48);
}

function blurredBase(doc: Doc, strength: number): HTMLCanvasElement | null {
  const img = doc.image;
  if (!img) return null;
  const c = doc.crop;
  const key = `${c.x},${c.y},${c.w},${c.h}`;
  if (cacheImage !== img || cacheCropKey !== key) {
    cacheImage = img;
    cacheCropKey = key;
    cacheMap = new Map();
  }
  const hit = cacheMap.get(strength);
  if (hit) return hit;

  const m = blurMargin(strength);
  const canvas = document.createElement("canvas");
  canvas.width = c.w + m * 2;
  canvas.height = c.h + m * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.filter = `blur(${strength}px)`;
  // Bild natürlicher Größe an Position (-crop + Rand) zeichnen:
  // so liegt Punkt (crop.x, crop.y) des Originals exakt auf (m, m).
  ctx.drawImage(img, m - c.x, m - c.y);
  ctx.filter = "none";
  cacheMap.set(strength, canvas);
  return canvas;
}

/* ------------------------------------------------------------------ */
/* Geometrie-Hilfen                                                    */
/* ------------------------------------------------------------------ */

export function normRect(x: number, y: number, x2: number, y2: number): Rect {
  return {
    x: Math.min(x, x2),
    y: Math.min(y, y2),
    w: Math.abs(x2 - x),
    h: Math.abs(y2 - y),
  };
}

export function clampRect(r: Rect, bounds: Rect): Rect {
  const x = Math.max(bounds.x, Math.min(r.x, bounds.x + bounds.w));
  const y = Math.max(bounds.y, Math.min(r.y, bounds.y + bounds.h));
  const x2 = Math.max(x, Math.min(r.x + r.w, bounds.x + bounds.w));
  const y2 = Math.max(y, Math.min(r.y + r.h, bounds.y + bounds.h));
  return { x, y, w: x2 - x, h: y2 - y };
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function translate(a: Annotation, dx: number, dy: number): Annotation {
  switch (a.type) {
    case "arrow":
    case "line":
      return { ...a, x1: a.x1 + dx, y1: a.y1 + dy, x2: a.x2 + dx, y2: a.y2 + dy };
    case "pen":
      return { ...a, points: a.points.map((v, i) => (i % 2 === 0 ? v + dx : v + dy)) };
    default:
      return { ...a, x: a.x + dx, y: a.y + dy };
  }
}

function rgba(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return `rgba(255, 204, 0, ${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function distToSeg(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/* ------------------------------------------------------------------ */
/* Annotationen zeichnen                                               */
/* ------------------------------------------------------------------ */

export function annBounds(ctx: CanvasRenderingContext2D, a: Annotation): Rect {
  switch (a.type) {
    case "arrow":
    case "line": {
      const pad = a.width;
      return {
        x: Math.min(a.x1, a.x2) - pad,
        y: Math.min(a.y1, a.y2) - pad,
        w: Math.abs(a.x2 - a.x1) + pad * 2,
        h: Math.abs(a.y2 - a.y1) + pad * 2,
      };
    }
    case "pen": {
      if (a.points.length < 2) return { x: 0, y: 0, w: 0, h: 0 };
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < a.points.length; i += 2) {
        minX = Math.min(minX, a.points[i]);
        maxX = Math.max(maxX, a.points[i]);
        minY = Math.min(minY, a.points[i + 1]);
        maxY = Math.max(maxY, a.points[i + 1]);
      }
      const pad = a.width;
      return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
    }
    case "rect":
    case "ellipse":
    case "highlight":
    case "blackout":
    case "blur":
    case "image":
      return { x: a.x, y: a.y, w: a.w, h: a.h };
    case "text": {
      ctx.save();
      ctx.font = `${a.size}px ${TEXT_FONT}`;
      const lines = a.text.split("\n");
      let w = 0;
      for (const l of lines) w = Math.max(w, ctx.measureText(l).width);
      ctx.restore();
      return {
        x: a.x,
        y: a.y,
        w: Math.max(w, a.size * 0.6),
        h: Math.max(lines.length * a.size * 1.3, a.size),
      };
    }
    case "marker": {
      ctx.save();
      ctx.font = `700 ${a.size}px ${TEXT_FONT}`;
      const tw = ctx.measureText(String(a.n)).width;
      ctx.restore();
      const ry = a.size * 0.95;
      const rx = Math.max(ry, tw / 2 + a.size * 0.55);
      return { x: a.x - rx, y: a.y - ry, w: rx * 2, h: ry * 2 };
    }
  }
}

function drawAnn(ctx: CanvasRenderingContext2D, doc: Doc, a: Annotation): void {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  switch (a.type) {
    case "arrow":
    case "line": {
      ctx.strokeStyle = a.color;
      ctx.fillStyle = a.color;
      ctx.lineWidth = a.width;
      const dx = a.x2 - a.x1;
      const dy = a.y2 - a.y1;
      const len = Math.hypot(dx, dy);
      if (a.type === "line" || len < 1) {
        ctx.beginPath();
        ctx.moveTo(a.x1, a.y1);
        ctx.lineTo(a.x2, a.y2);
        ctx.stroke();
        break;
      }
      const ang = Math.atan2(dy, dx);
      const hl = Math.max(a.width * 3.2, Math.min(24, len * 0.3));
      const hw = Math.max(a.width * 2.2, 5);
      // Schaft endet knapp hinter der Spitze
      const sx = a.x2 - Math.cos(ang) * hl * 0.6;
      const sy = a.y2 - Math.sin(ang) * hl * 0.6;
      ctx.beginPath();
      ctx.moveTo(a.x1, a.y1);
      ctx.lineTo(sx, sy);
      ctx.stroke();
      // Dreieck-Spitze
      const bx = a.x2 - Math.cos(ang) * hl;
      const by = a.y2 - Math.sin(ang) * hl;
      ctx.beginPath();
      ctx.moveTo(a.x2, a.y2);
      ctx.lineTo(bx + Math.sin(ang) * hw, by - Math.cos(ang) * hw);
      ctx.lineTo(bx - Math.sin(ang) * hw, by + Math.cos(ang) * hw);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "pen": {
      const p = a.points;
      if (p.length >= 4) {
        ctx.strokeStyle = a.color;
        ctx.lineWidth = a.width;
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        for (let i = 2; i + 3 < p.length; i += 2) {
          const mx = (p[i] + p[i + 2]) / 2;
          const my = (p[i + 1] + p[i + 3]) / 2;
          ctx.quadraticCurveTo(p[i], p[i + 1], mx, my);
        }
        ctx.lineTo(p[p.length - 2], p[p.length - 1]);
        ctx.stroke();
      }
      break;
    }
    case "rect": {
      ctx.strokeStyle = a.color;
      ctx.lineWidth = a.width;
      ctx.strokeRect(a.x, a.y, a.w, a.h);
      break;
    }
    case "ellipse": {
      ctx.strokeStyle = a.color;
      ctx.lineWidth = a.width;
      ctx.beginPath();
      ctx.ellipse(a.x + a.w / 2, a.y + a.h / 2, Math.max(a.w / 2, 0.5), Math.max(a.h / 2, 0.5), 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case "highlight": {
      ctx.fillStyle = rgba(a.color, 0.42);
      ctx.fillRect(a.x, a.y, a.w, a.h);
      break;
    }
    case "blackout": {
      ctx.fillStyle = a.color;
      ctx.fillRect(a.x, a.y, a.w, a.h);
      break;
    }
    case "image": {
      ctx.drawImage(a.image, a.x, a.y, a.w, a.h);
      break;
    }
    case "blur": {
      const base = blurredBase(doc, a.strength);
      if (base) {
        const m = blurMargin(a.strength);
        ctx.save();
        ctx.beginPath();
        ctx.rect(a.x, a.y, a.w, a.h);
        ctx.clip();
        ctx.drawImage(base, a.x + m, a.y + m, a.w, a.h, a.x, a.y, a.w, a.h);
        ctx.restore();
      }
      break;
    }
    case "text": {
      ctx.fillStyle = a.color;
      ctx.font = `${a.size}px ${TEXT_FONT}`;
      ctx.textBaseline = "top";
      ctx.textAlign = "left";
      const lines = a.text.split("\n");
      const lh = a.size * 1.3;
      lines.forEach((line, i) => ctx.fillText(line, a.x, a.y + i * lh));
      break;
    }
    case "marker": {
      ctx.font = `700 ${a.size}px ${TEXT_FONT}`;
      const label = String(a.n);
      const tw = ctx.measureText(label).width;
      const ry = a.size * 0.95;
      const rx = Math.max(ry, tw / 2 + a.size * 0.55);
      ctx.fillStyle = a.color;
      ctx.beginPath();
      ctx.ellipse(a.x, a.y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, a.x, a.y + 1);
      break;
    }
  }

  ctx.restore();
}

/** Typen, die über Griffpunkte skaliert werden können. */
const RESIZABLE_TYPES = new Set<Annotation["type"]>([
  "image",
  "rect",
  "ellipse",
  "highlight",
  "blackout",
  "blur",
]);

export function isResizable(type: Annotation["type"]): boolean {
  return RESIZABLE_TYPES.has(type);
}

/** Ecken einer Auswahl (oben links, oben rechts, unten rechts, unten links). */
export function cornersOf(b: Rect): Array<[number, number]> {
  return [
    [b.x, b.y],
    [b.x + b.w, b.y],
    [b.x + b.w, b.y + b.h],
    [b.x, b.y + b.h],
  ];
}

function drawSelection(ctx: CanvasRenderingContext2D, a: Annotation): void {
  const b = annBounds(ctx, a);
  ctx.save();
  ctx.strokeStyle = "#ff7043";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(b.x - 4, b.y - 4, b.w + 8, b.h + 8);
  ctx.setLineDash([]);
  // Griffpunkte zum Skalieren
  if (isResizable(a.type)) {
    const hs = 9;
    for (const [hx, hy] of cornersOf(b)) {
      ctx.fillStyle = "#ffffff";
      ctx.strokeStyle = "#ff7043";
      ctx.lineWidth = 2;
      ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
      ctx.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs);
    }
  }
  ctx.restore();
}

function drawCropDraft(ctx: CanvasRenderingContext2D, r: Rect, crop: Crop): void {
  ctx.save();
  ctx.fillStyle = "rgba(0, 0, 0, 0.4)";
  ctx.fillRect(0, 0, crop.w, r.y);
  ctx.fillRect(0, r.y + r.h, crop.w, Math.max(0, crop.h - r.y - r.h));
  ctx.fillRect(0, r.y, r.x, r.h);
  ctx.fillRect(r.x + r.w, r.y, Math.max(0, crop.w - r.x - r.w), r.h);

  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([7, 5]);
  ctx.strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h);
  ctx.setLineDash([]);

  ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
  ctx.lineWidth = 1;
  for (let i = 1; i <= 2; i++) {
    const vx = r.x + (r.w * i) / 3;
    const hy = r.y + (r.h * i) / 3;
    ctx.beginPath();
    ctx.moveTo(vx, r.y);
    ctx.lineTo(vx, r.y + r.h);
    ctx.moveTo(r.x, hy);
    ctx.lineTo(r.x + r.w, hy);
    ctx.stroke();
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Szene                                                               */
/* ------------------------------------------------------------------ */

export interface DrawOpts {
  selectedId?: string | null;
  draft?: Annotation | null;
  cropDraft?: Rect | null;
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  doc: Doc,
  opts: DrawOpts = {},
): void {
  const c = doc.crop;
  ctx.clearRect(0, 0, c.w, c.h);
  if (doc.image) {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(doc.image, c.x, c.y, c.w, c.h, 0, 0, c.w, c.h);
  }
  for (const a of doc.annotations) drawAnn(ctx, doc, a);
  if (opts.draft) drawAnn(ctx, doc, opts.draft);
  if (opts.cropDraft) drawCropDraft(ctx, opts.cropDraft, c);
  if (opts.selectedId) {
    const a = doc.annotations.find((x) => x.id === opts.selectedId);
    if (a) drawSelection(ctx, a);
  }
}

/* ------------------------------------------------------------------ */
/* Treffertest                                                         */
/* ------------------------------------------------------------------ */

/** tol ist in Bildkoordinaten (Editor rechnet Bildschirmtoleranz um). */
export function hitTest(
  ctx: CanvasRenderingContext2D,
  doc: Doc,
  px: number,
  py: number,
  tol = 6,
): Annotation | null {
  for (let i = doc.annotations.length - 1; i >= 0; i--) {
    const a = doc.annotations[i];
    switch (a.type) {
      case "arrow":
      case "line": {
        const d = distToSeg(px, py, a.x1, a.y1, a.x2, a.y2);
        if (d <= tol + a.width / 2) return a;
        break;
      }
      case "pen": {
        const p = a.points;
        if (p.length >= 2) {
          const limit = tol + a.width / 2;
          let hit = distToSeg(px, py, p[0], p[1], p[0], p[1]) <= limit;
          for (let j = 0; j + 3 < p.length && !hit; j += 2) {
            hit = distToSeg(px, py, p[j], p[j + 1], p[j + 2], p[j + 3]) <= limit;
          }
          if (hit) return a;
        }
        break;
      }
      default: {
        const b = annBounds(ctx, a);
        const half = tol / 2;
        if (
          px >= b.x - half &&
          px <= b.x + b.w + half &&
          py >= b.y - half &&
          py <= b.y + b.h + half
        ) {
          return a;
        }
        break;
      }
    }
  }
  return null;
}
