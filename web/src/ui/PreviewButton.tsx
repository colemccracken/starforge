import { purseFor } from "../lib/friction";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { Frame } from "../sim/contract";
import { INFRA_NAME, fmtDuration } from "../lib/format";
import { costBlocked, payment, previewAction, type PreviewAction } from "../lib/previewMath";
import { actionName, enterPreview, leavePreview } from "./preview";
import { shortOf } from "../lib/mining";
import type { Game } from "../game/game";
import { MaterialFix } from "./MaterialFix";

function descriptionId(action: PreviewAction) {
  return `action-preview-${action.bodyId ?? "mind"}-${actionName(action)}-${action.kind}`;
}

interface ButtonProps {
  frame: Frame;
  action: PreviewAction;
  class: string;
  onGo: () => void;
  children: ComponentChildren;
  /** A waiting order can be added or removed while its immediate action is blocked. */
  queueControl?: { label: string; tip: string };
  /** Hostile orders: held to send, so they cannot go by a stray click. */
  hold?: boolean;
}

export function PreviewButton(props: ButtonProps) {
  return props.hold ? <HoldButton {...props} /> : <PlainButton {...props} />;
}

function PlainButton({ frame, action, class: cls, children, onGo, queueControl }: ButtonProps) {
  const id = descriptionId(action);
  const { enabled, reason } = action.option;
  const verdict = previewAction(frame, action).verdict;
  const descriptions: string[] = [];
  if (!enabled && reason) descriptions.push(`${id}-reason`);
  if (verdict !== reason) descriptions.push(id);
  useLayoutEffect(() => () => {
    leavePreview(action, "pointer");
    leavePreview(action, "focus");
  }, [id]);

  return (
    <>
      <button
        type="button"
        class={cls}
        aria-disabled={!enabled && !queueControl}
        data-tip={queueControl?.tip}
        aria-label={queueControl?.label ?? ("infra" in action ? `${children} ${INFRA_NAME[action.infra]}` : undefined)}
        aria-describedby={descriptions.join(" ")}
        onPointerEnter={e => { if (e.pointerType !== "touch") enterPreview(action, "pointer"); }}
        onPointerLeave={() => leavePreview(action, "pointer")}
        onPointerCancel={() => leavePreview(action, "pointer")}
        onFocus={e => { if (e.currentTarget.matches(":focus-visible")) enterPreview(action, "focus"); }}
        onBlur={() => leavePreview(action, "focus")}
        onKeyDown={e => { if (e.key === " ") e.stopPropagation(); }}
        onClick={() => { if (enabled || queueControl) onGo(); }}
      >
        {children}
      </button>
      {verdict !== reason ? <span id={id} class="sr-only">{verdict}</span> : null}
    </>
  );
}

/** The hold lengths: ordinary hostile orders, strikes, and strikes that destroy. Each is a token. */
export type HoldWeight = "hostile" | "strike" | "destroy";
const HOLD_TOKEN: Record<HoldWeight, { token: string; fallback: number }> = {
  hostile: { token: "--hold-ms", fallback: 700 },
  strike: { token: "--hold-strike-ms", fallback: 1600 },
  destroy: { token: "--hold-destroy-ms", fallback: 2600 },
};

/** How long a held order is held, from its token. */
function holdMs(weight: HoldWeight = "hostile"): number {
  const { token, fallback } = HOLD_TOKEN[weight];
  if (typeof document === "undefined") return fallback;
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(token));
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

type HoldState = "idle" | "holding" | "armed";

/**
 * Press and hold (pointer, Enter or Space) until the ring fills; letting go
 * early sends nothing. Assistive tech that clicks without a press gets a
 * two-step instead: the first activation arms the button, a second within a
 * few seconds sends it.
 */
function useHold(enabled: boolean, onGo: () => void, weight: HoldWeight = "hostile") {
  const [state, setState] = useState<HoldState>("idle");
  const timer = useRef(0);
  const pressed = useRef(false);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (state !== "armed") return;
    const t = setTimeout(() => setState("idle"), 4000);
    return () => clearTimeout(t);
  }, [state]);
  const start = () => {
    if (!enabled || pressed.current) return;
    pressed.current = true;
    setState("holding");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      pressed.current = false;
      setState("idle");
      onGo();
    }, holdMs(weight)) as unknown as number;
  };
  const cancel = () => {
    if (!pressed.current) return;
    pressed.current = false;
    clearTimeout(timer.current);
    setState("idle");
  };
  const handlers = {
    onPointerDown: (e: PointerEvent) => {
      if (e.button === 0) start();
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onBlur: () => {
      cancel();
      setState("idle");
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) start();
      }
    },
    onKeyUp: (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault(); // no synthetic click after a held key
        cancel();
      }
    },
    onClick: (e: MouseEvent) => {
      // pointer and key presses are handled by the hold; a bare click is assistive tech
      if (e.detail !== 0 || !enabled) return;
      if (state === "armed") {
        setState("idle");
        onGo();
      } else setState("armed");
    },
  };
  const cls = `btn--hold${weight !== "hostile" ? ` btn--hold-${weight}` : ""}${state === "holding" ? " is-holding" : ""}${state === "armed" ? " is-armed" : ""}`;
  return { state, handlers, cls };
}

