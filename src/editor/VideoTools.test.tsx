//! Tests für die Video-Werkzeuge (Zeitschnitt, Ausschnitt, Export-Button).

import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import VideoTools from "./VideoTools";
import type { VideoInfo } from "../api";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => undefined),
}));

vi.mock("../api", () => ({
  api: { exportVideo: vi.fn(async () => undefined) },
}));

const VIDEO: VideoInfo = {
  path: "C:/Users/x/Pictures/LuxPic/a.mp4",
  name: "a.mp4",
  width: 640,
  height: 360,
  seconds: 12,
  frames: 360,
};

function renderTools() {
  return render(<VideoTools video={VIDEO} url="asset://localhost/a" onError={() => undefined} />);
}

describe("VideoTools", () => {
  it("zeigt Zeitschnitt, Ausschnitt und Speichern", () => {
    const { container } = renderTools();

    expect(container.querySelectorAll('input[type="range"]')).toHaveLength(2);
    const labels = Array.from(container.querySelectorAll("button")).map((b) => b.textContent);
    expect(labels).toContain("Auswahl abspielen");
    expect(labels).toContain("Ausschnitt zeichnen");
    expect(labels).toContain("Ausschnitt aufheben");
    expect(labels).toContain("Kopie speichern");
  });

  it("Ausschnitt-Modus lässt sich an- und abschalten", () => {
    const { container } = renderTools();
    const button = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Ausschnitt zeichnen",
    )!;

    fireEvent.click(button);
    expect(
      Array.from(container.querySelectorAll("button")).some((b) => b.textContent === "Zeichnen beenden"),
    ).toBe(true);
    // Zeichen-Ebene liegt über dem Video
    expect(container.querySelector(".video-draw")).not.toBeNull();

    fireEvent.click(
      Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent === "Zeichnen beenden",
      )!,
    );
    expect(container.querySelector(".video-draw")).toBeNull();
  });

  it("Ohne Auswahl bleibt der Button beim Speichern einer Kopie", () => {
    const { container } = renderTools();
    const save = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Kopie speichern",
    )!;
    expect(save).toBeTruthy();
    expect(save.hasAttribute("disabled")).toBe(false);
  });
});
