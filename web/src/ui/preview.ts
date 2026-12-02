import { signal } from "@preact/signals";
import type { Frame } from "../sim/contract";
import { findAction, previewAction, type PreviewAction } from "../lib/previewMath";

const hovered = signal<PreviewAction | null>(null);
const focused = signal<PreviewAction | null>(null);
const pinned = typeof location === "undefined" ? null
  : /^(\d+):([a-z_]+)$/.exec(new URLSearchParams(location.search).get("preview") ?? "");

export function actionName(a: PreviewAction) {
  return "infra" in a ? a.infra : a.kind;
}

function matches(a: PreviewAction | null, b: PreviewAction) {
  return a?.bodyId === b.bodyId && a.kind === b.kind && actionName(a) === actionName(b);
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

export function currentPreview(frame: Frame) {
  const pin = pinned && findAction(frame, Number(pinned[1]), pinned[2]!);
  if (pin) return previewAction(frame, pin);
  const active = hovered.value ?? focused.value;
  if (!active) return null;
  const live = findAction(frame, active.bodyId, actionName(active));
  return live && live.kind === active.kind ? previewAction(frame, live) : null;
}
