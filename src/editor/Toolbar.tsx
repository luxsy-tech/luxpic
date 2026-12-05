//! Obere Werkzeugleiste: Werkzeuge, Farben/Eigenschaften, Aktionen.

import type { ToolId } from "../types";
import {
  IconArrow,
  IconBlackout,
  IconBlur,
  IconBringFront,
  IconCamera,
  IconCaretDown,
  IconCopy,
  IconCrop,
  IconCursor,
  IconEllipse,
  IconGear,
  IconHighlight,
  IconLine,
  IconMarker,
  IconNext,
  IconOpen,
  IconPen,
  IconPrev,
  IconRect,
  IconRedo,
  IconSave,
  IconSendBack,
  IconText,
  IconUndo,
} from "./Icons";

export const SWATCHES = [
  "#000000",
  "#ffffff",
  "#ff3b30",
  "#ff9500",
  "#ffcc00",
  "#34c759",
  "#007aff",
  "#af52de",
];

const STROKE_WIDTHS = [2, 4, 6, 8, 12];
const FONT_SIZES = [14, 18, 24, 32, 48];

const TOOLS: Array<{ id: ToolId; label: string; key: string; Icon: typeof IconCursor }> = [
  { id: "select", label: "Auswählen", key: "V", Icon: IconCursor },
  { id: "arrow", label: "Pfeil", key: "A", Icon: IconArrow },
  { id: "pen", label: "Freihand", key: "P", Icon: IconPen },
  { id: "line", label: "Linie", key: "L", Icon: IconLine },
  { id: "rect", label: "Rechteck", key: "R", Icon: IconRect },
  { id: "ellipse", label: "Ellipse", key: "O", Icon: IconEllipse },
  { id: "highlight", label: "Hervorheben", key: "H", Icon: IconHighlight },
  { id: "text", label: "Text", key: "T", Icon: IconText },
  { id: "marker", label: "Nummerierung", key: "N", Icon: IconMarker },
  { id: "blur", label: "Unschärfe", key: "B", Icon: IconBlur },
  { id: "blackout", label: "Schwärzen", key: "S", Icon: IconBlackout },
  { id: "crop", label: "Zuschneiden", key: "C", Icon: IconCrop },
];

const STROKE_TYPES = new Set<ToolId>(["arrow", "line", "pen", "rect", "ellipse"]);

/** Ein Eintrag im Verlaufs-Popover. */
export interface HistoryItemUi {
  id: string;
  name: string;
  sub: string;
  checked: boolean;
  current: boolean;
}

/** Daten + Aktionen für die Verlaufs-Navigation in der Toolbar. */
export interface HistoryUi {
  count: number;
  index: number;
  open: boolean;
  dir: "v" | "h";
  items: HistoryItemUi[];
  combineCount: number;
  onPrev: () => void;
  onNext: () => void;
  onToggleOpen: () => void;
  onClose: () => void;
  onSwitch: (id: string) => void;
  onCheck: (id: string) => void;
  onCombine: () => void;
  onToggleDir: () => void;
}

interface ToolbarProps {
  tool: ToolId;
  onTool: (t: ToolId) => void;
  color: string;
  onColor: (c: string) => void;
  strokeWidth: number;
  onStrokeWidth: (w: number) => void;
  fontSize: number;
  onFontSize: (n: number) => void;
  blurStrength: number;
  onBlurStrength: (n: number) => void;
  selectedToolContext: ToolId | null;
  hasImage: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onCopy: () => void;
  onSave: () => void;
  onOpen: () => void;
  onNew: () => void;
  cropPending: boolean;
  onCropApply: () => void;
  onCropCancel: () => void;
  hotkeyDisplay: string;
  onSettings: () => void;
  history: HistoryUi;
  /** Auswahl aktiv? + ob Nach-vorn/Nach-hinten möglich ist (Reihenfolge). */
  selection: { canRaise: boolean; canLower: boolean } | null;
  onRaise: () => void;
  onLower: () => void;
}

