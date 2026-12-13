//! Dialog "Bild einfügen": Platzierungsoptionen für ein Bild aus der
//! Zwischenablage – übereinander (Objekt), unten anfügen oder oben anfügen.

import { useT, tNodes, tErr } from "../i18n";

export type PasteMode = "over" | "below" | "above";

interface Props {
  width: number;
  height: number;
  onChoose: (mode: PasteMode) => void;
  onCancel: () => void;
}

function DiagramOver() {
  return (
    <svg viewBox="0 0 64 44" width="64" height="44" aria-hidden="true">
      <rect x="6" y="6" width="34" height="24" rx="3" fill="none" stroke="currentColor" strokeWidth="3" />
      <rect x="24" y="14" width="34" height="24" rx="3" fill="currentColor" fillOpacity="0.35" stroke="currentColor" strokeWidth="3" />
    </svg>
  );
}

function DiagramBelow() {
  return (
    <svg viewBox="0 0 64 44" width="64" height="44" aria-hidden="true">
      <rect x="14" y="4" width="36" height="16" rx="3" fill="currentColor" fillOpacity="0.35" stroke="currentColor" strokeWidth="3" />
      <rect x="14" y="26" width="36" height="16" rx="3" fill="none" stroke="currentColor" strokeWidth="3" />
      <path d="M32 22v6m0 0l-4-4m4 4l4-4" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DiagramAbove() {
  return (
    <svg viewBox="0 0 64 44" width="64" height="44" aria-hidden="true">
      <rect x="14" y="4" width="36" height="16" rx="3" fill="none" stroke="currentColor" strokeWidth="3" />
      <rect x="14" y="26" width="36" height="16" rx="3" fill="currentColor" fillOpacity="0.35" stroke="currentColor" strokeWidth="3" />
      <path d="M32 22v-6m0 0l-4 4m4-4l4 4" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function PasteDialog({ width, height, onChoose, onCancel }: Props) {
  const t = useT();
  return (
    <div
      className="settings-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="settings-card paste-card" role="dialog" aria-label={t("ps.title")}>
        <header className="settings-head">
          <h2>{t("ps.title")}</h2>
          <button type="button" className="tbtn" onClick={onCancel} aria-label={t("common.cancel")}>
            ✕
          </button>
        </header>

        <p className="paste-dims">{t("ps.sizeLine", { w: width, h: height })}</p>

        <div className="paste-choices">
          <button type="button" className="paste-choice" onClick={() => onChoose("over")}>
            <DiagramOver />
            <strong>{t("ps.over")}</strong>
            <span>{t("ps.overDesc")}</span>
          </button>
          <button type="button" className="paste-choice" onClick={() => onChoose("below")}>
            <DiagramBelow />
            <strong>{t("ps.below")}</strong>
            <span>{t("ps.belowDesc")}</span>
          </button>
          <button type="button" className="paste-choice" onClick={() => onChoose("above")}>
            <DiagramAbove />
            <strong>{t("ps.above")}</strong>
            <span>{t("ps.aboveDesc")}</span>
          </button>
        </div>

        <p className="hint">{tNodes("ps.hint")}</p>
      </div>
    </div>
  );
}
