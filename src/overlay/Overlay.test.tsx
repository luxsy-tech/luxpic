//! Tests fuer das Aufnahme-Overlay: Auswahl nach dem Aufziehen noch
//! verschieben/ändern, erst Doppelklick/Enter/Button nimmt auf.

import { fireEvent, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Overlay from "./Overlay";

const m = vi.hoisted(() => ({
  captureRegion: vi.fn(async (_s: unknown) => undefined),
  captureScrollRegion: vi.fn(async (_s: unknown) => undefined),
  captureVideoRegion: vi.fn(async (_s: unknown) => undefined),
  finishScroll: vi.fn(async () => undefined),
  finishVideo: vi.fn(async () => undefined),
  cancelCapture: vi.fn(async () => undefined),
  log: vi.fn(async () => undefined),
  listeners: {} as Record<string, Array<(p: unknown) => void>>,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (name: string, cb: (p: unknown) => void) => {
    (m.listeners[name] ||= []).push(cb);
    return Promise.resolve(() => undefined);
  },
}));

vi.mock("../api", () => ({
  api: {
    captureRegion: m.captureRegion,
    captureScrollRegion: m.captureScrollRegion,
    captureVideoRegion: m.captureVideoRegion,
    finishScroll: m.finishScroll,
    finishVideo: m.finishVideo,
    cancelCapture: m.cancelCapture,
    log: m.log,
  },
}));

/** Auswahl aufziehen: (x1,y1) -> (x2,y2). */
function draw(root: Element, x1: number, y1: number, x2: number, y2: number) {
  fireEvent.pointerDown(root, { button: 0, clientX: x1, clientY: y1 });
  fireEvent.pointerMove(root, { clientX: x2, clientY: y2 });
  fireEvent.pointerUp(root, { clientX: x2, clientY: y2 });
}

function selEl(): HTMLElement {
  const el = document.querySelector(".ov-sel");
  if (!el) throw new Error("keine Auswahl vorhanden");
  return el as HTMLElement;
}

function style(el: HTMLElement) {
  return {
    x: parseFloat(el.style.left),
    y: parseFloat(el.style.top),
    w: parseFloat(el.style.width),
    h: parseFloat(el.style.height),
  };
}

beforeEach(() => {
  m.captureRegion.mockClear();
  m.captureScrollRegion.mockClear();
  m.finishScroll.mockClear();
  m.cancelCapture.mockClear();
  m.log.mockClear();
});

describe("Aufnahme-Overlay – Auswahl aendern", () => {
  it("Aufziehen legt die Auswahl fest, ohne sofort aufzunehmen", () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    expect(style(selEl())).toEqual({ x: 100, y: 100, w: 300, h: 200 });
    expect(document.querySelectorAll(".ov-handle")).toHaveLength(8);
    expect(document.querySelector(".ov-accept")).toBeTruthy();
    // Der Kern des neuen Verhaltens: KEIN Sofort-Aufnehmen
    expect(m.captureRegion).not.toHaveBeenCalled();
  });

  it("Innen ziehen verschiebt den Rahmen (Groesse bleibt)", () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    fireEvent.pointerDown(root, { button: 0, clientX: 250, clientY: 200 }); // Mitte
    fireEvent.pointerMove(root, { clientX: 300, clientY: 230 });
    fireEvent.pointerUp(root, { clientX: 300, clientY: 230 });

    expect(style(selEl())).toEqual({ x: 150, y: 130, w: 300, h: 200 });
    expect(m.captureRegion).not.toHaveBeenCalled();
  });

  it("Griffpunkt se ändert die Groesse (Kante folgt dem Zeiger)", () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300); // rechte untere Ecke = (400,300)

    fireEvent.pointerDown(root, { button: 0, clientX: 400, clientY: 300 });
    fireEvent.pointerMove(root, { clientX: 460, clientY: 350 });
    fireEvent.pointerUp(root, { clientX: 460, clientY: 350 });

    expect(style(selEl())).toEqual({ x: 100, y: 100, w: 360, h: 250 });
    expect(m.captureRegion).not.toHaveBeenCalled();
  });

  it("Griffpunkt nw verschiebt die linke obere Ecke", () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300); // linke obere Ecke = (100,100)

    fireEvent.pointerDown(root, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(root, { clientX: 140, clientY: 130 });
    fireEvent.pointerUp(root, { clientX: 140, clientY: 130 });

    expect(style(selEl())).toEqual({ x: 140, y: 130, w: 260, h: 170 });
    expect(m.captureRegion).not.toHaveBeenCalled();
  });

  it("Rahmen bleibt beim Verschieben im Bildschirm", () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 900, 600, 1000, 700);

    // Weit nach oben links ziehen -> klebt am Rand (0,0)
    fireEvent.pointerDown(root, { button: 0, clientX: 950, clientY: 650 });
    fireEvent.pointerMove(root, { clientX: -500, clientY: -500 });
    fireEvent.pointerUp(root, { clientX: -500, clientY: -500 });

    const s = style(selEl());
    expect(s.x).toBeGreaterThanOrEqual(0);
    expect(s.y).toBeGreaterThanOrEqual(0);
    expect(s.x + s.w).toBeLessThanOrEqual(window.innerWidth);
    expect(s.y + s.h).toBeLessThanOrEqual(window.innerHeight);
  });

  it("Klick ohne Zug laesst die vorhandene Auswahl stehen", () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    // Klick ausserhalb ohne Bewegung (frueher: Abbruch)
    fireEvent.pointerDown(root, { button: 0, clientX: 700, clientY: 500 });
    fireEvent.pointerUp(root, { clientX: 700, clientY: 500 });

    expect(style(selEl())).toEqual({ x: 100, y: 100, w: 300, h: 200 });
    expect(m.cancelCapture).not.toHaveBeenCalled();
    expect(m.captureRegion).not.toHaveBeenCalled();
  });

  it("Aufziehen ausserhalb waehlt einen neuen Bereich", () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    draw(root, 500, 400, 600, 480);

    expect(style(selEl())).toEqual({ x: 500, y: 400, w: 100, h: 80 });
    expect(m.captureRegion).not.toHaveBeenCalled();
  });
});

