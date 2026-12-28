import type { Game } from "../game/game";
import { matchAlert } from "../lib/alerts";
import { Glyph } from "./Glyph";

export function MatchAlert({ game }: { game: Game }) {
  const frame = game.frame.value;
  const event = frame && matchAlert(frame, game.announcement.value);
  if (!event) return null;
  const { body, text, urgent } = event;
  return (
    <div class={`match-alert${urgent ? " match-alert--urgent" : ""}`} role="status">
      <p>{text}</p>
      {body != null && (
        <button class="btn btn--quiet btn--small" onClick={() => game.focus(body)}>
          Show <Glyph name="arrow" size={12} />
        </button>
      )}
    </div>
  );
}
