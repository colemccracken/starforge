import { signal } from "@preact/signals";
import type { Frame } from "../sim/contract";
import { actionName, findAction, previewAction, resolveAction, type PreviewAction } from "../lib/previewMath";

export { actionName };

const hovered = signal<PreviewAction | null>(null);
const focused = signal<PreviewAction | null>(null);

/**
 * `?preview=<body>:<action>` pins a world's action (`12:datacenter`,
 * `7:claim`); `?preview=<kind>:<name>` pins a mind action
 * (`deploy:scout_director`, `research:inference_2`, `train:next`).
 */
const pinned = typeof location === "undefined" ? null
  : /^([a-z_0-9]+):([a-z_0-9]+)$/.exec(new URLSearchParams(location.search).get("preview") ?? "");

function pinnedAction(frame: Frame): PreviewAction | null {
  if (!pinned) return null;
  const [, head, name] = pinned;
  // a world's pin names the expedition or family; upgrade and repair share a family's name
  if (/^\d+$/.test(head!)) return findAction(frame, Number(head), name!);
  return resolveAction(frame, { bodyId: null, kind: head!, name: name! });
}

function matches(a: PreviewAction | null, b: PreviewAction) {
  return !!a && a.bodyId === b.bodyId && a.kind === b.kind && actionName(a) === actionName(b);
}

export function enterPreview(action: PreviewAction, source: "pointer" | "focus") {
  if (source === "focus") {
    hovered.value = null;
    focused.value = action;
  } else {
    hovered.value = action;
  }
}

export function leavePreview(action: PreviewAction, source: "pointer" | "focus") {
  const slot = source === "pointer" ? hovered : focused;
  if (matches(slot.peek(), action)) slot.value = null;
}

/** The action being inspected, re-read from this frame. */
export function currentAction(frame: Frame): PreviewAction | null {
  const pin = pinnedAction(frame);
  if (pin) return pin;
  const active = hovered.value ?? focused.value;
  if (!active) return null;
  return resolveAction(frame, { bodyId: active.bodyId, kind: active.kind, name: actionName(active) });
}

export function currentPreview(frame: Frame) {
  const a = currentAction(frame);
  return a ? previewAction(frame, a) : null;
}
