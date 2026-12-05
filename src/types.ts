//! Gemeinsame Typen für Editor und Overlay.

export type ToolId =
  | "select"
  | "arrow"
  | "pen"
  | "line"
  | "rect"
  | "ellipse"
  | "highlight"
  | "text"
  | "marker"
  | "blur"
  | "blackout"
  | "crop";

export interface Crop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Annotation =
  | {
      id: string;
      type: "arrow" | "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
      width: number;
    }
  | { id: string; type: "pen"; points: number[]; color: string; width: number }
  | {
      id: string;
      type: "rect" | "ellipse" | "highlight" | "blackout";
      x: number;
      y: number;
      w: number;
      h: number;
      color: string;
      width: number;
    }
  | { id: string; type: "blur"; x: number; y: number; w: number; h: number; strength: number }
  | { id: string; type: "text"; x: number; y: number; text: string; color: string; size: number }
  | { id: string; type: "marker"; x: number; y: number; n: number; color: string; size: number }
  /** Eingefügtes Bild (Strg+V) – verschiebbar wie andere Annotationen. */
  | { id: string; type: "image"; x: number; y: number; w: number; h: number; image: DocImage };

export interface Doc {
  image: DocImage | null;
  crop: Crop;
  annotations: Annotation[];
}

/** Basisbild eines Dokuments: geladenes PNG oder gerenderte Kombination. */
export type DocImage = HTMLImageElement | HTMLCanvasElement;

export interface Snapshot {
  /** Basisbild (Referenz) – ermöglicht Rückgängig bei Bild-Zusammenfügungen. */
  image: DocImage | null;
  crop: Crop;
  annotations: Annotation[];
}

/** Ein Eintrag im Screenshot-Verlauf (eigenes Undo-Protokoll inklusive). */
export interface HistoryTab {
  id: string;
  image: DocImage;
  crop: Crop;
  annotations: Annotation[];
  past: Snapshot[];
  future: Snapshot[];
  /** Anzeigename, z. B. "16:42:03" oder "Kombination (3)". */
  label: string;
  created: number;
  /** Für die Zusammenführung ausgewählt. */
  checked: boolean;
}

export interface TextEditState {
  x: number;
  y: number;
  text: string;
  color: string;
  size: number;
  /** Vorhandener Text, der bearbeitet wird (sonst null). */
  editId: string | null;
  /** Dokument-Zustand VOR dem Bearbeiten (für Abbruch und Rückgängig). */
  preDoc: Snapshot;
}

let counter = 0;
export function uid(): string {
  counter += 1;
  return `a${Date.now().toString(36)}-${counter.toString(36)}`;
}
