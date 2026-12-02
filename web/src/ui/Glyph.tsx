/**
 * Glyphs: one line style throughout. 16-unit grid, 1.25 stroke, round caps
 * and joins, no fills except the throughput lens and the empire mark.
 * Colour comes from `currentColor`, so meaning is set by the parent.
 */
import type { JSX } from "preact";
import type { BodyKind, InfraKind } from "../sim/contract";

export type GlyphName =
  | InfraKind
  | BodyKind
  | "energy"
  | "capacity"
  | "throughput"
  | "upkeep"
  | "common"
  | "volatiles"
  | "rare"
  | "probe"
  | "colony"
  | "clock"
  | "pause"
  | "play"
  | "recentre"
  | "plus"
  | "minus"
  | "check"
  | "close"
  | "alert"
  | "hazard"
  | "remnant"
  | "relay"
  | "mark"
  | "reroll"
  | "arrow"
  | "menu"
  | "eye"
  | "rival"
  | "pacify"
  | "raid"
  | "assault"
  | "sensor"
  | "site"
  | "relay_cut"
  | "inbound"
  | "agent"
  | "research"
  | "warship"
  | "ground_force"
  | "fleet"
  | "capital"
  | "berth"
  | "orbit"
  | "blockade"
  | "hold"
  | "collapse"
  | "relocate"
  | "warhead"
  | "salvo"
  | "intercept"
  | "dead"
  | "overdrive"
  | "incident"
  | "isolated"
  | "exchange"
  | "table"
  | "defeated";

