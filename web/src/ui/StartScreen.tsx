import { useEffect, useRef, useState } from "preact/hooks";
import type { Game } from "../game/game";
import { randomSeed } from "../sim/client";
import { countWord, fmtAgo, fmtClock, fmtSeed } from "../lib/format";
import { Glyph } from "./Glyph";
import { freeRect, rectOf, sameRect } from "./layout";

export function StartScreen({ game, initialSeed }: { game: Game; initialSeed: number }) {
  const [seed, setSeed] = useState(initialSeed);
  const [draft, setDraft] = useState(fmtSeed(initialSeed));
  const stage = useRef<HTMLDivElement>(null);
  const save = game.save.value;
  const f = game.frame.value;

  useEffect(() => {
    game.preview(seed);
  }, [seed]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const update = () => {
      const r = rectOf(el);
      if (!sameRect(freeRect.peek(), r)) freeRect.value = r;
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const reroll = () => {
    const s = randomSeed();
    setSeed(s);
    setDraft(fmtSeed(s));
  };
  const commitDraft = () => {
    const n = parseInt(draft.replace(/\D/g, ""), 10);
    if (Number.isFinite(n) && n > 0 && n !== seed) setSeed(n);
    else setDraft(fmtSeed(seed));
  };

  const count = f?.bodies.length ?? 14;
  const worlds = countWord(count);

  return (
    <div class="start">
      <div class="start__veil" aria-hidden="true" />
      <div class="start__body">
        <div class="start__mark" aria-hidden="true">
          <Glyph name="mark" size={30} />
        </div>
        <h1 class="start__title">Starforge</h1>
        <p class="start__premise">
          One star, {worlds} worlds, and a machine civilisation that can think only as fast as it can power itself.
        </p>
        <p class="start__sub">
          Your sovereign model runs on <span class="t-throughput">throughput</span>: the lesser of your{" "}
          <span class="t-energy">energy</span> and your <span class="t-capacity">datacenter capacity</span>. Survey, claim,
          balance the two, and train the model to its next tier.
        </p>

        <div class="start__actions">
          <button class="btn btn--primary btn--large" onClick={() => game.newGame(seed)} autoFocus>
            New game
          </button>
          <div class="seed">
            <label class="label" for="seed-input">
              Seed
            </label>
            <input
              id="seed-input"
              class="seed__input num"
              value={draft}
              inputMode="numeric"
              spellcheck={false}
              onInput={(e) => setDraft((e.target as HTMLInputElement).value)}
              onBlur={commitDraft}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              aria-label="Seed"
            />
            <button class="icon-btn" onClick={reroll} aria-label="Roll a new seed" data-tip="New seed">
              <Glyph name="reroll" size={15} />
            </button>
          </div>
        </div>

        {save ? (
          <button class="continue" onClick={() => game.continueGame()}>
            <span class="continue__label label">Continue</span>
            <span class="continue__what">
              <span class="continue__tier">{save.tierName}</span>
              <span class="num">
                {save.worlds} {save.worlds === 1 ? "world" : "worlds"} · {fmtClock(save.tick)}
              </span>
            </span>
            <span class="continue__when muted">
              seed {fmtSeed(save.seed)} · saved {fmtAgo(Date.now() - save.savedAt)}
            </span>
            <Glyph name="arrow" size={14} class="continue__go" />
          </button>
        ) : null}

        <ul class="start__keys" aria-label="Controls">
          <li>
            <kbd>Space</kbd> pause
          </li>
          <li>
            <kbd>1</kbd> <kbd>2</kbd> <kbd>4</kbd> speed
          </li>
          <li>
            <kbd>Esc</kbd> deselect
          </li>
          <li>
            <kbd>C</kbd> recentre
          </li>
          <li>drag and scroll to move the map</li>
        </ul>
      </div>
      <div class="start__stage" ref={stage} aria-hidden="true" />
    </div>
  );
}
