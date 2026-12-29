import type { Game } from "../game/game";
import { CONDITION_NAME, INFRA_NAME } from "../lib/format";
import type { repairs } from "../lib/repairs";
import { Glyph } from "./Glyph";

export function Repairs({ game, items, onSelect }: {
  game: Game; items: ReturnType<typeof repairs>; onSelect: () => void;
}) {
  return (
    <section aria-label="Repairs needed">
      <h3 class="label"><Glyph name="repair" size={13} /> Repairs needed · {items.length}</h3>
      {items.map(({ body, infra }) => (
        <button
          key={body.id + "-" + infra.kind}
          class="repairs__row"
          onClick={() => {
            onSelect();
            game.focus(body.id, { infra: infra.kind });
          }}
          data-tip={infra.repair?.reason ?? "Show repair cost and orders"}
        >
          <span><strong>{body.name}</strong> · {INFRA_NAME[infra.kind]}</span>
          <span class={infra.condition === "offline" ? "t-alert" : "t-energy"}>
            {infra.condition && CONDITION_NAME[infra.condition]}
          </span>
          <Glyph name="arrow" size={11} />
        </button>
      ))}
    </section>
  );
}
