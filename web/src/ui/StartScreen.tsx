import { useEffect, useRef, useState } from "preact/hooks";
import type { Game } from "../game/game";
import type { MatchMode, Personality } from "../sim/contract";
import { randomSeed } from "../sim/client";
import { countWord, fmtAgo, fmtClock, fmtSeed } from "../lib/format";
import { tierName } from "../lib/text";
import { Glyph } from "./Glyph";
import { freeRect, rectOf, sameRect } from "./layout";

const MODES: readonly MatchMode[] = ["opening", "skirmish", "full"];
const SEED_KEY = "starforge.seed.";

function storedSeed(mode: MatchMode): number | null {
  try {
    const n = Number(localStorage.getItem(SEED_KEY + mode));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function storeSeed(mode: MatchMode, seed: number): void {
  try {
    localStorage.setItem(SEED_KEY + mode, String(seed));
  } catch {
    /* a convenience only */
  }
}

export function StartScreen({ game, initialSeed }: { game: Game; initialSeed: number }) {
  const mode = game.mode.value;
  const modes = game.modes.value;
  // one seed per mode: a skirmish seed and an opening seed are different systems
  const [seeds, setSeeds] = useState<Record<MatchMode, number>>(() => ({
    opening: mode === "opening" ? initialSeed : storedSeed("opening") ?? initialSeed,
    skirmish: mode === "skirmish" ? initialSeed : storedSeed("skirmish") ?? randomSeed(),
    full: mode === "full" ? initialSeed : storedSeed("full") ?? randomSeed(),
  }));
  const seed = seeds[mode];
  const [draft, setDraft] = useState(fmtSeed(seed));
  const stage = useRef<HTMLDivElement>(null);
  const save = game.saves.value[mode];
  const f = game.frame.value;

  useEffect(() => {
    setDraft(fmtSeed(seed));
    game.preview(seed, mode);
  }, [seed, mode]);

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

  const setSeed = (s: number) => {
    setSeeds((cur) => ({ ...cur, [mode]: s }));
    storeSeed(mode, s);
  };
  const reroll = () => setSeed(randomSeed());
  const commitDraft = () => {
    const n = parseInt(draft.replace(/\D/g, ""), 10);
    if (Number.isFinite(n) && n > 0 && n !== seed) setSeed(n);
    else setDraft(fmtSeed(seed));
  };
  const start = () => {
    storeSeed(mode, seed);
    game.newGame(seed, mode);
  };

  const shown = f && f.match.mode === mode ? f : null;
  const worlds = countWord(shown?.bodies.length ?? (mode === "opening" ? 14 : 19));
  const rivalName = shown?.rival?.name ?? "the rival";
  const goal = tierName(shown?.match.winning_tier ?? 3);

  return (
    <div class="start">
      <div class="start__veil" aria-hidden="true" />
      <div class="start__body">
        <div class="start__mark" aria-hidden="true">
          <Glyph name="mark" size={30} />
        </div>
        <h1 class="start__title">Starforge</h1>

        <ModePicker game={game} mode={mode} ready={modes} />

        {mode === "opening" ? (
          <>
            <p class="start__premise">
              One star, {worlds} worlds, and a machine civilisation that can think only as fast as it can power itself.
            </p>
            <p class="start__sub">
              Your sovereign model runs on <span class="t-throughput">throughput</span>: the lesser of your{" "}
              <span class="t-energy">energy</span> and your <span class="t-capacity">datacenter capacity</span>. Survey,
              claim, balance the two, and train the model to its next tier.
            </p>
          </>
        ) : mode === "full" ? (
          <>
            <p class="start__premise">
              One star, {worlds} worlds, and two minds racing past strategy toward something neither can take back.
            </p>
            <p class="start__sub">
              Train through every tier, deploy <span class="t-throughput">agents</span>, research, and at Transcendent
              build an <span class="t-throughput">ascension complex</span>. The first mind to complete its ascension wins;
              so does whoever takes the other&rsquo;s homeworld. <span class="t-rival">{rivalName}</span> wants it too.
            </p>
          </>
        ) : (
          <>
            <p class="start__premise">
              One star, {worlds} worlds, and another mind across the system that wants the same ones.
            </p>
            <p class="start__sub">
              <span class="t-rival">{rivalName}</span> is training too. Reach <span class="t-throughput">{goal}</span> first,
              or take its homeworld. Each kind of world is good for one thing; three of them hold something no other world
              has.
            </p>
          </>
        )}

        {mode !== "opening" ? <RivalPicker game={game} mode={mode} /> : null}

        <div class="start__actions">
          <button class="btn btn--primary btn--large" onClick={start} autoFocus>
            {mode === "skirmish" ? "New skirmish" : mode === "full" ? "New full match" : "New game"}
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
              aria-label={`Seed for the ${mode}`}
            />
            <button class="icon-btn" onClick={reroll} aria-label="Roll a new seed" data-tip="New seed">
              <Glyph name="reroll" size={15} />
            </button>
          </div>
        </div>

        {save ? (
          <button class="continue" onClick={() => game.continueGame(mode)}>
            <span class="continue__label label">Continue</span>
            <span class="continue__what">
              <span class="continue__tier">{save.tierName}</span>
              <span class="num">
                {save.worlds} {save.worlds === 1 ? "world" : "worlds"} · {fmtClock(save.tick)}
              </span>
              {save.mode !== "opening" && save.rivalTierName ? (
                <span class="continue__rival num">
                  {save.rival ? `${RIVAL_COPY[save.rival].name.toLowerCase()} rival ·` : "rival"} {save.rivalTierName.toLowerCase()} · {save.rivalWorlds ?? 0}
                </span>
              ) : null}
            </span>
            <span class="continue__when muted">
              {save.winner ? (save.winner === "you" ? "won · " : "lost · ") : ""}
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

const MODE_COPY: Record<MatchMode, { name: string; line: string }> = {
  opening: { name: "Opening", line: "Alone with the star. Learn the instrument." },
  skirmish: { name: "Skirmish", line: "One rival. First to Strategic, or to its home." },
  full: { name: "Full match", line: "The whole climb: agents, research, and the ascension." },
};

/** The rival's personalities, one honest line each: what it will do. */
const RIVAL_COPY: Record<Personality, { name: string; line: string }> = {
  easy: { name: "Easy", line: "Raids and builds a lattice. Never invades." },
  standard: { name: "Standard", line: "Defends, relieves its sieges, takes weak colonies." },
  aggressor: { name: "Aggressor", line: "Builds for war and comes for your capital." },
};
const PERSONALITIES: readonly Personality[] = ["easy", "standard", "aggressor"];

/** The rival for this mode: a radio group like the modes, remembered per mode. */
function RivalPicker({ game, mode }: { game: Game; mode: MatchMode }) {
  const on: Personality = mode === "opening" ? "easy" : game.rivals.value[mode];
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = PERSONALITIES.indexOf(on);
    const next = PERSONALITIES[(at + step + PERSONALITIES.length) % PERSONALITIES.length]!;
    game.chooseRival(next, mode);
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-rival="${next}"]`)?.focus();
  };
  return (
    <div class="rivals" role="radiogroup" aria-label="Rival" onKeyDown={onKey}>
      <span class="rivals__label label">Rival</span>
      {PERSONALITIES.map((p) => (
        <button
          key={p}
          data-rival={p}
          role="radio"
          aria-checked={p === on}
          tabIndex={p === on ? 0 : -1}
          class={`rival-pick${p === on ? " is-on" : ""}`}
          onClick={() => game.chooseRival(p, mode)}
        >
          <span class="rival-pick__name">{RIVAL_COPY[p].name}</span>
          <span class="rival-pick__line">{RIVAL_COPY[p].line}</span>
        </button>
      ))}
    </div>
  );
}

/** A radio group: arrows move between the modes this build can play; the choice previews at once. */
function ModePicker({ game, mode, ready }: { game: Game; mode: MatchMode; ready: readonly MatchMode[] }) {
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    const open = MODES.filter((m) => ready.includes(m));
    const at = open.indexOf(mode);
    const next = open[(at + step + open.length) % open.length];
    if (!next || next === mode) return;
    game.chooseMode(next);
    const el = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-mode="${next}"]`);
    el?.focus();
  };
  return (
    <div class="modes" role="radiogroup" aria-label="Match" onKeyDown={onKey}>
      {MODES.map((m) => {
        const on = m === mode;
        const off = !ready.includes(m);
        return (
          <button
            key={m}
            data-mode={m}
            role="radio"
            aria-checked={on}
            aria-disabled={off}
            tabIndex={on ? 0 : -1}
            class={`mode mode--${m}${on ? " is-on" : ""}${off ? " is-off" : ""}`}
            onClick={() => !off && game.chooseMode(m)}
            data-tip={off ? `This simulation build cannot play ${m === "full" ? "a full match" : "a skirmish"} yet.` : undefined}
          >
            <span class="mode__name label">{MODE_COPY[m].name}</span>
            <span class="mode__line">{off ? "Not in this build yet." : MODE_COPY[m].line}</span>
          </button>
        );
      })}
    </div>
  );
}
