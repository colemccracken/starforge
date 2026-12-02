/**
 * The tier sigil: a mind's tier drawn as rings, arcs and hairlines, more
 * intricate at each tier and cumulative, so a higher tier always contains
 * the lower ones. The same mark is used for you (brass) and the rival
 * (its colour) everywhere a tier is shown. While a run is under way the
 * next tier's strokes are drawn faintly and fill in with its progress.
 *
 *   1 Foundation    a ring and its centre
 *   2 Analytical    an inner ring
 *   3 Strategic     four cardinal hairlines
 *   4 Transcendent  two counter-arcs, each with end beads
 *   5 Superintelligence  a fine outer ring, diagonal rays and a star core
 */
import type { JSX } from "preact";

const C = 12;
const rad = (deg: number) => (deg * Math.PI) / 180;
const pt = (r: number, deg: number) => [C + r * Math.cos(rad(deg)), C + r * Math.sin(rad(deg))] as const;

function arcPath(r: number, d0: number, d1: number): string {
  const [x0, y0] = pt(r, d0);
  const [x1, y1] = pt(r, d1);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

interface Stroke {
  tier: number;
  el: (cls: string, i: number) => JSX.Element;
}

const bead = (r: number, deg: number, cls: string, key: string) => {
  const [x, y] = pt(r, deg);
  return <circle key={key} class={`${cls} sigil__bead`} cx={x} cy={y} r={0.9} />;
};

const STROKES: readonly Stroke[] = [
  { tier: 1, el: (cls, i) => <circle key="r9" class={cls} style={{ "--i": i }} cx={C} cy={C} r={9} pathLength={1} /> },
  { tier: 2, el: (cls, i) => <circle key="r5" class={cls} style={{ "--i": i }} cx={C} cy={C} r={5} pathLength={1} /> },
  {
    tier: 3,
    el: (cls, i) => (
      <path key="ticks" class={cls} style={{ "--i": i }} d="M12 0.9V2.6M12 21.4V23.1M0.9 12H2.6M21.4 12H23.1" pathLength={1} />
    ),
  },
  {
    tier: 4,
    el: (cls, i) => (
      <g key="arcs" style={{ "--i": i }}>
        <path class={cls} d={`${arcPath(7, -80, -10)}${arcPath(7, 100, 170)}`} pathLength={1} />
        {bead(7, -80, cls, "b1")}
        {bead(7, -10, cls, "b2")}
        {bead(7, 100, cls, "b3")}
        {bead(7, 170, cls, "b4")}
      </g>
    ),
  },
  {
    tier: 5,
    el: (cls, i) => (
      <g key="crown" style={{ "--i": i }}>
        <circle class={`${cls} sigil__fine`} cx={C} cy={C} r={11.2} pathLength={1} />
        <path
          class={cls}
          d={[45, 135, 225, 315]
            .map((d) => {
              const [x0, y0] = pt(9.9, d);
              const [x1, y1] = pt(11.6, d);
              return `M${x0.toFixed(2)} ${y0.toFixed(2)}L${x1.toFixed(2)} ${y1.toFixed(2)}`;
            })
            .join("")}
          pathLength={1}
        />
      </g>
    ),
  },
];

export interface SigilProps {
  tier: number;
  size?: number;
  /** "you" draws in brass, "rival" in the rival's colour; "plain" leaves colour to the parent. */
  side?: "you" | "rival" | "plain";
  /** A run under way toward `next.tier`: its strokes are drawn faintly and filled to `progress` (0..1, null when unknown). */
  next?: { tier: number; progress: number | null } | null;
  /** Draw the strokes in, one after another (the tier-up beat). */
  draw?: boolean;
  class?: string;
  title?: string;
}

export function Sigil({ tier, size = 24, side = "you", next = null, draw = false, class: cls, title }: SigilProps) {
  const sw = size <= 16 ? 1.7 : size <= 24 ? 1.35 : size <= 48 ? 1 : 0.7;
  const els: JSX.Element[] = [];
  let i = 0;
  for (const s of STROKES) {
    if (s.tier <= tier) {
      els.push(s.el("sigil__s", i++));
    } else if (next && s.tier <= next.tier) {
      els.push(s.el("sigil__s sigil__s--ghost", i));
      if (next.progress !== null && next.progress > 0) {
        els.push(
          <g key={`p${s.tier}`} class="sigil__progress" style={{ "--p": Math.min(1, next.progress) }}>
            {s.el("sigil__s sigil__s--fill", i)}
          </g>,
        );
      }
      i++;
    }
  }
  const core =
    tier >= 5 ? (
      <path class="sigil__core" d="M12 9.6 12.7 11.3 14.4 12 12.7 12.7 12 14.4 11.3 12.7 9.6 12 11.3 11.3z" />
    ) : (
      <circle class="sigil__core" cx={C} cy={C} r={size <= 16 ? 1.6 : 1.25} />
    );
  return (
    <svg
      class={`sigil sigil--${side}${draw ? " sigil--draw" : ""}${cls ? ` ${cls}` : ""}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={sw}
      stroke-linecap="round"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : "true"}
      aria-label={title}
    >
      {els}
      {core}
    </svg>
  );
}
