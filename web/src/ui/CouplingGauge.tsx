/**
 * The coupling gauge. Energy (outer rail) and capacity (inner rail) are drawn
 * on one dial; throughput is the band that couples them, and it can only reach
 * as far as the shorter rail. The longer rail's excess is shown as idle. If a
 * player can read this, they can play the game.
 *
 * The band is a queue, in the sim's service order: upkeep, training, agents
 * (one bead each), research (one share per running project, oldest first),
 * then free. Load the sim has shed (research paused, agents suspended,
 * training stalled) is drawn as a dashed ghost, one per paused project,
 * continuing from the end of what is funded, so a shortfall shows as ghost
 * running past the coupling line. Hovering a choice redraws the band as it
 * would be after it.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { Frame } from "../sim/contract";
import type { ActionPreview } from "../lib/previewMath";
import { mindAwake, shedOf, shedSentence, type SplitKey } from "../lib/allocation";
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
  frame: Frame;
  preview?: ActionPreview | null;
  largestRail?: number;
  /** Throughput a training run needs in total (upkeep included), if one is on offer or running. */
  need: number | null;
  needLabel: string | null;
  /** Open the mind on a tab (the agents and research cells of the ledger). */
  onOpen?: (tab: "agents" | "research") => void;
}

interface Seg {
  cls: string;
  from: number;
  to: number;
}