export default function Toolbar(props: ToolbarProps) {
  const {
    tool,
    onTool,
    color,
    onColor,
    strokeWidth,
    onStrokeWidth,
    fontSize,
    onFontSize,
    blurStrength,
    onBlurStrength,
    hasImage,
    canUndo,
    canRedo,
    onUndo,
    onRedo,
    onCopy,
    onSave,
    onOpen,
    onNew,
    cropPending,
    onCropApply,
    onCropCancel,
    hotkeyDisplay,
    onSettings,
    history,
    selection,
    onRaise,
    onLower,
  } = props;

  const ctxType = tool === "select" ? props.selectedToolContext : tool;
  const showStroke = !!ctxType && STROKE_TYPES.has(ctxType);
  const showFont = ctxType === "text" || ctxType === "marker";
  const showBlur = ctxType === "blur";

  return (
    <header className="toolbar">
      <div className="tool-group">
        {TOOLS.map(({ id, label, key, Icon }) => (
          <button
            key={id}
            type="button"
            className={`tbtn tool ${tool === id ? "active" : ""}`}
            title={`${label} (${key})`}
            aria-label={label}
            aria-pressed={tool === id}
            onClick={() => onTool(id)}
          >
            <Icon />
          </button>
        ))}
      </div>

      <div className="group-sep" />

      {cropPending ? (
        <div className="crop-bar">
          <span>Ausschnitt wählen</span>
          <button type="button" className="tbtn primary" onClick={onCropApply} title="Anwenden (Enter)">
            Anwenden
          </button>
          <button type="button" className="tbtn" onClick={onCropCancel} title="Abbrechen (Esc)">
            Abbrechen
          </button>
        </div>
      ) : (
        <div className="tool-group props">
          <div className="tool-group swatches">
            {SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                className={`swatch ${color.toLowerCase() === c ? "active" : ""}`}
                style={{ background: c }}
                title={`Farbe ${c}`}
                onClick={() => onColor(c)}
              />
            ))}
            <input
              type="color"
              value={color}
              title="Eigene Farbe"
              onChange={(e) => onColor(e.target.value)}
            />
          </div>

          {showStroke && (
            <div className="tool-group widths" role="group" aria-label="Linienstärke">
              {STROKE_WIDTHS.map((w) => (
                <button
                  key={w}
                  type="button"
                  className={`tbtn width-btn ${strokeWidth === w ? "active" : ""}`}
                  title={`${w} px`}
                  onClick={() => onStrokeWidth(w)}
                >
                  <span className="dot" style={{ width: w + 2, height: w + 2 }} />
                </button>
              ))}
            </div>
          )}

          {showFont && (
            <label className="field">
              Schriftgröße
              <select value={fontSize} onChange={(e) => onFontSize(Number(e.target.value))}>
                {FONT_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n} px
                  </option>
                ))}
              </select>
            </label>
          )}

          {showBlur && (
            <label className="field range">
              Unschärfe
              <input
                type="range"
                min={4}
                max={40}
                step={2}
                value={blurStrength}
                onChange={(e) => onBlurStrength(Number(e.target.value))}
              />
              <span className="range-val">{blurStrength} px</span>
            </label>
          )}

          {selection && (
            <>
              <div className="group-sep" />
              <button
                type="button"
                className="tbtn"
                disabled={!selection.canRaise}
                onClick={onRaise}
                title="Auswahl nach vorn"
                aria-label="Auswahl nach vorn"
              >
                <IconBringFront />
              </button>
              <button
                type="button"
                className="tbtn"
                disabled={!selection.canLower}
                onClick={onLower}
                title="Auswahl nach hinten"
                aria-label="Auswahl nach hinten"
              >
                <IconSendBack />
              </button>
            </>
          )}
        </div>
      )}

      <div className="spacer" />

      <div className="tool-group actions">
        {history.count > 0 && (
          <>
            <div className="history-wrap">
              <div className="tool-group nav-group">
                <button
                  type="button"
                  className="tbtn"
                  disabled={history.index <= 0}
                  onClick={history.onPrev}
                  title="Vorheriges Bild (Alt + ←)"
                  aria-label="Vorheriges Bild"
                >
                  <IconPrev />
                </button>
                <button
                  type="button"
                  className={`tbtn hist-index ${history.open ? "active" : ""}`}
                  onClick={history.onToggleOpen}
                  title="Screenshot-Verlauf"
                  aria-expanded={history.open}
                >
                  {history.index + 1}/{history.count}
                  <IconCaretDown />
                </button>
                <button
                  type="button"
                  className="tbtn"
                  disabled={history.index >= history.count - 1}
                  onClick={history.onNext}
                  title="Nächstes Bild (Alt + →)"
                  aria-label="Nächstes Bild"
                >
                  <IconNext />
                </button>
              </div>

              {history.open && (
                <>
                  <div className="hist-backdrop" onClick={history.onClose} />
                  <div className="history-pop" role="dialog" aria-label="Screenshot-Verlauf">
                    <div className="hist-head">Screenshot-Verlauf</div>
                    <div className="hist-list">
                      {history.items.map((it) => (
                        <div key={it.id} className={`hist-row ${it.current ? "current" : ""}`}>
                          <input
                            type="checkbox"
                            checked={it.checked}
                            onChange={() => history.onCheck(it.id)}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={`${it.name} für Zusammenführung auswählen`}
                          />
                          <div
                            className="hist-main"
                            role="button"
                            tabIndex={0}
                            onClick={() => history.onSwitch(it.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") history.onSwitch(it.id);
                            }}
                          >
                            <span className="hist-name">{it.name}</span>
                            <span className="hist-sub">{it.sub}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="hist-foot">
                      <button
                        type="button"
                        className="tbtn"
                        onClick={history.onToggleDir}
                        title="Richtung der Zusammenführung wechseln"
                      >
                        {history.dir === "v" ? "↕ Senkrecht" : "↔ Waagerecht"}
                      </button>
                      <button
                        type="button"
                        className="tbtn primary"
                        disabled={history.combineCount < 2}
                        onClick={history.onCombine}
                      >
                        Zusammenführen ({history.combineCount})
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
            <div className="group-sep" />
          </>
        )}

        <button type="button" className="tbtn" disabled={!canUndo} onClick={onUndo} title="Rückgängig (Strg+Z)">
          <IconUndo />
        </button>
        <button type="button" className="tbtn" disabled={!canRedo} onClick={onRedo} title="Wiederholen (Strg+Y)">
          <IconRedo />
        </button>
        <div className="group-sep" />
        <button
          type="button"
          className="tbtn"
          disabled={!hasImage}
          onClick={onCopy}
          title="Kopieren (Strg+C)"
        >
          <IconCopy />
          <span className="btn-label">Kopieren</span>
        </button>
        <button
          type="button"
          className="tbtn"
          disabled={!hasImage}
          onClick={onSave}
          title="Speichern (Strg+S)"
        >
          <IconSave />
          <span className="btn-label">Speichern</span>
        </button>
        <button type="button" className="tbtn" onClick={onOpen} title="Bild öffnen …">
          <IconOpen />
          <span className="btn-label">Öffnen</span>
        </button>
        <button type="button" className="tbtn primary" onClick={onNew} title={`Neue Aufnahme (${hotkeyDisplay})`}>
          <IconCamera />
          <span>Neue Aufnahme</span>
        </button>
        <div className="group-sep" />
        <button
          type="button"
          className="tbtn"
          onClick={onSettings}
          title="Einstellungen"
          aria-label="Einstellungen"
        >
          <IconGear />
        </button>
      </div>
    </header>
  );
}
