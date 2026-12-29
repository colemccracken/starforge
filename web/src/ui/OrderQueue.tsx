import type { ComponentChildren } from "preact";
import type { Game } from "../game/game";
import { INFRA_NAME } from "../lib/format";
import type { PreviewAction } from "../lib/previewMath";
import type { Frame, Infra, QueuedOrder } from "../sim/contract";
import { Glyph } from "./Glyph";
import { PreviewButton } from "./PreviewButton";
import "../styles/orderQueue.css";

export function upgradeOrder(body: number, infra: Infra): QueuedOrder {
  return { type: "upgrade", body, infra: infra.kind, level: Math.max(infra.min_level, infra.level + 1) };
}

function orderInfo(frame: Frame, order: QueuedOrder) {
  if (order.type === "research") {
    const track = frame.research?.tracks.find(t => t.kind === order.track);
    const option = track?.options.find(o => o.id === order.technology);
    return { name: option?.name ?? order.technology, option };
  }
  const body = frame.bodies.find(b => b.id === order.body);
  const infra = body?.infrastructure?.find(i => i.kind === order.infra);
  return { name: `${INFRA_NAME[order.infra]} L${order.level} · ${body?.name ?? order.body}`, option: infra?.upgrade };
}

function orderKey(order: QueuedOrder) {
  return order.type === "research" ? `${order.track}/${order.technology}` : `${order.body}/${order.infra}/${order.level}`;
}

/** Keep the original action (and its preview) for ready or locked projects. */
export function QueueButton({ game, frame, order, action, children }: {
  game: Game; frame: Frame; order: QueuedOrder; action?: PreviewAction; children?: ComponentChildren;
}) {
  const { name, option } = orderInfo(frame, order);
  const key = orderKey(order);
  const index = frame.queue.findIndex(item => orderKey(item) === key);
  const queued = index >= 0;
  if (frame.match.outcome || (!queued && !option?.queueable)) return <>{children}</>;
  const label = queued ? `Remove ${name} from queue` : `Queue ${name}`;
  const tip = queued ? label : "Starts automatically when ready. Materials are spent at the start.";
  const cls = `btn queue-btn${action ? " btn--small" : " btn--block"}${queued ? " is-queued" : ""}`;
  const onGo = () => game.command({ type: queued ? "cancel_queued" : "queue", order });
  const content = queued
    ? <>Queued <span class="num">#{index + 1}</span><Glyph name="close" size={12} /></>
    : <><Glyph name="clock" size={13} />Queue{order.type === "research" ? " research" : ""}</>;
  return action
    ? <PreviewButton frame={frame} action={action} class={cls} queueControl={{ label, tip }} onGo={onGo}>{content}</PreviewButton>
    : <button type="button" class={cls} aria-label={label} data-tip={tip} onClick={onGo}>{content}</button>;
}

export function OrderQueue({ game, frame }: { game: Game; frame: Frame }) {
  if (!frame.queue.length || frame.match.outcome) return null;
  return (
    <details class="order-queue">
      <summary><Glyph name="clock" size={14} /><span class="label">Queued orders</span>
        <span class="num">{frame.queue.length}</span><Glyph name="arrow" size={12} />
      </summary>
      <p>Ready orders start oldest first. Blocked orders wait. You pay when work starts.</p>
      <ol>
        {frame.queue.map((order, i) => {
          const { name, option } = orderInfo(frame, order);
          return (
            <li key={orderKey(order)}>
              <span class="num">{i + 1}</span>
              <div>{name}<p>{option?.reason ?? "Ready to start"}</p></div>
              <button type="button" class="icon-btn" aria-label={`Remove ${name} from queue`} data-tip="Remove from queue"
                onClick={() => game.command({ type: "cancel_queued", order })}><Glyph name="close" size={14} /></button>
            </li>
          );
        })}
      </ol>
    </details>
  );
}
