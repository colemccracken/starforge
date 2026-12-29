import { useEffect, useRef, useState } from "preact/hooks";
import type { Game } from "../game/game";
import { repairs } from "../lib/repairs";
import type { Frame } from "../sim/contract";
import { Glyph } from "./Glyph";
import { OrderQueue } from "./OrderQueue";
import { Repairs } from "./Repairs";
import "../styles/notifications.css";

/** Outstanding work is derived from the current frame, including after a reload. */
export function NotificationTray({ game, frame }: { game: Game; frame: Frame }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const damage = repairs(frame);
  const queued = frame.queue.length;
  const count = damage.length + queued;
  const summary = [
    damage.length ? `${damage.length} ${damage.length === 1 ? "repair" : "repairs"} needed` : "",
    queued ? `${queued} queued ${queued === 1 ? "order" : "orders"}` : "",
  ].filter(Boolean).join(" · ");
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!open) return;
    const dismiss = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      close();
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div class="notifications" ref={root}>
      <button type="button" ref={trigger} class="icon-btn notifications__bell"
        aria-label="Notifications" aria-expanded={open} aria-controls={open ? "notifications" : undefined}
        aria-describedby="notifications-summary" title={open ? undefined : summary || "Notifications"}
        onClick={() => setOpen(!open)}>
        <Glyph name="bell" size={17} />
        {count > 0 && <span class="notifications__count num" aria-hidden="true"
          data-tone={damage[0]?.infra.condition === "offline" ? "offline" : damage.length ? "repair" : "queue"}>
          {count}
        </span>}
      </button>
      <span class="sr-only" id="notifications-summary" aria-live="polite">{summary || "No pending notifications"}</span>
      {open && (
        <section class="notifications__tray panel" id="notifications" aria-label="Notifications">
          <header>
            <h2>Notifications</h2>
            <button type="button" class="icon-btn" onClick={close} aria-label="Close notifications" data-tip="Close (Esc)">
              <Glyph name="close" size={13} />
            </button>
          </header>
          {count === 0 && <p class="muted">No repairs or queued orders.</p>}
          {damage.length > 0 && <Repairs game={game} items={damage} onSelect={() => {
            setOpen(false);
            if (matchMedia("(max-width: 980px)").matches) game.toggleCompactPanel(null);
          }} />}
          {queued > 0 && <OrderQueue game={game} frame={frame} />}
        </section>
      )}
    </div>
  );
}
