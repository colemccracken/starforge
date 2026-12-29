/**
 * Your exchange (yours, not a place's): a small, quiet card under the top
 * bar's materials.
 * The engine quotes the player’s current exchange rate and buying limit.
 */
import { useEffect, useState } from "preact/hooks";
import type { Game } from "../game/game";
import type { Material } from "../sim/contract";
import { MATERIAL_LONG, MATERIAL_WORD as WORD, fmtCompact, fmtInt, fmtRate } from "../lib/format";
import { MATERIAL_ORDER, clampAmount, offerFor, priceOf } from "../lib/exchange";
import { bestSwitch } from "../lib/mining";
import { Glyph } from "./Glyph";


export function ExchangePanel({ game }: { game: Game }) {
  const at = game.exchange.value;
  const f = game.frame.value;
  const offer = f && at ? offerFor(f, at.give, at.get) : null;
  const [amount, setAmount] = useState(1);
  // a new pair opens at one unit (or nothing, when nothing can be bought)
  useEffect(() => setAmount((n) => clampAmount(n, offer)), [at?.give, at?.get, offer?.max]);
  // Use the known shortfall when opening from a blocked order.
  useEffect(() => {
    if (at?.amount) setAmount(clampAmount(at.amount, offer));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at]);
  if (!f || !at || !f.exchange) return null;
  const close = () => (game.exchange.value = null);
  const n = clampAmount(amount, offer);
  const cmd = { type: "exchange" as const, give: at.give, get: at.get, amount: Math.max(1, n) };
  const pv = offer && offer.enabled && n > 0 ? game.previewCommand(cmd) : null;
  const paid = pv?.ok ? pv.preview.cost[at.give] : offer ? priceOf(offer, n) : 0;
  const reason = !offer ? "This trade is not offered." : !offer.enabled ? offer.reason : pv && pv.ok && !pv.preview.enabled ? pv.preview.reason : n === 0 ? offer.reason : null;
  // the better way to a material, when one of your mines could work it instead
  const sw = bestSwitch(f, at.get);
  const have = f.stockpiles;
  const pick = (side: "give" | "get", m: Material) => {
    const next = { ...at, [side]: m };
    // the two sides never match: picking the other side's material swaps them
    if (next.give === next.get) next[side === "give" ? "get" : "give"] = at[side];
    game.exchange.value = next;
  };
  const trade = () => {
    if (!offer?.enabled || n <= 0) return;
    if (game.command(cmd)) setAmount(1);
  };
  return (
    <section class="exchange panel" aria-label="Exchange">
      <header class="exchange__head">
        <Glyph name="exchange" size={13} />
        <span class="label exchange__title">Exchange</span>
        <button class="icon-btn exchange__close" onClick={close} aria-label="Close the exchange" data-tip="Close (Esc)">
          <Glyph name="close" size={11} />
        </button>
      </header>
      <div class="exchange__sides">
        <Side label="Give" on={at.give} pick={(m) => pick("give", m)} have={have} income={f.income} />
        <Glyph name="arrow" size={12} class="exchange__arrow" />
        <Side label="Get" on={at.get} pick={(m) => pick("get", m)} have={have} income={f.income} />
      </div>
      {offer ? (
        <p class="exchange__rate">
          <span class="num">{offer.rate}</span> {WORD[at.give]} for <span class="num">1</span> {WORD[at.get]}.{" "}
          {sw && <span class="muted">{sw.body.name} could mine <span class="num">+{fmtInt(sw.gain)}</span> {WORD[at.get]}/s.</span>}
        </p>
      ) : null}
      <div class="exchange__amount">
        <div class="stepper" role="group" aria-label={`${WORD[at.get]} to buy`}>
          <button class="icon-btn stepper__btn" onClick={() => setAmount(clampAmount(n - 1, offer))} disabled={n <= 1} aria-label="One fewer">
            <Glyph name="minus" size={11} />
          </button>
          <input
            class="stepper__n num"
            value={n}
            inputMode="numeric"
            aria-label={`${WORD[at.get]} to buy`}
            onInput={(e) => setAmount(clampAmount(parseInt((e.target as HTMLInputElement).value, 10), offer))}
          />
          <button class="icon-btn stepper__btn" onClick={() => setAmount(clampAmount(n + 1, offer))} disabled={!offer || n >= offer.max} aria-label="One more">
            <Glyph name="plus" size={11} />
          </button>
        </div>
        <button class="exchange__max" onClick={() => setAmount(clampAmount(offer?.max ?? 0, offer))} disabled={!offer || offer.max <= 0} data-tip="The most you can buy now">
          max <span class="num">{fmtInt(offer?.max ?? 0)}</span>
        </button>
      </div>
      <p class="exchange__pay">
        You pay <Glyph name={at.give} size={12} class={`t-${at.give}`} /> <span class="num">{fmtInt(paid)}</span>
        <span class="muted">
          {" "}
          of <span class="num">{fmtCompact(have[at.give])}</span>
        </span>
        , get <Glyph name={at.get} size={12} class={`t-${at.get}`} /> <span class="num">{fmtInt(n)}</span>
      </p>
      <p class="exchange__reason">{reason}</p>
      <button class="btn btn--empire btn--small exchange__go" aria-disabled={!offer?.enabled || n <= 0} onClick={trade}>
        <Glyph name="exchange" size={12} />
        Trade
      </button>
    </section>
  );
}

function Side({
  label,
  on,
  pick,
  have,
  income,
}: {
  label: string;
  on: Material;
  pick: (m: Material) => void;
  have: Record<Material, number>;
  income: Record<Material, number>;
}) {
  return (
    <div class="exchange__side" role="radiogroup" aria-label={label}>
      <span class="label exchange__side-label">{label}</span>
      {MATERIAL_ORDER.map((m) => (
        <button
          key={m}
          role="radio"
          aria-checked={m === on}
          aria-label={`${MATERIAL_LONG[m]}, ${fmtInt(have[m])}, ${fmtRate(income[m])} per second`}
          tabIndex={m === on ? 0 : -1}
          onKeyDown={e => {
            const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1
              : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
            if (!step) return;
            e.preventDefault();
            const count = MATERIAL_ORDER.length;
            const index = (MATERIAL_ORDER.indexOf(m) + step + count) % count;
            pick(MATERIAL_ORDER[index]!);
            e.currentTarget.parentElement?.querySelectorAll("button")[index]?.focus();
          }}
          class={`exchange__mat${m === on ? " is-on" : ""}`}
          onClick={() => pick(m)}
          data-tip={`${MATERIAL_LONG[m]}: ${fmtInt(have[m])}, ${fmtRate(income[m])} per second`}
        >
          <Glyph name={m} size={13} class={`t-${m}`} />
          <span class="exchange__mat-n num">{fmtCompact(have[m])}</span>
          {income[m] <= 0 ? <span class="exchange__none" aria-label="no income">0/s</span> : null}
        </button>
      ))}
    </div>
  );
}