const P: Record<GlyphName, JSX.Element> = {
  // compute
  energy: <path d="M9.2 1.8 4.4 9.1h3.7l-1.3 5.1 4.8-7.3H7.9z" />,
  capacity: (
    <g>
      <rect x="2.5" y="2.8" width="11" height="3" rx="0.6" />
      <rect x="2.5" y="6.5" width="11" height="3" rx="0.6" />
      <rect x="2.5" y="10.2" width="11" height="3" rx="0.6" />
      <path d="M11 4.3h.01M11 8h.01M11 11.7h.01" />
    </g>
  ),
  throughput: (
    <g>
      <circle cx="6" cy="8" r="4.2" />
      <circle cx="10" cy="8" r="4.2" />
      <path d="M8 4.55a4.2 4.2 0 0 1 0 6.9 4.2 4.2 0 0 1 0-6.9z" fill="currentColor" fill-opacity="0.55" stroke="none" />
    </g>
  ),
  upkeep: (
    <g>
      <path d="M12.6 6.2A5 5 0 1 0 13 9.4" />
      <path d="M13.2 3.4v3h-3" />
    </g>
  ),
  // materials
  common: (
    <g>
      <path d="M8 1.9 13.3 5v6L8 14.1 2.7 11V5z" />
      <path d="M2.7 5 8 8l5.3-3M8 8v6.1" />
    </g>
  ),
  volatiles: <path d="M8 2.1s-4.3 5-4.3 7.9a4.3 4.3 0 0 0 8.6 0C12.3 7.1 8 2.1 8 2.1z" />,
  rare: (
    <g>
      <path d="M5.2 2.6h5.6l2.6 3.5L8 13.9 2.6 6.1z" />
      <path d="M2.6 6.1h10.8M6.3 6.1 8 13.9l1.7-7.8" />
    </g>
  ),
  // infrastructure families
  command_nexus: (
    <g>
      <circle cx="8" cy="8" r="4.6" />
      <circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none" />
      <path d="M8 1.4v1.8M8 12.8v1.8M1.4 8h1.8M12.8 8h1.8" />
    </g>
  ),
  mining_site: (
    <g>
      <path d="M2.6 6.4C4.8 3.6 11.2 3.6 13.4 6.4" />
      <path d="M8 4.3v9.9" />
      <path d="M5.6 14.2h4.8" />
    </g>
  ),
  energy_producer: <path d="M9.2 1.8 4.4 9.1h3.7l-1.3 5.1 4.8-7.3H7.9z" />,
  datacenter: (
    <g>
      <rect x="2.5" y="2.8" width="11" height="3" rx="0.6" />
      <rect x="2.5" y="6.5" width="11" height="3" rx="0.6" />
      <rect x="2.5" y="10.2" width="11" height="3" rx="0.6" />
      <path d="M11 4.3h.01M11 8h.01M11 11.7h.01" />
    </g>
  ),
  relay_uplink: (
    <g>
      <circle cx="8" cy="6.6" r="1" fill="currentColor" stroke="none" />
      <path d="M8 7.6v6.6M5.9 14.2h4.2" />
      <path d="M5.9 4.5a3 3 0 0 0 0 4.2M10.1 4.5a3 3 0 0 1 0 4.2" />
      <path d="M4.1 2.7a5.6 5.6 0 0 0 0 7.8M11.9 2.7a5.6 5.6 0 0 1 0 7.8" />
    </g>
  ),
  shipyard_ring: (
    <g>
      <ellipse cx="8" cy="8.6" rx="6.2" ry="2.4" />
      <path d="M6.4 8.6 8 3.6l1.6 5z" />
    </g>
  ),
  military_works: <path d="M3.5 9.6 8 5.4l4.5 4.2M3.5 13.4 8 9.2l4.5 4.2M8 1.8v2" />,
  ground_defense_site: <path d="M8 1.9 13 3.9v4.2c0 3-2.4 5.1-5 6-2.6-.9-5-3-5-6V3.9z" />,
  /** A spire on its foundation ring, with a halo: the ascension complex. */
  ascension_complex: (
    <g>
      <ellipse cx="8" cy="12.6" rx="5.8" ry="1.5" />
      <path d="M8 12.6 6.7 6.2 8 1.8l1.3 4.4z" />
      <ellipse cx="8" cy="6.4" rx="3.6" ry="1" stroke-opacity="0.6" />
    </g>
  ),
  // orbital installations
  /** A defence lattice: a triangulated net. */
  defense_lattice: (
    <g>
      <path d="M2.4 12.6 8 3l5.6 9.6z" />
      <path d="M5.2 7.8h5.6M5.2 7.8l2.8 4.8 2.8-4.8" />
    </g>
  ),
  /** A sensor array: a dish on a short mast. */
  sensor_array: (
    <g>
      <path d="M3.2 4.2a6 6 0 0 0 8.6 8.6z" />
      <path d="m7.5 8.5 3.6-3.6M11.1 4.9h.01" />
      <path d="M5.4 13.8h4" />
    </g>
  ),
  /** A compute platform: racks on an orbital plate. */
  compute_platform: (
    <g>
      <ellipse cx="8" cy="11.4" rx="6" ry="1.9" />
      <rect x="5" y="3" width="6" height="2.6" rx="0.5" />
      <rect x="5" y="6.6" width="6" height="2.6" rx="0.5" />
    </g>
  ),
  /** A harvest platform: a scoop over the curve of the world. */
  harvest_platform: (
    <g>
      <path d="M2 13.4c2.2-2 9.8-2 12 0" />
      <path d="M4.6 3.2h6.8L9.4 8.2H6.6z" />
      <path d="M8 8.2v2.6" stroke-dasharray="0.8 1.2" />
    </g>
  ),
  /** A strategic arsenal: a hardened silo, its hatch drawn shut. */
  strategic_arsenal: (
    <g>
      <path d="M2.6 13.4h10.8" />
      <path d="M4.4 13.4V6.6L8 4.2l3.6 2.4v6.8" />
      <path d="M6.4 13.4V9.4h3.2v4" />
    </g>
  ),
  // escalation and friction
  /** One warhead: a narrow body with fins, standing. */
  warhead: (
    <g>
      <path d="M8 1.8c1.5 1.4 2 3 2 4.8v5.2H6V6.6c0-1.8.5-3.4 2-4.8z" />
      <path d="M6 9.6 4.4 12.6V14L6 13M10 9.6l1.6 3V14L10 13" />
    </g>
  ),
  /** A salvo in flight: a high arc with its head, unlike a fleet's straight line. */
  salvo: (
    <g>
      <path d="M2 13.6C3.4 6.4 8.6 3 13.4 3.6" stroke-dasharray="1.2 1.4" />
      <path d="m11 2.2 2.6 1.4-1.8 2.4" />
      <circle cx="2.2" cy="13.6" r="0.6" />
    </g>
  ),
  /** Interception: an arc met by a short bar. */
  intercept: (
    <g>
      <path d="M2.4 13.4C3.6 8 6.4 5.6 9.4 5" stroke-dasharray="1.2 1.4" />
      <path d="m9.6 2.6 3.6 5.2" />
      <path d="M12.2 11.6h1.6M13 10.8v1.6" stroke-opacity="0.6" />
    </g>
  ),
  /** A dead world: the circle broken, nothing inside. */
  dead: (
    <g>
      <path d="M8 2.4a5.6 5.6 0 1 1-4.4 2.2" />
      <path d="M5.6 6.4 7 7.6l-.6 1.8 1.6.8" />
    </g>
  ),
  /** Overdrive: a gauge needle pushed past its mark. */
  overdrive: (
    <g>
      <path d="M2.6 11.6a5.6 5.6 0 0 1 10.8 0" />
      <path d="m8 11.2 4-5" />
      <path d="M11.6 3.6l.6 1.2M13.8 6l-1.2.5" />
    </g>
  ),
  /** An incident: a diamond warning with a bar. */
  incident: (
    <g>
      <path d="M8 1.8 14.2 8 8 14.2 1.8 8z" />
      <path d="M8 5v3.6M8 11h.01" />
    </g>
  ),
  /** A world on its own: its link broken, a store kept beside it. */
  isolated: (
    <g>
      <circle cx="6" cy="8" r="3.6" />
      <path d="M10.6 5.4l1.2-1.2M12.6 3.4l1-1" />
      <rect x="10.6" y="9.6" width="3.4" height="3.4" rx="0.5" />
    </g>
  ),
  // the table
  /** Two counter-arrows: material for material at the capital. */
  exchange: <path d="M2.5 5.5h10l-2.6-2.6M13.5 10.5h-10l2.6 2.6" />,
  /** Four seats round a ring: everyone in the match. */
  table: (
    <g>
      <circle cx="8" cy="8" r="3.4" />
      <path d="M8 1.6v1.6M8 12.8v1.6M1.6 8h1.6M12.8 8h1.6" />
    </g>
  ),
  /** A struck ring: a player out of the match. */
  defeated: (
    <g>
      <circle cx="8" cy="8" r="5.2" />
      <path d="M3.6 12.4 12.4 3.6" />
    </g>
  ),
  // bodies
  habitable_planet: (
    <g>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M3.2 9.6c1.6-1.6 3.2-.4 4.6-1.6 1.2-1 2.4-1.8 4.9-.7" />
    </g>
  ),
  barren_world: (
    <g>
      <circle cx="8" cy="8" r="5.6" />
      <circle cx="6.3" cy="9.2" r="1.3" />
      <circle cx="10" cy="5.9" r="0.8" />
    </g>
  ),
  volcanic_world: (
    <g>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M5 11 7.9 6.4l2.9 4.6" />
      <path d="M7.9 4.3v.6" />
    </g>
  ),
  ice_world: (
    <g>
      <circle cx="8" cy="8" r="5.6" />
      <path d="M3.4 5.6h9.2M5.4 11.4h5.2" />
    </g>
  ),
  moon: <path d="M10.4 2.6a5.6 5.6 0 1 0 3 9.6 4.6 4.6 0 0 1-3-9.6z" />,
  asteroid_cluster: (
    <g>
      <path d="M3 6.2 4.6 4.4l2.1.6.3 2.2-1.8 1.2-2-.6z" />
      <path d="m9.4 3.4 1.8-.6 1.3 1.4-.7 1.6-1.9-.1z" />
      <path d="m8.2 10.1 2.4-1.2 2 1.4-.2 2.4-2.6.8-1.8-1.5z" />
    </g>
  ),
  gas_giant: (
    <g>
      <circle cx="8" cy="8" r="4.4" />
      <path d="M4 6.9h8M4.1 9.3h7.8" stroke-opacity="0.6" />
      <ellipse cx="8" cy="8" rx="7.3" ry="2.1" transform="rotate(-18 8 8)" />
    </g>
  ),
  // interface
  probe: <path d="M13.5 8 3.5 3.4 5.8 8l-2.3 4.6z" />,
  colony: (
    <g>
      <path d="M8 2.4 13.6 8 8 13.6 2.4 8z" />
      <circle cx="8" cy="8" r="1.2" fill="currentColor" stroke="none" />
    </g>
  ),
  clock: (
    <g>
      <circle cx="8" cy="8" r="5.8" />
      <path d="M8 4.6V8l2.3 1.5" />
    </g>
  ),
  pause: <path d="M6 3.5v9M10 3.5v9" />,
  play: <path d="M5 3.2v9.6L12.6 8z" />,
  recentre: (
    <g>
      <circle cx="8" cy="8" r="4.4" />
      <circle cx="8" cy="8" r="0.9" fill="currentColor" stroke="none" />
      <path d="M8 1.5v2.2M8 12.3v2.2M1.5 8h2.2M12.3 8h2.2" />
    </g>
  ),
  plus: <path d="M8 3.5v9M3.5 8h9" />,
  minus: <path d="M3.5 8h9" />,
  check: <path d="m3.4 8.4 3 3 6.2-6.6" />,
  close: <path d="m4 4 8 8M12 4l-8 8" />,
  alert: (
    <g>
      <path d="M8 2.2 14.2 13H1.8z" />
      <path d="M8 6.3v3.3M8 11.3h.01" />
    </g>
  ),
  hazard: (
    <g>
      <path d="M8 2.2 14.2 13H1.8z" />
      <path d="M8 6.3v3.3M8 11.3h.01" />
    </g>
  ),
  remnant: (
    <g>
      <circle cx="8" cy="8" r="5.6" stroke-dasharray="2.2 1.6" />
      <path d="m5.6 5.6 4.8 4.8M10.4 5.6l-4.8 4.8" />
    </g>
  ),
  relay: (
    <g>
      <circle cx="3.6" cy="11.4" r="1.6" />
      <circle cx="12.4" cy="4.6" r="1.6" />
      <path d="m5 10.3 6-4.6" stroke-dasharray="1.4 1.6" />
    </g>
  ),
  mark: (
    <g>
      <circle cx="8" cy="8" r="6.6" />
      <path
        d="M8 2.9C8.3 6.6 9.4 7.7 13.1 8 9.4 8.3 8.3 9.4 8 13.1 7.7 9.4 6.6 8.3 2.9 8 6.6 7.7 7.7 6.6 8 2.9z"
        fill="currentColor"
        stroke="none"
      />
    </g>
  ),
  reroll: (
    <g>
      <path d="M12.8 6.4A5 5 0 0 0 3.6 5.2" />
      <path d="M3.2 9.6a5 5 0 0 0 9.2 1.2" />
      <path d="M3.4 2.6v2.8h2.8M12.6 13.4v-2.8H9.8" />
    </g>
  ),
  arrow: <path d="M3 8h9.5M9 4.5 12.5 8 9 11.5" />,
  menu: <path d="M3 4.5h10M3 8h10M3 11.5h10" />,
  eye: (
    <g>
      <path d="M1.8 8S4.2 3.8 8 3.8 14.2 8 14.2 8 11.8 12.2 8 12.2 1.8 8 1.8 8z" />
      <circle cx="8" cy="8" r="1.8" />
    </g>
  ),
  // skirmish
  /** The rival's mark: the empire mark's ring, with a hollow square core. */
  rival: (
    <g>
      <circle cx="8" cy="8" r="6.6" />
      <path d="M8 4.4 11.6 8 8 11.6 4.4 8z" />
    </g>
  ),
  pacify: (
    <g>
      <circle cx="8" cy="8" r="5.6" stroke-dasharray="2.2 1.6" />
      <path d="m5.4 8.2 1.8 1.8 3.5-3.8" />
    </g>
  ),
  /** A raid: a link struck through. */
  raid: (
    <g>
      <circle cx="3.6" cy="11.4" r="1.6" />
      <circle cx="12.4" cy="4.6" r="1.6" />
      <path d="M5 10.3 6.6 9M9.4 7 11 5.7" />
      <path d="m6.2 5.6 3.6 4.8" />
    </g>
  ),
  /** An assault: a reticle. */
  assault: (
    <g>
      <circle cx="8" cy="8" r="4.6" />
      <path d="M8 1.4v3.2M8 11.4v3.2M1.4 8h3.2M11.4 8h3.2" />
      <circle cx="8" cy="8" r="0.9" fill="currentColor" stroke="none" />
    </g>
  ),
  sensor: (
    <g>
      <circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none" />
      <path d="M5.2 5.2a4 4 0 0 0 0 5.6M10.8 5.2a4 4 0 0 1 0 5.6" />
      <path d="M3.1 3.1a7 7 0 0 0 0 9.8M12.9 3.1a7 7 0 0 1 0 9.8" stroke-opacity="0.6" />
    </g>
  ),
  /** A singular site: a four-point star in a fine ring. */
  site: (
    <g>
      <circle cx="8" cy="8" r="6.4" stroke-opacity="0.55" />
      <path d="M8 3.2 9 7l3.8 1L9 9l-1 3.8L7 9 3.2 8 7 7z" />
    </g>
  ),
  relay_cut: (
    <g>
      <circle cx="3.6" cy="11.4" r="1.6" />
      <circle cx="12.4" cy="4.6" r="1.6" />
      <path d="M5 10.3 6.5 9.2M9.5 6.8 11 5.7" />
      <path d="M7 6.4 9 9.6" />
    </g>
  ),
  inbound: (
    <g>
      <circle cx="8" cy="8" r="2.4" />
      <path d="M1.8 8h3.2M3.6 6.2 5.4 8 3.6 9.8" />
      <path d="M11.4 4.6a4.8 4.8 0 0 1 0 6.8" stroke-opacity="0.6" />
    </g>
  ),
  // the mind
  /** An agent: a held core inside its reservation ring. */
  agent: (
    <g>
      <circle cx="8" cy="8" r="5.8" stroke-dasharray="7.2 2" />
      <circle cx="8" cy="8" r="1.7" fill="currentColor" stroke="none" />
    </g>
  ),
  /** Research: levels climbed. */
  research: <path d="M2.6 13.2h3v-3.1h3V7h3V3.8h1.8" />,
  // war
  /** A warship: a dart with a keel line. */
  warship: (
    <g>
      <path d="M14 8 3 3.6 5.4 8 3 12.4z" />
      <path d="M5.4 8H10" stroke-opacity="0.6" />
    </g>
  ),
  /** Ground forces: a pennant on a staff, planted. */
  ground_force: (
    <g>
      <path d="M5 14V2.6" />
      <path d="M5 3h7l-2 2.6 2 2.6H5" />
      <path d="M3 14h4.4" />
    </g>
  ),
  /** A fleet: three darts in a V. */
  fleet: (
    <g>
      <path d="m14 8-4.4-2 1 2-1 2z" />
      <path d="m8.6 4.4-4.4-2 1 2-1 2z" />
      <path d="m8.6 11.6-4.4-2 1 2-1 2z" />
    </g>
  ),
  /** The capital: the nexus with a crown of three points. */
  capital: (
    <g>
      <circle cx="8" cy="9.4" r="3.8" />
      <circle cx="8" cy="9.4" r="1" fill="currentColor" stroke="none" />
      <path d="M4.6 3.8 6 5.2 8 2.6l2 2.6 1.4-1.4" />
    </g>
  ),
  /** An empty orbital berth. */
  berth: <circle cx="8" cy="8" r="4.4" stroke-dasharray="2 1.8" />,
  /** Orbit: a world with a body on its ring. */
  orbit: (
    <g>
      <circle cx="8" cy="8" r="2.6" />
      <ellipse cx="8" cy="8" rx="6.6" ry="2.6" />
      <circle cx="13.4" cy="6.6" r="0.9" fill="currentColor" stroke="none" />
    </g>
  ),
  /** A blockade: a world inside a ring of dashes. */
  blockade: (
    <g>
      <circle cx="8" cy="8" r="2.8" />
      <circle cx="8" cy="8" r="6" stroke-dasharray="1.6 1.6" />
    </g>
  ),
  /** A hold: a world with a pennant on it. */
  hold: (
    <g>
      <circle cx="7" cy="10" r="4.2" />
      <path d="M10 8V1.8h4l-1 1.4 1 1.4h-4" />
    </g>
  ),
  /** Collapse: the nexus ring broken, its core gone. */
  collapse: (
    <g>
      <path d="M12.6 5.4A5.4 5.4 0 0 1 9.4 13.2M6.6 13.2A5.4 5.4 0 0 1 4 4.2M7 2.7a5.4 5.4 0 0 1 3.6.4" />
      <path d="M8 6.4v2.4M8 10.8h.01" />
    </g>
  ),
  /** Relocation: the nexus moving along an arrow. */
  relocate: (
    <g>
      <circle cx="5" cy="8" r="3.2" />
      <circle cx="5" cy="8" r="0.9" fill="currentColor" stroke="none" />
      <path d="M9.6 8h4.6M12.4 6l1.8 2-1.8 2" />
    </g>
  ),
};

export interface GlyphProps {
  name: GlyphName;
  size?: number;
  class?: string;
  title?: string;
}

export function Glyph({ name, size = 16, class: cls, title }: GlyphProps) {
  return (
    <svg
      class={`glyph${cls ? ` ${cls}` : ""}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.25"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden={title ? undefined : "true"}
      role={title ? "img" : undefined}
    >
      {title ? <title>{title}</title> : null}
      {P[name]}
    </svg>
  );
}
