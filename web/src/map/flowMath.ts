import type { Body } from "../sim/contract";

/** Base display calibration, before allowances for link length and network density. */
const OUTPUT_PER_PULSE = 20;
/** Throughput a training run reserves per inward pulse at the homeworld. */
const TRAINING_PER_PULSE = 40;
const RESOURCE_DOT_BUDGET = 48;
const TAU = Math.PI * 2;
const SOLID_OPACITY = 0.95;
const HOLLOW_OPACITY = 0.7;

/** Production CSS can shorten 3200ms to 3.2s without changing its meaning. */
export function durationMs(cssTime: string): number {
  const value = cssTime.trim();
  return parseFloat(value) * (value.endsWith("ms") ? 1 : 1000);
}

export function idleShare(total: number, throughput: number): number {
  return total > 0 ? Math.max(0, Math.min(1, (total - throughput) / total)) : 0;
}

interface NetworkProfile {
  peak: number;
  maxPerHue: number;
}

export function networkProfile(bodies: Body[]): NetworkProfile {
  let links = 0;
  let peak = 0;
  for (const b of bodies) {
    if (!b.connected || b.is_home) continue;
    links++;
    peak = Math.max(peak, b.output?.energy ?? 0, b.output?.capacity ?? 0);
  }
  const perHue = Math.floor(RESOURCE_DOT_BUDGET / (2 * Math.max(1, links)));
  return { peak, maxPerHue: Math.min(3, Math.max(1, perHue)) };
}

export function linkDensity(output: number, length: number, spacing: number, network: NetworkProfile): number {
  if (length <= 0 || output <= 0) return 0;
  const slots = Math.min(network.maxPerHue, Math.max(1, Math.floor(length / spacing)));
  const unitsPerPulse = length < spacing ? 2 * OUTPUT_PER_PULSE : OUTPUT_PER_PULSE;
  // Normalise to the strongest contributor so two high outputs still read in proportion.
  return output / Math.max(unitsPerPulse, network.peak / slots);
}

export interface Pulse {
  /** Zero at the source, one at the destination. */
  phase: number;
  serial: number;
  hollow: boolean;
  opacity: number;
}

export function flowPhase(cycles: number): number {
  return cycles - Math.floor(cycles);
}

/** In static mode even a low-output, partly idle stream shows both kinds of mark. */
function staticPulses(density: number, idle: number): Pulse[] {
  const mixed = idle > 0 && idle < 1;
  const count = Math.max(mixed ? 2 : 1, Math.ceil(density));
  const hollowCount = mixed
    ? Math.min(count - 1, Math.max(1, Math.round(count * idle)))
    : Math.round(count * idle);
  return Array.from({ length: count }, (_, i) => ({
    phase: idle === 1 ? 0.6 * (i + 1) / (count + 1) : (i + 1) / (count + 1),
    serial: i,
    hollow: i < hollowCount,
    opacity: i < hollowCount ? HOLLOW_OPACITY : SOLID_OPACITY,
  }));
}

/** Fractional densities leave gaps between launches. Assign surplus by serial
 * number so even a share smaller than one visible dot is conserved over time. */
export function pulseTrain(density: number, cycles: number, offset: number, idle: number, reduced: boolean): Pulse[] {
  if (density <= 0) return [];
  if (reduced) return staticPulses(density, idle);
  const launch = cycles * density + offset;
  const pulses: Pulse[] = [];
  for (let serial = Math.floor(launch); serial > launch - density; serial--) {
    const phase = (launch - serial) / density;
    const hollow = Math.floor((serial + 1) * idle + offset) > Math.floor(serial * idle + offset);
    const opacity = hollow ? HOLLOW_OPACITY * Math.min(1, (0.78 - phase) / 0.22) : SOLID_OPACITY;
    if (opacity > 0) pulses.push({ phase, serial, hollow, opacity });
  }
  return pulses;
}

export function homeActivity(throughput: number, training: number, stalled: boolean, cycles: number, reduced: boolean) {
  const strength = throughput / (throughput + 80);
  const wave = reduced || stalled ? 0.5 : (1 - Math.cos(TAU * cycles * (1 + 0.5 * strength))) / 2;
  const demand = stalled ? 0 : training / TRAINING_PER_PULSE;
  return {
    strength,
    wave,
    trainingDensity: Math.min(3, demand),
    // Keep emissions proportional even above three dots by shortening their inward path time.
    trainingTempo: Math.max(1, demand / 3),
  };
}
