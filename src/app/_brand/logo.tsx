// The OGA MAZI mark and lockup, drawn from the master files in oga-mazi-brand/.
// The wordmark is outlined strokes (no font needed), so it renders the same everywhere.
type Tone = "forest" | "cream";

const AMBER = "#F6A821";
const FOREST = "#0E4B3A";
const CREAM = "#FFF8EC";

const HANDLE = "M158 180v-30c0-52 40-82 98-82s98 30 98 82v30";
const BUBBLE =
  "M140 160h232a60 60 0 0 1 60 60v140a60 60 0 0 1-60 60H214l-86 60c-9 6-20-2-17-12l17-58c-28-8-48-32-48-62V220a60 60 0 0 1 60-60z";
const TICK = "M184 292l52 52 100-108";

function Mark({ tone }: { tone: Tone }) {
  const body = tone === "forest" ? FOREST : CREAM;
  const tick = tone === "forest" ? CREAM : FOREST;
  return (
    <>
      <path d={HANDLE} fill="none" stroke={AMBER} strokeWidth="26" strokeLinecap="round" />
      <path d={BUBBLE} fill={body} />
      <path d={TICK} fill="none" stroke={tick} strokeWidth="40" strokeLinecap="round" strokeLinejoin="round" />
    </>
  );
}

/** The bag-shaped chat bubble on its own, for avatars, buttons and small spaces. */
export function LogoMark({ tone = "forest", className, title = "OGA MAZI" }: { tone?: Tone; className?: string; title?: string }) {
  return (
    <svg viewBox="72 48 368 444" role="img" aria-label={title} className={className}>
      <Mark tone={tone} />
    </svg>
  );
}

/** Mark plus wordmark. Use `cream` on dark green. The tagline is set in HTML where needed. */
export function Logo({ tone = "forest", className, title = "OGA MAZI" }: { tone?: Tone; className?: string; title?: string }) {
  const ink = tone === "forest" ? FOREST : CREAM;
  return (
    <svg viewBox="24 44 1146 218" role="img" aria-label={title} className={className}>
      <g transform="translate(30 26) scale(0.48)">
        <Mark tone={tone} />
      </g>
      <g transform="translate(300 82)">
        <g transform="scale(1.05)">
          <g fill="none" stroke={ink} strokeWidth="18" strokeLinecap="round" strokeLinejoin="round">
            <path d="M50 0a50 50 0 1 1 0 100a50 50 0 1 1 0-100z" />
            <path transform="translate(134 0)" d="M88 18A50 50 0 1 0 100 54H62" />
            <path transform="translate(268 0)" d="M0 100L46 0l46 100M19 66h54" />
            <path transform="translate(428 0)" d="M0 100V0l54 62L108 0v100" />
            <path transform="translate(570 0)" d="M0 100L46 0l46 100M19 66h54" />
            <path transform="translate(696 0)" d="M0 0h84L0 100h84" />
            <path transform="translate(814 0)" d="M0 0v100" />
          </g>
        </g>
      </g>
    </svg>
  );
}

/** The tick from the logo, as a small standalone glyph. Inherits colour from the text. */
export function Tick({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path d="M4 12.5l5 5L20 6.5" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