describe("Aufnahme-Overlay – Bestaetigung", () => {
  it("Enter nimmt mit dem aktuellen Rahmen auf", async () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);
    // Nach dem Aendern: erst verschieben, DANN Enter
    fireEvent.pointerDown(root, { button: 0, clientX: 250, clientY: 200 });
    fireEvent.pointerMove(root, { clientX: 270, clientY: 220 });
    fireEvent.pointerUp(root, { clientX: 270, clientY: 220 });

    fireEvent.keyDown(window, { key: "Enter" });

    await waitFor(() =>
      expect(m.captureRegion).toHaveBeenCalledWith({
        x: 120,
        y: 120,
        w: 300,
        h: 200,
        vw: window.innerWidth,
        vh: window.innerHeight,
      }),
    );
  });

  it("Doppelklick innerhalb nimmt auf", () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    fireEvent.doubleClick(root, { clientX: 200, clientY: 150 });

    expect(m.captureRegion).toHaveBeenCalledWith(
      expect.objectContaining({ x: 100, y: 100, w: 300, h: 200 }),
    );
  });

  it("Doppelklick ausserhalb nimmt NICHT auf", () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    fireEvent.doubleClick(root, { clientX: 800, clientY: 600 });

    expect(m.captureRegion).not.toHaveBeenCalled();
  });

  it("Aufnehmen-Button nimmt auf", () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    fireEvent.click(document.querySelector(".ov-accept")!);

    expect(m.captureRegion).toHaveBeenCalledWith(
      expect.objectContaining({ x: 100, y: 100, w: 300, h: 200 }),
    );
  });

  it("Esc bricht ab", () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    fireEvent.keyDown(window, { key: "Escape" });

    expect(m.cancelCapture).toHaveBeenCalled();
    expect(m.captureRegion).not.toHaveBeenCalled();
  });
});

