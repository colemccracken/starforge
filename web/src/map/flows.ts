import type { Body, Frame } from "../sim/contract";
import type { Palette } from "./palette";
import { durationMs, flowPhase, homeActivity, idleShare, linkDensity, networkProfile, pulseTrain } from "./flowMath";

/**
 * Traffic on the relay network. The renderer calls these from drawRelays;
 * everything about how flows look lives in this file.
 */

type Ctx = CanvasRenderingContext2D;
const TAU = Math.PI * 2;
const GOLDEN_TURN = (Math.sqrt(5) - 1) / 2;

export interface RelayFlowInput {
  frame: Frame;
  /** The connected colony at the far end of this link. */
  body: Body;
  /** Screen position of the link's end at the homeworld. */
  home: { x: number; y: number };
  /** Screen position of the link's end at the colony. */
  colony: { x: number; y: number };
  /** performance.now() */
  now: number;
  reducedMotion: boolean;
}

export interface HomeFlowInput {
  frame: Frame;
  /** Screen position and drawn radius of the homeworld. */
  x: number;
  y: number;
  r: number;
  now: number;
  reducedMotion: boolean;
}

// Canvas uses CSS-pixel geometry from the same stylesheet as the HUD ghosts.
function readFlowStyle() {
  const css = getComputedStyle(document.documentElement);
  const number = (name: string) => parseFloat(css.getPropertyValue(name));
  return {
    radius: number("--flow-radius"),
    carrierRadius: number("--flow-carrier-radius"),
    offset: number("--flow-lane-offset"),
    spacing: number("--flow-spacing"),
    traverse: durationMs(css.getPropertyValue("--flow-traverse")),
    haloOffset: number("--flow-halo-offset"),
    excursion: number("--flow-halo-excursion"),
    period: durationMs(css.getPropertyValue("--flow-halo-period")),
    reach: number("--flow-training-reach"),
    hair: number("--hair"),
    dash: number("--sp-1"),
  };
}
let style: ReturnType<typeof readFlowStyle> | undefined;
let network: { frame: Frame; profile: ReturnType<typeof networkProfile> } | undefined;

/** Called once per established relay link, after the link line is drawn. */
export function drawRelayFlow(ctx: Ctx, pal: Palette, input: RelayFlowInput): void {
  const { frame, body, home, colony, now, reducedMotion } = input;
  const dx = home.x - colony.x;
  const dy = home.y - colony.y;
  const length = Math.hypot(dx, dy);
  if (!length) return;

  const s = style ??= readFlowStyle();
  const cycles = now / s.traverse;
  const seed = flowPhase(body.id * GOLDEN_TURN);
  // a world whose relay is cut carries nothing, so it takes no share of the dots
  if (network?.frame !== frame) network = { frame, profile: networkProfile(frame.bodies.filter((b) => b.relay?.status !== "cut")) };
  const ux = dx / length;
  const uy = dy / length;

  ctx.save();
  ctx.lineWidth = s.hair;
  // A brass dash keeps even an empty relay live. Pigmented dots run either side.
  const ph = reducedMotion ? 0.5 : flowPhase(cycles + seed);
  const x = colony.x + dx * ph;
  const y = colony.y + dy * ph;
  ctx.globalAlpha = 0.24 + 0.12 * Math.sin(Math.PI * ph);
  ctx.strokeStyle = pal.empire;
  ctx.beginPath();
  ctx.moveTo(x - ux * s.carrierRadius, y - uy * s.carrierRadius);
  ctx.lineTo(x + ux * s.carrierRadius, y + uy * s.carrierRadius);
  ctx.stroke();

  for (const hue of ["energy", "capacity"] as const) {
    const density = linkDensity(body.output?.[hue] ?? 0, length, s.spacing, network.profile);
    const idle = idleShare(frame.compute[hue], frame.compute.throughput);
    const offset = hue === "energy" ? s.offset : -s.offset;
    const pulses = pulseTrain(density, cycles, flowPhase(seed + (hue === "energy" ? 0 : 0.5)), idle, reducedMotion);
    ctx.fillStyle = ctx.strokeStyle = pal[hue];
    for (const pulse of pulses) {
      ctx.globalAlpha = pulse.opacity;
      ctx.beginPath();
      ctx.arc(colony.x + dx * pulse.phase - uy * offset, colony.y + dy * pulse.phase + ux * offset, s.radius, 0, TAU);
      if (pulse.hollow) ctx.stroke();
      else ctx.fill();
    }
  }
  ctx.restore();
}

/** Called once per frame for the homeworld, after all links. */
export function drawHomeFlow(ctx: Ctx, pal: Palette, { frame, x, y, r, now, reducedMotion }: HomeFlowInput): void {
  const stalled = !!frame.training?.stalled;
  const { throughput, training } = frame.compute;
  if (!stalled && throughput <= 0) return;
  const s = style ??= readFlowStyle();
  const activity = homeActivity(throughput, frame.training ? training : 0, stalled, now / s.period, reducedMotion);
  const halo = r + s.haloOffset + s.excursion * activity.strength * activity.wave;

  ctx.save();
  ctx.lineWidth = s.hair;
  ctx.strokeStyle = stalled ? pal.alert : pal.throughput;
  ctx.globalAlpha = stalled ? 0.7 : 0.18 + activity.strength * (0.25 + 0.15 * activity.wave);
  if (stalled) ctx.setLineDash([s.dash, s.dash]);
  ctx.beginPath();
  ctx.arc(x, y, halo, 0, TAU);
  ctx.stroke();

  ctx.fillStyle = pal.throughput;
  const cycles = now / s.traverse * activity.trainingTempo;
  for (const pulse of pulseTrain(activity.trainingDensity, cycles, 0, 0, reducedMotion)) {
    const angle = TAU * flowPhase(pulse.serial * GOLDEN_TURN);
    const distance = r + (s.haloOffset + s.reach) * (1 - pulse.phase);
    ctx.globalAlpha = pulse.opacity * 0.8;
    ctx.beginPath();
    ctx.arc(x + distance * Math.cos(angle), y + distance * Math.sin(angle), s.radius, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}
