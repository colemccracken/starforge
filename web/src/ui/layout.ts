import { signal } from "@preact/signals";
import type { Rect } from "../map/camera";

/**
 * The part of the screen the map should frame: the area not covered by
 * panels. Set by whichever screen is showing (HUD or start screen).
 */
export const freeRect = signal<Rect | null>(null);

export function rectOf(el: Element): Rect {
  const b = el.getBoundingClientRect();
  return { x: b.left, y: b.top, w: b.width, h: b.height };
}

export function sameRect(a: Rect | null, b: Rect | null): boolean {
  if (!a || !b) return a === b;
  return Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.w - b.w) < 1 && Math.abs(a.h - b.h) < 1;
}
