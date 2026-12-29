import type { PlanetFocus, SystemIdentity, SystemSettings } from "../sim/contract";
import { stellarProfile } from "../map/stellar";
import { paletteToken } from "../map/palette";

const focusNames: Record<PlanetFocus, string> = {
  habitable: "Habitable worlds",
  ice: "Ice worlds",
  asteroid_belt: "Asteroid belt",
  volcanic: "Volcanic worlds",
};

export function SystemSummary({ system, report, showName = true }: { system: SystemIdentity; report?: SystemSettings; showName?: boolean }) {
  const star = stellarProfile(system.spectral_class);
  return (
    <div class="system-summary" aria-live="polite" aria-atomic="true">
      <div class="system-summary__star">
        <span class="system-summary__disc" aria-hidden="true"
          style={{ background: paletteToken(star.core), color: paletteToken(star.glow), transform: `scale(${star.scale})` }} />
        {showName && <strong>{system.name}</strong>}
        <span>{star.label} · Class {system.spectral_class}</span>
        {report?.star && <span data-tip="All homeworlds orbit in this band. Distances are in orbital units.">
          Habitable zone {report.star.habitable_inner}–{report.star.habitable_outer}
        </span>}
      </div>
      {report && (
        <div class="system-summary__orbits">
          {"spacing" in report ? focusNames[report.planet_focus] : report.archetype.replaceAll("_", " ")}
          {` · ${report.home_moons} ${report.home_moons === 1 ? "moon" : "moons"} per home`}
          {"spacing" in report && (
            <span class="system-summary__speed" data-tip="Spacing runs from 0 (compact) to 100 (frontier). Speed applies to orbits around the star.">
              <span class="system-summary__separator"> · </span>Spacing {report.spacing} · Orbits {(report.orbit_speed_percent ?? 100) / 100}×
            </span>
          )}
        </div>
      )}
    </div>
  );
}
