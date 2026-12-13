//! Obere Werkzeugleiste: Werkzeuge, Farben/Eigenschaften, Aktionen.

import type { ToolId } from "../types";
import { useT, tErr, type TranslationKey } from "../i18n";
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

const TOOLS: Array<{ id: ToolId; labelKey: TranslationKey; key: string; Icon: typeof IconCursor }> = [
  { id: "select", labelKey: "tool.select", key: "V", Icon: IconCursor },
  { id: "arrow", labelKey: "tool.arrow", key: "A", Icon: IconArrow },
  { id: "pen", labelKey: "tool.pen", key: "P", Icon: IconPen },
  { id: "line", labelKey: "tool.line", key: "L", Icon: IconLine },
  { id: "rect", labelKey: "tool.rect", key: "R", Icon: IconRect },
  { id: "ellipse", labelKey: "tool.ellipse", key: "O", Icon: IconEllipse },
  { id: "highlight", labelKey: "tool.highlight", key: "H", Icon: IconHighlight },
  { id: "text", labelKey: "tool.text", key: "T", Icon: IconText },
  { id: "marker", labelKey: "tool.marker", key: "N", Icon: IconMarker },
  { id: "blur", labelKey: "tool.blur", key: "B", Icon: IconBlur },
  { id: "blackout", labelKey: "tool.blackout", key: "S", Icon: IconBlackout },
  { id: "crop", labelKey: "tool.crop", key: "C", Icon: IconCrop },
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
  const t = useT();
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
        {TOOLS.map(({ id, labelKey, key, Icon }) => {
          const label = t(labelKey);
          return (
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
          );
        })}
      </div>

      <div className="group-sep" />

      {cropPending ? (
        <div className="crop-bar">
          <span>{t("tb.cropSelect")}</span>
          <button type="button" className="tbtn primary" onClick={onCropApply} title={t("tb.apply")}>
            {t("common.apply")}
          </button>
          <button type="button" className="tbtn" onClick={onCropCancel} title={t("tb.cancel")}>
            {t("common.cancel")}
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
                title={t("tb.colorSwatch", { color: c })}
                onClick={() => onColor(c)}
              />
            ))}
            <input
              type="color"
              value={color}
              title={t("tb.customColor")}
              onChange={(e) => onColor(e.target.value)}
            />
          </div>

          {showStroke && (
            <div className="tool-group widths" role="group" aria-label={t("tb.lineWidth")}>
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
              {t("tb.fontSize")}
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
              {t("tool.blur")}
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
                title={t("tb.raise")}
                aria-label={t("tb.raise")}
              >
                <IconBringFront />
              </button>
              <button
                type="button"
                className="tbtn"
                disabled={!selection.canLower}
                onClick={onLower}
                title={t("tb.lower")}
                aria-label={t("tb.lower")}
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
                  title={t("tb.prev")}
                  aria-label={t("tb.prevLabel")}
                >
                  <IconPrev />
                </button>
                <button
                  type="button"
                  className={`tbtn hist-index ${history.open ? "active" : ""}`}
                  onClick={history.onToggleOpen}
                  title={t("tb.history")}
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
                  title={t("tb.next")}
                  aria-label={t("tb.nextLabel")}
                >
                  <IconNext />
                </button>
              </div>

              {history.open && (
                <>
                  <div className="hist-backdrop" onClick={history.onClose} />
                  <div className="history-pop" role="dialog" aria-label={t("tb.history")}>
                    <div className="hist-head">{t("tb.history")}</div>
                    <div className="hist-list">
                      {history.items.map((it) => (
                        <div key={it.id} className={`hist-row ${it.current ? "current" : ""}`}>
                          <input
                            type="checkbox"
                            checked={it.checked}
                            onChange={() => history.onCheck(it.id)}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={t("tb.selectForCombine", { name: it.name })}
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
                        title={t("tb.combine")}
                      >
                        {history.dir === "v" ? t("tb.combineVertical") : t("tb.combineHorizontal")}
                      </button>
                      <button
                        type="button"
                        className="tbtn primary"
                        disabled={history.combineCount < 2}
                        onClick={history.onCombine}
                      >
                        {t("tb.combineRun", { n: history.combineCount })}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
            <div className="group-sep" />
          </>
        )}

        <button type="button" className="tbtn" disabled={!canUndo} onClick={onUndo} title={t("tb.undo")}>
          <IconUndo />
        </button>
        <button type="button" className="tbtn" disabled={!canRedo} onClick={onRedo} title={t("tb.redo")}>
          <IconRedo />
        </button>
        <div className="group-sep" />
        <button
          type="button"
          className="tbtn"
          disabled={!hasImage}
          onClick={onCopy}
          title={t("tb.copyTitle")}
        >
          <IconCopy />
          <span className="btn-label">{t("common.copy")}</span>
        </button>
        <button
          type="button"
          className="tbtn"
          disabled={!hasImage}
          onClick={onSave}
          title={t("tb.saveTitle")}
        >
          <IconSave />
          <span className="btn-label">{t("common.save")}</span>
        </button>
        <button type="button" className="tbtn" onClick={onOpen} title={t("tb.openTitle")}>
          <IconOpen />
          <span className="btn-label">{t("common.open")}</span>
        </button>
        <button type="button" className="tbtn primary" onClick={onNew} title={`${t("tb.new")} (${hotkeyDisplay})`}>
          <IconCamera />
          <span>{t("tb.new")}</span>
        </button>
        <div className="group-sep" />
        <button
          type="button"
          className="tbtn"
          onClick={onSettings}
          title={t("tb.settings")}
          aria-label={t("tb.settings")}
        >
          <IconGear />
        </button>
      </div>
    </header>
  );
}
