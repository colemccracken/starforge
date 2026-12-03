import type { Body, Frame, Material } from "../sim/contract";
import type { Game } from "../game/game";
import { MATERIAL_WORD, fmtInt } from "../lib/format";
import { bestSwitch, materialFix } from "../lib/mining";
import { Glyph } from "./Glyph";

/**
 * Beside an order refused for want of a material (stage 10): where to get it,
 * in the sim's terms. Best of all a mine of yours that could work it, with
 * the switch one click away; else the exchange; else the known world that
 * yields it. Nothing when the player already mines it.
 */
export function MaterialFix({ game, frame, m, body, class: cls }: { game?: Game; frame: Frame; m: Material; body?: Body; class?: string }) {
  const word = MATERIAL_WORD[m];
  // cut off, a world pays from its own stock: only its own mine can help
  if (body && body.owner === "you" && body.disconnected) {
    if ((body.output?.income[m] ?? 0) > 0) return null;
    const own = body.mining?.find((o) => o.material === m && !o.active && o.enabled);
    if (!own || !game) return null;
    return (
      <p class={`fix${cls ? ` ${cls}` : ""}`}>
        <Glyph name={m} size={12} class={`t-${m}`} />
        <span class="fix__text">
          Cut off, it pays from its own stock. Its mine on {word} would bank <span class="num">+{fmtInt(own.income[m])}/s</span>.
        </span>
        <button type="button" class="btn btn--small btn--quiet fix__go" onClick={() => game.command({ type: "set_mining", body: body.id, material: m })}>
          Switch
        </button>
      </p>
    );
  }
  if (frame.income[m] > 0) return null;
  const sw = bestSwitch(frame, m);
  if (sw && game) {
    return (
      <p class={`fix${cls ? ` ${cls}` : ""}`}>
        <Glyph name={m} size={12} class={`t-${m}`} />
        <span class="fix__text">
          No mine of yours works {word}.{" "}
          <button type="button" class="linkish" onClick={() => game.focus(sw.body.id, { infra: "mining_site" })}>
            {sw.body.name}
          </button>
          's would bring in <span class="num">+{fmtInt(sw.gain)}/s</span>.
        </span>
        <button
          type="button"
          class="btn btn--small btn--quiet fix__go"
          onClick={() => game.command({ type: "set_mining", body: sw.body.id, material: m })}
          data-tip={`Switch ${sw.body.name}'s mine from ${MATERIAL_WORD[sw.from]} to ${word}`}
        >
          Switch
        </button>
      </p>
    );
  }
  const text = materialFix(frame, m);
  if (!text) return null;
  const trade = !sw && !!frame.exchange?.some((o) => o.get === m && o.enabled);
  return (
    <p class={`fix${cls ? ` ${cls}` : ""}`}>
      <Glyph name={m} size={12} class={`t-${m}`} />
      <span class="fix__text">{text}</span>
      {trade && game ? (
        <button type="button" class="btn btn--small btn--quiet fix__go" onClick={() => game.openExchange({ get: m })}>
          Exchange…
        </button>
      ) : null}
    </p>
  );
}