function HoldRing() {
  return (
    <svg class="hold__ring" width="16" height="16" viewBox="-8 -8 16 16" aria-hidden="true">
      <circle class="hold__track" r="6.5" />
      <circle class="hold__fill" r="6.5" transform="rotate(-90)" pathLength="100" />
    </svg>
  );
}

function HoldButton({ frame, action, class: cls, children, onGo }: ButtonProps) {
  const id = descriptionId(action);
  const { enabled, reason } = action.option;
  const verdict = previewAction(frame, action).verdict;
  const hold = useHold(enabled, onGo);
  const descriptions: string[] = [`${id}-hold`];
  if (!enabled && reason) descriptions.push(`${id}-reason`);
  if (verdict !== reason) descriptions.push(id);
  useLayoutEffect(() => () => {
    leavePreview(action, "pointer");
    leavePreview(action, "focus");
  }, [id]);

  return (
    <>
      <button
        type="button"
        class={`${cls} ${hold.cls}`}
        aria-disabled={!enabled}
        aria-describedby={descriptions.join(" ")}
        {...hold.handlers}
        onPointerEnter={(e) => {
          if (e.pointerType !== "touch") enterPreview(action, "pointer");
        }}
        onPointerLeave={() => {
          leavePreview(action, "pointer");
          hold.handlers.onPointerLeave();
        }}
        onPointerCancel={() => {
          leavePreview(action, "pointer");
          hold.handlers.onPointerCancel();
        }}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) enterPreview(action, "focus");
        }}
        onBlur={() => {
          leavePreview(action, "focus");
          hold.handlers.onBlur();
        }}
      >
        <HoldRing />
        {hold.state === "armed" ? "Again to confirm" : children}
      </button>
      <span id={`${id}-hold`} class="sr-only">
        Hold to send.
      </span>
      {verdict !== reason ? (
        <span id={id} class="sr-only">
          {verdict}
        </span>
      ) : null}
    </>
  );
}

/**
 * A held order with no preview: abandoning a run or a project, which
 * destroys its progress. Same hold, same ring, same two-step for assistive
 * tech; `note` says what is lost.
 */
export function HoldConfirm({
  class: cls,
  children,
  onGo,
  note,
  id,
  enabled = true,
  describedBy,
  weight = "hostile",
}: {
  class: string;
  children: ComponentChildren;
  onGo: () => void;
  note: string;
  id: string;
  /** False holds nothing: the button stays, greyed, with the sim's reason beside it. */
  enabled?: boolean;
  describedBy?: string;
  /** How heavy the order is: a strike is held longer, a destroying strike longest. */
  weight?: HoldWeight;
}) {
  const hold = useHold(enabled, onGo, weight);
  return (
    <>
      <button
        type="button"
        class={`${cls} ${hold.cls}`}
        aria-disabled={!enabled}
        aria-describedby={describedBy ? `${id}-hold ${describedBy}` : `${id}-hold`}
        {...hold.handlers}
      >
        <HoldRing />
        {hold.state === "armed" ? "Again to confirm" : children}
      </button>
      <span id={`${id}-hold`} class="sr-only">
        Hold to confirm. {note}
      </span>
    </>
  );
}

/**
 * The sim's reason an order is refused, and how long until it is affordable.
 * Short of a material, the fix follows (a mine to switch, the exchange); `fix`
 * false leaves that to the caller (a list that says it once for every row).
 */
export function ActionReason({ game, frame, action, fix = true }: { game?: Game; frame: Frame; action: PreviewAction; fix?: boolean }) {
  const { option } = action;
  if (option.enabled || !option.reason) return null;
  const purse = purseFor(frame, action.bodyId);
  const wait = costBlocked(option) ? payment(purse.have, purse.income, option.cost).wait : 0;
  const short = fix ? shortOf(option.reason) : null;
  return (
    <>
      <p class="reason" id={`${descriptionId(action)}-reason`}>
        {option.reason}
        {wait === null || wait > 0 ? (
          <span class="action-wait num"> · {wait === null ? "no income to cover shortfall" : `in ${fmtDuration(wait)}`}</span>
        ) : null}
      </p>
      {short ? <MaterialFix game={game} frame={frame} m={short} /> : null}
    </>
  );
}

/** The element id that carries an order's refusal, for a list that shows the reason once and keeps each button described. */
export function reasonId(action: PreviewAction): string {
  return `${descriptionId(action)}-reason`;
}
