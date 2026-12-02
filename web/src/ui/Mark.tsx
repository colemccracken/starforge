/**
 * A player's mark and name. The mark is the same shape the map draws over a
 * held world (your four-pointed star; a diamond, a triangle and a square for
 * the opponents), so a name in the log, on a plate or in the table points at
 * the map without leaning on colour.
 */
import type { Frame } from "../sim/contract";
import { asSlot, markOf, playerOf, slotOf, type Slot } from "../lib/players";

const PATH: Record<ReturnType<typeof markOf>, string> = {
  // the empire mark: a four-pointed star with curved flanks
  star: "M6 0.6Q6 6 11.4 6Q6 6 6 11.4Q6 6 0.6 6Q6 6 6 0.6Z",
  diamond: "M6 1.2L10.8 6L6 10.8L1.2 6Z",
  triangle: "M6 1.4L10.9 10.2H1.1Z",
  square: "M2.2 2.2H9.8V9.8H2.2Z",
};

export function Mark({ slot, size = 10, defeated = false, title }: { slot: Slot; size?: number; defeated?: boolean; title?: string }) {
  const shape = markOf(slot);
  const filled = shape === "star";
  return (
    <svg
      class={`mark mark--${shape} pl-${slot}${defeated ? " mark--defeated" : ""}`}
      width={size}
      height={size}
      viewBox="0 0 12 12"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : "true"}
      aria-label={title}
    >
      <path d={PATH[shape]} fill={filled ? "currentColor" : "none"} stroke="currentColor" stroke-width={filled ? 0 : 1.4} stroke-linejoin="round" />
    </svg>
  );
}

/**
 * A player in a sentence: mark and name in their colour. "You" for the
 * viewer. An id the frame does not list falls back to `fallback`, unmarked.
 */
export function Who({
  f,
  id,
  fallback = "the rival",
  cap = false,
  plain = false,
}: {
  f: Pick<Frame, "players" | "you">;
  id: number | null | undefined;
  fallback?: string;
  /** Start of a line: "You", "The rival". */
  cap?: boolean;
  /** Keep the surrounding text colour; only the mark carries the player. */
  plain?: boolean;
}) {
  const p = playerOf(f, id);
  if (!p) return <>{cap ? fallback.charAt(0).toUpperCase() + fallback.slice(1) : fallback}</>;
  const slot = p.you ? 0 : asSlot(p.colour);
  const name = p.you ? (cap ? "You" : "you") : p.name;
  return (
    <span class={`who pl-${slot}${plain ? " who--plain" : ""}${p.defeated ? " who--defeated" : ""}`}>
      <Mark slot={slot} defeated={p.defeated} />
      {name}
    </span>
  );
}

/** The class that puts a player's colour on a container (and rebinds the rival tokens inside it). */
export function plClass(f: Pick<Frame, "players" | "you">, id: number | null | undefined): string {
  return `pl-${slotOf(f, id)}`;
}
