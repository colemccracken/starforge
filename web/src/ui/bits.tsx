/** Small shared pieces of the HUD. */
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Level3, Resources } from "../sim/contract";
import { MATERIAL_LONG, costEntries, fmtInt, isFree, level3Value, type Material } from "../lib/format";
import { GLOSSARY, glossaryText, type GlossaryKey } from "../lib/text";
import { Glyph } from "./Glyph";

export function Label({ children, class: cls }: { children: ComponentChildren; class?: string }) {
  return <div class={`label${cls ? ` ${cls}` : ""}`}>{children}</div>;
}

/** A term with a one-line explanation on hover and focus. */
export function Term({ k, children }: { k: GlossaryKey; children?: ComponentChildren }) {
  const g = GLOSSARY[k];
  return (
    <span class="term" tabIndex={0} data-tip={glossaryText(k)} data-tip-title={g.term}>
      {children ?? g.term}
    </span>
  );
}

export function MaterialAmount({ m, n, short, have }: { m: Material; n: number; short?: boolean; have?: number }) {
  const lacking = have !== undefined && have < n;
  return (
    <span class={`amount amount--${m}${lacking ? " amount--short" : ""}`} data-tip={MATERIAL_LONG[m]}>
      <Glyph name={m} size={13} />
      <span class="num">{fmtInt(n)}</span>
      {short ? null : <span class="amount__name">{m}</span>}
    </span>
  );
}

/** Cost line: each material with its glyph; anything you lack is marked. */
export function Cost({ cost, have }: { cost: Resources; have?: Resources }) {
  if (isFree(cost)) return <span class="cost cost--free">No cost</span>;
  return (
    <span class="cost">
      {costEntries(cost).map(([m, n]) => (
        <MaterialAmount key={m} m={m} n={n} short have={have ? have[m] : undefined} />
      ))}
    </span>
  );
}

export function Pips({ value, max, class: cls }: { value: number; max: number; class?: string }) {
  const items = [];
  for (let i = 0; i < max; i++) items.push(<i key={i} class={i < value ? "on" : ""} />);
  return (
    <span class={`pips${cls ? ` ${cls}` : ""}`} role="img" aria-label={`${value} of ${max}`}>
      {items}
    </span>
  );
}

export function LevelPips({ level }: { level: Level3 }) {
  return <Pips value={level3Value(level)} max={3} class={`pips--${level}`} />;
}

/** Thin linear progress, for transits and projects. `value` in [0, 1]. */
export function Bar({ value, tone }: { value: number; tone?: "alert" | "empire" | "throughput" | "rival" }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <div class={`bar${tone ? ` bar--${tone}` : ""}`} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}>
      <div class="bar__fill" style={{ transform: `scaleX(${v})` }} />
    </div>
  );
}

/** A progress ring: the recurring motif. `value` in [0, 1]. */
export function Ring({
  value,
  size = 64,
  stroke = 3,
  tone = "throughput",
  children,
}: {
  value: number;
  size?: number;
  stroke?: number;
  /** "player": the colour of the .pl-N around it (a third party's siege at a table). */
  tone?: "throughput" | "alert" | "empire" | "success" | "player";
  children?: ComponentChildren;
}) {
  const r = (size - stroke) / 2 - 2;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <div class={`ring ring--${tone}`} style={{ width: `${size}px`, height: `${size}px` }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle class="ring__track" cx={size / 2} cy={size / 2} r={r} stroke-width={stroke} />
        <circle
          class="ring__ticks"
          cx={size / 2}
          cy={size / 2}
          r={r + stroke / 2 + 2.5}
          stroke-width="1"
          stroke-dasharray={`1 ${((2 * Math.PI * (r + stroke / 2 + 2.5)) / 40 - 1).toFixed(3)}`}
        />
        <circle
          class="ring__fill"
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke-width={stroke}
          stroke-dasharray={`${(c * v).toFixed(2)} ${c.toFixed(2)}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      {children ? <div class="ring__inner">{children}</div> : null}
    </div>
  );
}

/** Tween a number towards its target over `ms`, eased. */
export function useTween(target: number, ms = 640): number {
  const [v, setV] = useState(target);
  const from = useRef(target);
  const cur = useRef(target);
  useEffect(() => {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || ms <= 0) {
      cur.current = target;
      setV(target);
      return;
    }
    from.current = cur.current;
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / ms);
      const e = 1 - Math.pow(1 - p, 3);
      const x = from.current + (target - from.current) * e;
      cur.current = x;
      setV(x);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

/** Global tooltip layer: any element with data-tip gets a quiet caption. */
export function TooltipLayer() {
  const [tip, setTip] = useState<{ text: string; title: string | null; x: number; y: number; below: boolean } | null>(null);
  useEffect(() => {
    let current: Element | null = null;
    const show = (el: Element) => {
      const text = el.getAttribute("data-tip");
      if (!text) return;
      current = el;
      const r = el.getBoundingClientRect();
      const below = r.top < 90;
      setTip({
        text,
        title: el.getAttribute("data-tip-title"),
        x: Math.min(innerWidth - 150, Math.max(150, r.left + r.width / 2)),
        y: below ? r.bottom + 8 : r.top - 8,
        below,
      });
    };
    const over = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.("[data-tip]");
      if (el && el !== current) show(el);
      if (!el && current) {
        current = null;
        setTip(null);
      }
    };
    const out = (e: Event) => {
      const to = (e as FocusEvent).relatedTarget as Element | null;
      if (current && (!to || !current.contains(to))) {
        current = null;
        setTip(null);
      }
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("focusin", over);
    document.addEventListener("focusout", out);
    document.addEventListener("pointerdown", () => {
      current = null;
      setTip(null);
    });
    return () => {
      document.removeEventListener("pointerover", over);
      document.removeEventListener("focusin", over);
      document.removeEventListener("focusout", out);
    };
  }, []);
  if (!tip) return null;
  return (
    <div class={`tooltip${tip.below ? " tooltip--below" : ""}`} role="tooltip" style={{ left: `${tip.x}px`, top: `${tip.y}px` }}>
      {tip.title ? <div class="tooltip__title">{tip.title}</div> : null}
      <div>{tip.text}</div>
    </div>
  );
}
