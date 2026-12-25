import { useState } from "preact/hooks";
import type { Game } from "../game/game";
import { CONDITION_NAME, INFRA_NAME } from "../lib/format";
import { repairs } from "../lib/repairs";
import { Glyph } from "./Glyph";

export function Repairs({ game }: { game: Game }) {
  const f = game.frame.value;
  const [expanded, setExpanded] = useState(false);
  if (!f || f.match.outcome) return null;
  const items = repairs(f);
  if (!items.length) return null;
  const offline = items[0]!.infra.condition === "offline";
  return (
    <section class="panel repairs" aria-label="Repairs needed">
      <div class="repairs__head">
        <Glyph name="repair" size={14} class={offline ? "t-alert" : "t-energy"} />
        <span class="label" aria-live="polite">Repairs needed · {items.length}</span>
        {items.length > 2 && (
          <button class="linkish" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? "Show fewer" : "Show all"}
          </button>
        )}
      </div>
      <div class="repairs__list">
        {items.slice(0, expanded ? items.length : 2).map(({ body, infra }) => (
          <button
            key={body.id + "-" + infra.kind}
            class="repairs__row"
            onClick={() => game.focus(body.id, { infra: infra.kind })}
            data-tip={infra.repair?.reason ?? "Show repair cost and orders"}
          >
            <span><strong>{body.name}</strong> · {INFRA_NAME[infra.kind]}</span>
            <span class={infra.condition === "offline" ? "t-alert" : "t-energy"}>
              {infra.condition && CONDITION_NAME[infra.condition]}
            </span>
            <Glyph name="arrow" size={11} />
          </button>
        ))}
      </div>
    </section>
  );
}
