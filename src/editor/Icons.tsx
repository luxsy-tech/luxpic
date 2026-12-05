//! Inline-SVG-Icons für Werkzeuge und Aktionen (18×18, currentColor).

interface IconProps {
  size?: number;
}

const base = (size: number) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
});

export const IconCursor = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M6 3.5l12.5 7.2-5.4 1.3-2.2 5.3z" fill="currentColor" stroke="none" />
  </svg>
);

export const IconArrow = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M5 19L18.5 5.5" />
    <path d="M18.5 5.5H10.5M18.5 5.5v8" />
  </svg>
);

export const IconPen = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M4 20l4.2-1L19 8.2 15.8 5 5 15.8z" />
    <path d="M14.2 6.6l3.2 3.2" />
  </svg>
);

export const IconLine = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M5 19L19 5" />
    <circle cx="5" cy="19" r="1.6" fill="currentColor" stroke="none" />
    <circle cx="19" cy="5" r="1.6" fill="currentColor" stroke="none" />
  </svg>
);

export const IconRect = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <rect x="4" y="6" width="16" height="12" rx="1" />
  </svg>
);

export const IconEllipse = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <ellipse cx="12" cy="12" rx="8.5" ry="6" />
  </svg>
);

export const IconHighlight = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M8 15.5l7-9 3.8 2.9-7 9H8z" />
    <path d="M4 20.5h16" />
    <path d="M8 15.5l3.8 2.9" />
  </svg>
);

export const IconText = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M5 6.5V4.5h14v2" />
    <path d="M12 4.5v15" />
    <path d="M9 19.5h6" />
  </svg>
);

export const IconMarker = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="8.5" />
    <text
      x="12"
      y="16"
      textAnchor="middle"
      fontSize="10.5"
      fontWeight="700"
      fill="currentColor"
      stroke="none"
      fontFamily="Segoe UI, sans-serif"
    >
      1
    </text>
  </svg>
);

export const IconBlur = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <rect x="4" y="6" width="16" height="12" rx="2" strokeDasharray="3.2 2.4" />
    <circle cx="9" cy="11" r="1.1" fill="currentColor" stroke="none" />
    <circle cx="13" cy="9.5" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="15.5" cy="13" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="10.5" cy="14.5" r="1.5" fill="currentColor" stroke="none" />
  </svg>
);

export const IconBlackout = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <rect x="4" y="6" width="16" height="12" rx="1.5" fill="currentColor" stroke="none" />
  </svg>
);

export const IconCrop = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M7 3v14h14" />
    <path d="M3 7h14v14" />
  </svg>
);

export const IconUndo = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M8.5 7L4.5 11l4 4" />
    <path d="M4.5 11H14a5 5 0 010 10h-3" />
  </svg>
);

export const IconRedo = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M15.5 7l4 4-4 4" />
    <path d="M19.5 11H10a5 5 0 000 10h3" />
  </svg>
);

export const IconCopy = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15V6a2 2 0 012-2h9" />
  </svg>
);

export const IconSave = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M5 4h11l3 3v13H5z" />
    <path d="M8 4v5h7V4" />
    <rect x="8" y="13" width="8" height="7" />
  </svg>
);

export const IconOpen = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M3.5 19V6.5H10l2 2.5h8.5V19z" />
  </svg>
);

export const IconCamera = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M4 8.5h3.5L9 6h6l1.5 2.5H20v10H4z" />
    <circle cx="12" cy="13" r="3.4" />
  </svg>
);

export const IconGear = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="3.1" />
    <path d="M12 2.9l1.4 2.1 2.5-.4.6 2.5 2.4.9-.9 2.4.9 2.4-2.4.9-.6 2.5-2.5-.4L12 21.1l-1.4-2.1-2.5.4-.6-2.5-2.4-.9.9-2.4-.9-2.4 2.4-.9.6-2.5 2.5.4z" />
  </svg>
);

export const IconPrev = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M14.5 5.5L8 12l6.5 6.5" />
  </svg>
);

export const IconNext = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M9.5 5.5L16 12l-6.5 6.5" />
  </svg>
);

export const IconCaretDown = ({ size = 12 }: IconProps) => (
  <svg {...base(size)}>
    <path d="M6 9.5l6 6 6-6" />
  </svg>
);

/** Auswahl nach vorn (vorderes Blatt hervorgehoben). */
export const IconBringFront = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <rect x="4" y="4" width="11" height="11" rx="1.5" strokeDasharray="3 2.4" />
    <rect x="9" y="9" width="11" height="11" rx="1.5" fill="currentColor" fillOpacity="0.35" />
  </svg>
);

/** Auswahl nach hinten (hinteres Blatt hervorgehoben). */
export const IconSendBack = ({ size = 18 }: IconProps) => (
  <svg {...base(size)}>
    <rect x="4" y="4" width="11" height="11" rx="1.5" fill="currentColor" fillOpacity="0.35" />
    <rect x="9" y="9" width="11" height="11" rx="1.5" strokeDasharray="3 2.4" />
  </svg>
);
