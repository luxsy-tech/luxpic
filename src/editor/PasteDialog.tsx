//! Dialog "Bild einfügen": Platzierungsoptionen für ein Bild aus der
//! Zwischenablage – übereinander (Objekt), unten anfügen oder oben anfügen.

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
  return (
    <div
      className="settings-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="settings-card paste-card" role="dialog" aria-label="Bild einfügen">
        <header className="settings-head">
          <h2>Bild einfügen</h2>
          <button type="button" className="tbtn" onClick={onCancel} aria-label="Abbrechen">
            ✕
          </button>
        </header>

        <p className="paste-dims">
          {width} × {height} px aus der Zwischenablage – soll das Bild wohin?
        </p>

        <div className="paste-choices">
          <button type="button" className="paste-choice" onClick={() => onChoose("over")}>
            <DiagramOver />
            <strong>Übereinander</strong>
            <span>als verschiebbares Objekt auf das Bild legen</span>
          </button>
          <button type="button" className="paste-choice" onClick={() => onChoose("below")}>
            <DiagramBelow />
            <strong>Unten anfügen</strong>
            <span>Bild wächst nach unten, Inhalt bleibt liegen</span>
          </button>
          <button type="button" className="paste-choice" onClick={() => onChoose("above")}>
            <DiagramAbove />
            <strong>Oben anfügen</strong>
            <span>Bild wächst nach oben, Inhalt rutscht mit</span>
          </button>
        </div>

        <p className="hint">
          <kbd>Esc</kbd> bricht ab · <kbd>Strg</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd> fügt immer als
          neues Bild ein
        </p>
      </div>
    </div>
  );
}