describe("Aufnahme-Overlay – Scrollbild", () => {
  it("Scrollbild-Button startet die Scroll-Aufnahme mit dem aktuellen Rahmen", async () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);
    // Rahmen vorher noch verschieben – das Ergebnis muss die aktuellen Werte haben
    fireEvent.pointerDown(root, { button: 0, clientX: 250, clientY: 200 });
    fireEvent.pointerMove(root, { clientX: 270, clientY: 230 });
    fireEvent.pointerUp(root, { clientX: 270, clientY: 230 });

    fireEvent.click(document.querySelector(".ov-scroll")!);

    // Waehrenddessen zeigt das Badge den Scroll-Status
    expect(document.querySelector(".ov-badge")!.textContent).toContain(
      "Scrollbild – jetzt selbst scrollen",
    );

    await waitFor(() =>
      expect(m.captureScrollRegion).toHaveBeenCalledWith({
        x: 120,
        y: 130,
        w: 300,
        h: 200,
        vw: window.innerWidth,
        vh: window.innerHeight,
      }),
    );
    // Der normale Aufnehmen-Pfad darf NICHT mitlaufen
    expect(m.captureRegion).not.toHaveBeenCalled();
  });

  it("Enter stellt die laufende Scroll-Aufnahme fertig", async () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    fireEvent.click(document.querySelector(".ov-scroll")!);
    // Hinweis zum Beenden ist eingeblendet
    expect(document.querySelector(".ov-hint")!.textContent).toContain("Selbst scrollen");

    fireEvent.keyDown(window, { key: "Enter" });

    await waitFor(() => expect(m.finishScroll).toHaveBeenCalled());
    expect(m.captureRegion).not.toHaveBeenCalled();
  });

  it("Video-Button startet die Videoaufnahme", async () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    fireEvent.click(document.querySelector(".ov-video")!);

    await waitFor(() =>
      expect(m.captureVideoRegion).toHaveBeenCalledWith({
        x: 100,
        y: 100,
        w: 300,
        h: 200,
        vw: window.innerWidth,
        vh: window.innerHeight,
      }),
    );
    // Nur der Video-Pfad darf laufen
    expect(m.captureRegion).not.toHaveBeenCalled();
    expect(m.captureScrollRegion).not.toHaveBeenCalled();
  });

  it("Badge, Hinweis und Rahmen zeigen den Video-Modus", () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    fireEvent.click(document.querySelector(".ov-video")!);

    expect(document.querySelector(".ov-badge")!.textContent).toContain(
      "Video wird aufgenommen",
    );
    const hint = document.querySelector(".ov-hint")!;
    expect(hint.textContent).toContain("Video aufnehmen");
    expect(hint.textContent).toContain("beenden");
    // Rahmen wie beim Scrollbild: weißer Ring liegt außerhalb der Region,
    // damit nichts davon im Video landet.
    expect(document.querySelector(".ov-root")!.className).toContain("scrolling");
  });

  it("Enter beendet die laufende Videoaufnahme", async () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    fireEvent.click(document.querySelector(".ov-video")!);
    fireEvent.keyDown(window, { key: "Enter" });

    await waitFor(() => expect(m.finishVideo).toHaveBeenCalled());
    expect(m.finishScroll).not.toHaveBeenCalled();
  });

  it("Esc verwirft die laufende Videoaufnahme", async () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    fireEvent.click(document.querySelector(".ov-video")!);
    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => expect(m.cancelCapture).toHaveBeenCalled());
    expect(m.finishVideo).not.toHaveBeenCalled();
  });

  it("Esc verwirft die laufende Scroll-Aufnahme", async () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    fireEvent.click(document.querySelector(".ov-scroll")!);
    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => expect(m.cancelCapture).toHaveBeenCalled());
    expect(m.finishScroll).not.toHaveBeenCalled();
  });

  it("Hinweis steht bei Bereich am unteren Rand ÜBERHALB der Region", () => {
    // Früher ragte der Hinweis (position: bottom) in die Region – das
    // Scrollbild hätte ihn bei jedem Anhängen als Balken mitfotografiert.
    const vh = window.innerHeight;
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, vh - 300, 500, vh - 60);

    fireEvent.click(document.querySelector(".ov-scroll")!);

    const hint = document.querySelector(".ov-hint")! as HTMLElement;
    expect(hint.style.top).not.toBe("");
    expect(parseFloat(hint.style.top) + 46).toBeLessThanOrEqual(vh - 300);
  });

  it("Hinweis steht bei Bereich oben UNTERHALB der Region", () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 40, 500, 300);

    fireEvent.click(document.querySelector(".ov-scroll")!);

    const hint = document.querySelector(".ov-hint")! as HTMLElement;
    expect(hint.style.top).not.toBe("");
    expect(parseFloat(hint.style.top)).toBeGreaterThanOrEqual(300);
  });

  it("Aufnehmen ruft NICHT die Scroll-Aufnahme", async () => {
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    fireEvent.click(document.querySelector(".ov-accept:not(.ov-scroll)")!);

    await waitFor(() => expect(m.captureRegion).toHaveBeenCalled());
    expect(m.captureScrollRegion).not.toHaveBeenCalled();
  });

  it("Fehler beim Scrollbild zeigt die Fehlermeldung und erlaubt Neuwahl", async () => {
    m.captureScrollRegion.mockRejectedValueOnce("Scroll-Aufnahme fehlgeschlagen");
    render(<Overlay />);
    const root = document.querySelector(".ov-root")!;
    draw(root, 100, 100, 400, 300);

    fireEvent.click(document.querySelector(".ov-scroll")!);

    await waitFor(() =>
      expect(document.querySelector(".ov-error")!.textContent).toContain(
        "Scroll-Aufnahme fehlgeschlagen",
      ),
    );
    // Auswahl ist wieder frei (neu aufziehen moeglich)
    expect(document.querySelector(".ov-sel")).toBeNull();
  });
});
