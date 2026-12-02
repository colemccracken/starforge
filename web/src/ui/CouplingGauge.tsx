/**
 * The coupling gauge. Energy (outer rail) and capacity (inner rail) are drawn
 * on one dial; throughput is the band that couples them, and it can only reach
 * as far as the shorter rail. The band is split into upkeep, training and
 * free. The longer rail's excess is shown as idle. If a player can read this,
 * they can play the game.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import type { Compute } from "../sim/contract";
import type { ActionPreview } from "../lib/previewMath";
import { fmtInt } from "../lib/format";
import { Glyph } from "./Glyph";
import { Term } from "./bits";

const W = 280;
const H = 206;
const CX = 140;
const CY = 104;
const A0 = 150;
const SWEEP = 240;
const R_E = 88;
const R_C = 60;
const R_BAND = 74;
const BAND_W = 18;

const NICE = [40, 50, 60, 80, 100, 120, 150, 200, 250, 300, 400, 500, 600, 800, 1000, 1200, 1500, 2000, 3000, 5000];

export function niceScale(v: number): number {
  const want = Math.max(40, v * 1.12);
  for (const n of NICE) if (n >= want) return n;
  return Math.ceil(want / 1000) * 1000;
}

function polar(r: number, deg: number): { x: number; y: number } {
  const a = (deg * Math.PI) / 180;
  return { x: CX + r * Math.cos(a), y: CY + r * Math.sin(a) };
}

function arc(r: number, d0: number, d1: number): string {
  if (d1 - d0 < 0.05) return "";
  const p0 = polar(r, d0);
  const p1 = polar(r, d1);
  const large = d1 - d0 > 180 ? 1 : 0;
  return `M${p0.x.toFixed(2)} ${p0.y.toFixed(2)}A${r} ${r} 0 ${large} 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
}

/** Tween a vector of numbers together. */
function useTweenVec(target: number[], ms = 700): number[] {
  const [v, setV] = useState(target);
  const cur = useRef(target);
  const key = target.join(",");
  useEffect(() => {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const from = cur.current.length === target.length ? cur.current : target;
    if (reduce) {
      cur.current = target;
      setV(target);
      return;
    }
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / ms);
      const e = 1 - Math.pow(1 - p, 3);
      const next = target.map((t, i) => (from[i] ?? t) + (t - (from[i] ?? t)) * e);
      cur.current = next;
      setV(next);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ms]);
  return v;
}

export interface GaugeProps {
  compute: Compute;
  preview?: ActionPreview | null;
  largestRail?: number;
  /** Throughput a training run needs in total (upkeep included), if one is on offer or running. */
  need: number | null;
  needLabel: string | null;
  stalled: boolean;
}