export function CouplingGauge({ frame, preview, largestRail, need, needLabel, onOpen }: GaugeProps) {
  const compute = frame.compute;
  const { energy, capacity, throughput, limiter } = compute;
  const run = frame.training;
  const stalled = !!run?.stalled;
  const shed = shedOf(frame);
  const running = frame.agents.filter((a) => a.active && !a.suspended);
  const funded = compute.upkeep + compute.training + compute.agents + compute.research;
  const liveScale = niceScale(Math.max(energy, capacity, need ?? 0, funded + shed.total));
  const peak = largestRail ?? Math.max(preview?.compute.energy ?? 0, preview?.compute.capacity ?? 0);
  const scaleTarget = peak > liveScale ? niceScale(peak) : liveScale;
  const current = [
    energy,
    capacity,
    throughput,
    compute.upkeep,
    compute.training,
    compute.agents,
    compute.research,
    compute.free,
    shed.total,
    scaleTarget,
    need ?? -1,
  ];
  const tweened = useTweenVec(current);
  // During inspection use the exact frame on both sides of the comparison.
  const [E, C, T, U, Tr, Ag, Rs, F, Sh, S, N] = (preview ? current : tweened) as [number, number, number, number, number, number, number, number, number, number, number];
  const changesThroughput = !!preview?.change.throughput;
  const readout = preview && changesThroughput
    ? `${fmtInt(throughput)} → ${fmtInt(preview.compute.throughput)}`
    : fmtInt(Math.round(T));

  const ang = (v: number) => A0 + (SWEEP * Math.max(0, Math.min(v, S))) / S;
  const aEnd = A0 + SWEEP;
  const aT = ang(T);
  const longer = E >= C ? "energy" : "capacity";
  const gap = 0.6; // degrees between band segments

  // the queue, in service order; a preview redraws it as it would be after
  const alloc = preview?.allocation ?? null;
  const split = alloc ? alloc.after : { upkeep: U, training: Tr, agents: Ag, research: Rs, free: F };
  const segs: Seg[] = [];
  let acc = 0;
  const push = (cls: string, v: number) => {
    if (v > 0.05) segs.push({ cls, from: ang(acc), to: ang(acc + v) });
    acc += v;
  };
  const incoming = (part: SplitKey) => (alloc && alloc.part === part && alloc.delta > 0 ? alloc.delta : 0);
  push("seg seg--upkeep", split.upkeep);
  push(stalled ? "seg seg--stalled" : "seg seg--training", split.training - incoming("training"));
  push("seg seg--training seg--incoming", incoming("training"));
  // one bead per running agent, in proportion to its reservation
  const beads = running.map((a) => a.throughput);
  const beadTotal = beads.reduce((s, v) => s + v, 0);
  const agentsNow = split.agents - incoming("agents");
  if (beadTotal > 0 && agentsNow > 0.05) for (const b of beads) push("seg seg--agent", (agentsNow * b) / beadTotal);
  else push("seg seg--agent", agentsNow);
  push("seg seg--agent seg--incoming", incoming("agents"));
  // one share per running project, in the order they were started (the order they are served)
  const shares = (frame.research?.projects ?? []).filter((p) => !p.paused).map((p) => p.throughput);
  const shareTotal = shares.reduce((s, v) => s + v, 0);
  const researchNow = split.research - incoming("research");
  if (shareTotal > 0 && researchNow > 0.05) for (const v of shares) push("seg seg--research", (researchNow * v) / shareTotal);
  else push("seg seg--research", researchNow);
  push("seg seg--research seg--incoming", incoming("research"));
  const fundedEnd = acc;
  push("seg seg--free", split.free);
  // a retire gives a reservation back: mark where it was
  const outgoing = alloc && alloc.delta < 0 ? { from: ang(fundedEnd), to: ang(fundedEnd - alloc.delta) } : null;

  // shed load: dashed ghosts from the end of what is funded, in the order it would come back
  const ghosts: Seg[] = [];
  if (!alloc && Sh > 0.05) {
    let g = fundedEnd;
    const scaleShed = shed.total > 0 ? Sh / shed.total : 0;
    for (const [cls, v] of [
      ["shed shed--training", shed.training],
      ...shed.agents.map((a) => ["shed shed--agent", a.throughput] as [string, number]),
      ...shed.projects.map((p) => ["shed shed--research", p.throughput] as [string, number]),
    ] as Array<[string, number]>) {
      const w = v * scaleShed;
      if (w > 0.05) ghosts.push({ cls, from: ang(g), to: ang(g + w) });
      g += w;
    }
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
  // agents and research keep out of the way until something in them can be done
  const mind = mindAwake(frame);
  const line = preview ? preview.verdict : mind ? shedSentence(frame) : null;
  const ri = R_BAND - BAND_W / 2 + 1.2;
  const ro = R_BAND + BAND_W / 2 - 1.2;

  return (
    <div class={`gauge gauge--${limiter}${stalled ? " gauge--stalled" : ""}${mind ? " gauge--mind" : ""}`}>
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
          <pattern id="tp-research" width="3" height="3" patternUnits="userSpaceOnUse">
            <rect class="dots-bg" width="3" height="3" />
            <circle class="dots" cx="1.5" cy="1.5" r="0.85" />
          </pattern>
        </defs>
        {/* tracks */}
        <path class="track track--band" d={arc(R_BAND, A0, aEnd)} stroke-width={BAND_W} />
        <path class="track" d={arc(R_E, A0, aEnd)} />
        <path class="track" d={arc(R_C, A0, aEnd)} />
        {ticks}

        {/* throughput band: glow, then the queue */}
        <path class="band-glow" d={arc(R_BAND, A0, aT)} stroke-width={BAND_W} filter="url(#tp-glow)" />
        {segs.map((s, i) => (
          <path
            key={i}
            class={s.cls}
            d={arc(R_BAND, s.from + (i > 0 ? gap / 2 : 0), s.to - gap / 2)}
            stroke-width={BAND_W - 2}
            stroke={s.cls.includes("free") ? "url(#tp-free)" : s.cls.includes("research") && !s.cls.includes("incoming") ? "url(#tp-research)" : undefined}
          />
        ))}
        {outgoing ? (
          <g class="seg-outgoing" aria-hidden="true">
            <path d={arc(ri, outgoing.from, outgoing.to)} />
            <path d={arc(ro, outgoing.from, outgoing.to)} />
          </g>
        ) : null}
        {ghosts.map((g, i) => (
          <g key={i} class={g.cls} aria-hidden="true">
            <path class="shed__fill" d={arc(R_BAND, g.from + gap / 2, g.to - gap / 2)} stroke-width={BAND_W - 2} />
            <path class="shed__edge" d={arc(ri, g.from + gap / 2, g.to - gap / 2)} />
            <path class="shed__edge" d={arc(ro, g.from + gap / 2, g.to - gap / 2)} />
          </g>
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

      {mind ? (
        <Ledger frame={frame} preview={preview ?? null} onOpen={onOpen} />
      ) : (
        <div class="gauge__split" aria-label="Throughput allocation">
          <span class="split split--upkeep">
            <i />
            <Term k="upkeep">Upkeep</Term>
            <span class="num">{fmtInt(compute.upkeep)}</span>
          </span>
          <span class={`split ${stalled ? "split--stalled" : "split--training"}`}>
            <i />
            <Term k="training">Training</Term>
            <span class="num">{fmtInt(compute.training)}</span>
          </span>
          <span class="split split--free">
            <i />
            <Term k="free">Free</Term>
            <span class="num">{fmtInt(compute.free)}</span>
          </span>
        </div>
      )}
      <p class={`gauge-preview-verdict${!preview && line ? " gauge-preview-verdict--shed" : ""}`} aria-live="polite">
        {line ? <span key={preview ? "preview" : "shed"}>{line.split(/(\d+(?: \d{3})*)/).map((part, i) =>
          i % 2 ? <span key={i} class="num">{part}</span> : part
        )}</span> : null}
      </p>
    </div>
  );
}

/**
 * Five cells under the dial, one per share of throughput, in the band's
 * order. Agents and research open the mind. A shed share says so in its
 * note line; a hovered choice shows the share it would change.
 */
function Ledger({ frame, preview, onOpen }: { frame: Frame; preview: ActionPreview | null; onOpen?: (tab: "agents" | "research") => void }) {
  const c = frame.compute;
  const alloc = preview?.allocation ?? null;
  const shed = shedOf(frame);
  const run = frame.training;
  const deployed = frame.agents.filter((a) => a.active);
  const projects = frame.research?.projects ?? [];
  const pausedN = shed.projects.length;
  const value = (k: SplitKey) => (alloc ? alloc.after[k] : c[k]);
  const delta = (k: SplitKey) => (alloc ? alloc.after[k] - alloc.before[k] : 0);
  const cell = (k: SplitKey, label: ComponentChildren, note: ComponentChildren, opts: { alert?: boolean; tab?: "agents" | "research"; aria?: string } = {}) => {
    const d = delta(k);
    const content = (
      <>
        <i class={`ledger__sw ledger__sw--${k}`} aria-hidden="true" />
        <span class="ledger__label">{label}</span>
        <span class={`ledger__value num${d ? " is-changing" : ""}`}>{fmtInt(value(k))}</span>
        <span class="ledger__note">{d ? <span class="num ledger__delta">{d > 0 ? "+" : "−"}{fmtInt(Math.abs(d))}</span> : note}</span>
      </>
    );
    const cls = `ledger__cell ledger__cell--${k}${opts.alert ? " is-shed" : ""}${d ? " is-changing" : ""}`;
    return opts.tab && onOpen ? (
      <button type="button" class={`${cls} ledger__cell--open`} onClick={() => onOpen(opts.tab!)} aria-label={opts.aria}>
        {content}
      </button>
    ) : (
      <div class={cls}>{content}</div>
    );
  };
  const pct = (p: (typeof projects)[number]) => Math.min(1, p.progress_ticks / Math.max(1, p.required_ticks));
  const doneWord = projects.length === 1 && !projects[0]!.paused ? `, ${Math.floor(pct(projects[0]!) * 100)}% done` : "";
  return (
    <div class="ledger" role="group" aria-label="Throughput allocation">
      {cell("upkeep", <Term k="upkeep">Upkeep</Term>, null)}
      {cell(
        "training",
        <Term k="training">{run?.kind === "ascension" ? "Ascend" : "Training"}</Term>,
        run?.stalled ? <span class="t-alert">{run.kind === "ascension" ? "interrupted" : "stalled"}</span> : run ? <span class="ledger__running">running</span> : null,
        { alert: !!run?.stalled },
      )}
      {cell(
        "agents",
        <span class="ledger__open">Agents</span>,
        deployed.length ? (
          <span class="beads" aria-hidden="true">
            {deployed.map((a) => (
              <i key={a.kind} class={a.suspended ? "is-suspended" : ""} />
            ))}
          </span>
        ) : (
          <span class="ledger__none">none</span>
        ),
        {
          alert: shed.agents.length > 0,
          tab: "agents",
          aria: `Agents: ${fmtInt(c.agents)} reserved, ${deployed.length - shed.agents.length} running${shed.agents.length ? `, ${shed.agents.length} suspended` : ""}. Open agents.`,
        },
      )}
      {cell(
        "research",
        <span class="ledger__open">Research</span>,
        projects.length === 1 && projects[0]!.paused ? (
          <span class="t-alert">paused</span>
        ) : projects.length > 6 ? (
          // Individual progress bars no longer fit the ledger at this size.
          <span class="num" data-tip={`${projects.length - pausedN} running, ${pausedN} paused`}>
            {projects.length - pausedN} / {projects.length}
          </span>
        ) : projects.length ? (
          // one hairline per project, oldest first; a paused one dashed in alert
          <span class="ledger__bars" aria-hidden="true">
            {projects.map((p) => (
              <span key={p.technology} class={`ledger__bar${p.paused ? " is-paused" : ""}`}>
                <i style={{ transform: `scaleX(${p.paused ? 0 : pct(p)})` }} />
              </span>
            ))}
          </span>
        ) : (
          <span class="ledger__none">idle</span>
        ),
        {
          alert: shed.researchPaused,
          tab: "research",
          aria: `Research: ${fmtInt(c.research)} reserved${
            projects.length ? `, ${projects.length - pausedN} running${pausedN ? `, ${pausedN} paused` : ""}${doneWord}` : ", no project"
          }. Open research.`,
        },
      )}
      {cell("free", <Term k="free">Free</Term>, null)}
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
