/**
 * A small public surface for the world view, for UI that wants to point at
 * things on the globe (for example, highlighting a site when the player
 * hovers its row in the world panel).
 */
import type { InfraKind } from "../sim/contract";

export interface SitePosition {
  /** Screen position, CSS px from the top-left of the viewport. */
  x: number;
  y: number;
  /** False when the site is on the far side or the globe is not showing. */
  visible: boolean;
}

interface SiteSource {
  siteScreenPosition(bodyId: number, kind: InfraKind): SitePosition | null;
}

let active: SiteSource | null = null;

export function setActiveWorld(source: SiteSource | null): void {
  active = source;
}

/**
 * Where an infrastructure family sits on screen this frame, or null when the
 * body is not drawn as a globe, is not owned, or has no such family.
 */
export function siteScreenPosition(bodyId: number, kind: InfraKind): SitePosition | null {
  return active ? active.siteScreenPosition(bodyId, kind) : null;
}
