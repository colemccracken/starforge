/**
 * The rival has begun a training run: the most important thing that can
 * happen to the player, so it gets a beat. A plate drops in at the top of
 * the map, and the map ripples out from the rival homeworld (map/renderer).
 * It does not pause the game and it leaves by itself.
 */
import { useEffect } from "preact/hooks";
import type { Game } from "../game/game";
import { fmtDuration } from "../lib/format";
import { Glyph } from "./Glyph";

const STAY_MS = 9000;

export function Announcement({ game }: { game: Game }) {
  const a = game.announcement.value;
  const f = game.frame.value;
  useEffect(() => {
    if (!a) return;
    const id = setTimeout(() => {
      if (game.announcement.peek()?.id === a.id) game.dismissAnnouncement();
    }, STAY_MS);
    return () => clearTimeout(id);
  }, [a?.id]);
  if (!a || !f) return null;
  const rival = f.rival;
  const run = rival?.training;
  const home = a.home !== null ? f.bodies.find((b) => b.id === a.home) ?? null : null;
  const known = run && run.required_ticks !== null && run.progress_ticks !== null;
  return (
    <div class={`announce${a.wins ? " announce--wins" : ""}`} role="alert" key={a.id}>
      <span class="announce__mark" aria-hidden="true">
        <Glyph name="rival" size={18} />
      </span>
      <div class="announce__body">
        <div class="announce__kicker label">{rival?.name ?? "The rival"} has begun training</div>
        <div class="announce__title">{a.targetName}</div>
        <p class="announce__line">
          {a.wins ? "If it finishes, it wins the match. " : null}
          {known
            ? `It needs ${fmtDuration(run!.required_ticks! - run!.progress_ticks!)} of training.`
            : home
              ? `Its progress is hidden until you survey ${home.name}.`
              : "Its progress is hidden until you find and survey its homeworld."}
        </p>
      </div>
      <div class="announce__actions">
        {home ? (
          <button
            class="btn btn--quiet btn--small"
            onClick={() => {
              game.focus(home.id);
              game.dismissAnnouncement();
            }}
          >
            Show {home.name}
            <Glyph name="arrow" size={12} />
          </button>
        ) : null}
        <button class="icon-btn" onClick={() => game.dismissAnnouncement()} aria-label="Dismiss" data-tip="Dismiss">
          <Glyph name="close" size={13} />
        </button>
      </div>
    </div>
  );
}
