import { useLayoutEffect } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { Frame } from "../sim/contract";
import { INFRA_NAME, fmtInt } from "../lib/format";
import { costBlocked, payment, previewAction, type PreviewAction } from "../lib/previewMath";
import { actionName, enterPreview, leavePreview } from "./preview";

function descriptionId(action: PreviewAction) {
  return `action-preview-${action.bodyId}-${actionName(action)}-${action.kind}`;
}

interface ButtonProps {
  frame: Frame;
  action: PreviewAction;
  class: string;
  onGo: () => void;
  children: ComponentChildren;
}

export function PreviewButton({ frame, action, class: cls, children, onGo }: ButtonProps) {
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
        aria-disabled={!enabled}
        aria-label={"infra" in action ? `${children} ${INFRA_NAME[action.infra]}` : undefined}
        aria-describedby={descriptions.join(" ")}
        onPointerEnter={e => { if (e.pointerType !== "touch") enterPreview(action, "pointer"); }}
        onPointerLeave={() => leavePreview(action, "pointer")}
        onPointerCancel={() => leavePreview(action, "pointer")}
        onFocus={e => { if (e.currentTarget.matches(":focus-visible")) enterPreview(action, "focus"); }}
        onBlur={() => leavePreview(action, "focus")}
        onKeyDown={e => { if (e.key === " ") e.stopPropagation(); }}
        onClick={() => { if (enabled) onGo(); }}
      >
        {children}
      </button>
      {verdict !== reason ? <span id={id} class="sr-only">{verdict}</span> : null}
    </>
  );
}

export function ActionReason({ frame, action }: { frame: Frame; action: PreviewAction }) {
  const { option } = action;
  if (option.enabled || !option.reason) return null;
  const wait = costBlocked(option) ? payment(frame.stockpiles, frame.income, option.cost).wait : 0;
  return (
    <p class="reason" id={`${descriptionId(action)}-reason`}>
      {option.reason}
      {wait === null || wait > 0 ? (
        <span class="action-wait num"> · {wait === null ? "no income to cover shortfall" : `in ${fmtInt(wait)} s`}</span>
      ) : null}
    </p>
  );
}