export function CouplingGauge({ compute, preview, largestRail, need, needLabel, stalled }: GaugeProps) {
  const { energy, capacity, throughput, upkeep, training, free, limiter } = compute;
  const liveScale = niceScale(Math.max(energy, capacity, need ?? 0));
  const peak = largestRail ?? Math.max(preview?.compute.energy ?? 0, preview?.compute.capacity ?? 0);
  const scaleTarget = peak > liveScale ? niceScale(peak) : liveScale;
  const current = [
    energy,
    capacity,
    throughput,
    upkeep,
    training,
    free,
    scaleTarget,
    need ?? -1,
  ] satisfies [number, number, number, number, number, number, number, number];
  const tweened = useTweenVec(current) as typeof current;
  // During inspection use the exact frame on both sides of the comparison.
  const [E, C, T, U, Tr, F, S, N] = preview ? current : tweened;
  const changesThroughput = !!preview?.change.throughput;
  const readout = preview && changesThroughput
    ? `${fmtInt(throughput)} → ${fmtInt(preview.compute.throughput)}`
    : fmtInt(Math.round(T));

  const ang = (v: number) => A0 + (SWEEP * Math.max(0, Math.min(v, S))) / S;
  const aEnd = A0 + SWEEP;
  const aT = ang(T);
  const longer = E >= C ? "energy" : "capacity";
  const gap = 0.6; // degrees between band segments

  // band segments, in order
  const segs: Array<{ cls: string; from: number; to: number }> = [];
  let acc = 0;
  for (const [cls, v] of [
    ["seg seg--upkeep", U],
    [stalled ? "seg seg--stalled" : "seg seg--training", Tr],
    ["seg seg--free", F],
  ] as Array<[string, number]>) {
    if (v > 0.05) segs.push({ cls, from: ang(acc), to: ang(acc + v) });
    acc += v;
  }

  const ticks = [];
  for (let i = 0; i <= 20; i++) {
    const a = A0 + (SWEEP * i) / 20;
    const major = i % 5 === 0;
    const p0 = polar(R_E + 4.5, a);
    const p1 = polar(R_E + (major ? 10 : 7), a);
    ticks.push(<line key={i} class={major ? "tick tick--major" : "tick"} x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} />);
  }

  const cursorIn = polar(R_C - 7, aT);
  const cursorOut = polar(R_E + 5, aT);
  const capE = polar(R_E, ang(Math.min(E, T)));
  const capC = polar(R_C, ang(Math.min(C, T)));

  let needEl = null;
  if (N >= 0 && need !== null) {
    const an = ang(N);
    const p0 = polar(R_BAND - BAND_W / 2 - 3, an);
    const p1 = polar(R_E + 10, an);
    const pl = polar(R_E + 17, an);
    const anchor = an > 255 && an < 285 ? "middle" : an < 270 ? "end" : "start";
    needEl = (
      <g class={`need${T >= N ? " need--met" : ""}`}>
        <line x1={p0.x} y1={p0.y} x2={p1.x} y2={p1.y} />
        <text x={pl.x} y={pl.y + 3} text-anchor={anchor}>
          {fmtInt(Math.round(N))}
        </text>
        <title>{needLabel ?? ""}</title>
      </g>
    );
  }

  const limiterWord =
    limiter === "balanced" ? "Balanced" : limiter === "energy" ? "Energy-bound" : "Capacity-bound";

  return (
    <div class={`gauge gauge--${limiter}${stalled ? " gauge--stalled" : ""}`}>
      <div class="gauge__dialwrap">
      <svg class="gauge__dial" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Throughput ${throughput}: energy ${energy}, capacity ${capacity}. ${limiterWord}.`}>
        <defs>
          <filter id="tp-glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="3" />
          </filter>
          <pattern id="tp-free" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect class="hatch-bg" width="4" height="4" />
            <line class="hatch" x1="0" y1="0" x2="0" y2="4" />
          </pattern>
        </defs>
        {/* tracks */}
        <path class="track track--band" d={arc(R_BAND, A0, aEnd)} stroke-width={BAND_W} />
        <path class="track" d={arc(R_E, A0, aEnd)} />
        <path class="track" d={arc(R_C, A0, aEnd)} />
        {ticks}

        {/* throughput band: glow, then segments */}
        <path class="band-glow" d={arc(R_BAND, A0, aT)} stroke-width={BAND_W} filter="url(#tp-glow)" />
        {segs.map((s, i) => (
          <path
            key={i}
            class={s.cls}
            d={arc(R_BAND, s.from + (i > 0 ? gap / 2 : 0), s.to - gap / 2)}
            stroke-width={BAND_W - 2}
            stroke={s.cls.includes("free") ? "url(#tp-free)" : undefined}
          />
        ))}

        {/* rails: the coupled part solid, the longer rail's excess idle */}
        <path class="rail rail--energy" d={arc(R_E, A0, ang(Math.min(E, T)))} />
        <path class="rail rail--capacity" d={arc(R_C, A0, ang(Math.min(C, T)))} />
        {/* the gap: the longer rail's excess sits idle; the limiter's rail shows its shortfall */}
        {longer === "energy" ? (
          <>
            <path class="rail rail--energy rail--idle" d={arc(R_E, aT + 0.8, ang(E))} />
            <path class="rail rail--capacity rail--short" d={arc(R_C, aT + 0.8, ang(E))} />
          </>
        ) : (
          <>
            <path class="rail rail--capacity rail--idle" d={arc(R_C, aT + 0.8, ang(C))} />
            <path class="rail rail--energy rail--short" d={arc(R_E, aT + 0.8, ang(C))} />
          </>
        )}

        {preview && (preview.change.energy !== 0 || preview.change.capacity !== 0) ? (
          <g class="gauge-ghost" aria-hidden="true">
            {preview.change.energy !== 0 ? <path class="rail rail--energy" d={arc(R_E, ang(E), ang(preview.compute.energy))} /> : null}
            {preview.change.capacity !== 0 ? <path class="rail rail--capacity" d={arc(R_C, ang(C), ang(preview.compute.capacity))} /> : null}
            {preview.change.throughput > 0 ? <path class="gauge-ghost__band" d={arc(R_BAND, aT, ang(preview.compute.throughput))} /> : null}
          </g>
        ) : null}
        {needEl}

        {/* the coupling line: where the shorter rail stops, throughput stops */}
        <line class="cursor" x1={cursorIn.x} y1={cursorIn.y} x2={cursorOut.x} y2={cursorOut.y} />
        <circle class={`cap cap--energy${limiter !== "capacity" ? " cap--limit" : ""}`} cx={capE.x} cy={capE.y} r={limiter !== "capacity" ? 3.4 : 2.2} />
        <circle class={`cap cap--capacity${limiter !== "energy" ? " cap--limit" : ""}`} cx={capC.x} cy={capC.y} r={limiter !== "energy" ? 3.4 : 2.2} />

        <text class={changesThroughput ? "readout readout--preview" : "readout"} x={CX} y={CY + 6} text-anchor="middle"
          textLength={changesThroughput && readout.length > 9 ? R_C * 1.75 : undefined} lengthAdjust="spacingAndGlyphs">
          {readout}
        </text>
        <text class="readout-label" x={CX} y={CY + 22} text-anchor="middle">
          THROUGHPUT
        </text>
        <text class={`verdict verdict--${limiter}`} x={CX} y={CY + 56} text-anchor="middle">
          {limiterWord.toUpperCase()}
        </text>
      </svg>
        <Side kind="energy" value={energy} limit={limiter !== "capacity"} idle={limiter === "capacity" ? energy - capacity : 0} />
        <Side kind="capacity" value={capacity} limit={limiter !== "energy"} idle={limiter === "energy" ? capacity - energy : 0} />
      </div>

      <div class="gauge__split" aria-label="Throughput allocation">
        <span class="split split--upkeep">
          <i />
          <Term k="upkeep">Upkeep</Term>
          <span class="num">{fmtInt(upkeep)}</span>
        </span>
        <span class={`split ${stalled ? "split--stalled" : "split--training"}`}>
          <i />
          <Term k="training">Training</Term>
          <span class="num">{fmtInt(training)}</span>
        </span>
        <span class="split split--free">
          <i />
          <Term k="free">Free</Term>
          <span class="num">{fmtInt(free)}</span>
        </span>
      </div>
      <p class="gauge-preview-verdict">
        {preview ? <span>{preview.verdict.split(/(\d+(?: \d{3})*)/).map((part, i) =>
          i % 2 ? <span key={i} class="num">{part}</span> : part
        )}</span> : null}
      </p>
    </div>
  );
}

function Side({ kind, value, limit, idle }: { kind: "energy" | "capacity"; value: number; limit: boolean; idle: number }) {
  return (
    <div class={`side side--${kind}${limit ? " side--limit" : ""}`}>
      <div class="side__head">
        <Glyph name={kind} size={14} />
        <Term k={kind}>{kind === "energy" ? "Energy" : "Capacity"}</Term>
      </div>
      <div class="side__value num">{fmtInt(value)}</div>
      <div class="side__note">
        {limit ? (
          <span class="chip chip--limit">
            <Term k="limiter">Limiter</Term>
          </span>
        ) : idle > 0 ? (
          <span class="side__idle">
            <span class="num">+{fmtInt(idle)}</span> <Term k="idle">idle</Term>
          </span>
        ) : null}
      </div>
    </div>
  );
}
