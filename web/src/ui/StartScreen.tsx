import { useEffect, useRef, useState } from "preact/hooks";
import { MAX_RIVALS, type Game } from "../game/game";
import type { MatchMode, Personality } from "../sim/contract";
import { randomSeed } from "../sim/client";
import { countWord, fmtAgo, fmtClock, fmtSeed } from "../lib/format";
import { tierName } from "../lib/text";
import { Glyph } from "./Glyph";
import { Mark } from "./Mark";
import { freeRect, rectOf, sameRect } from "./layout";
import { HostApi, HostUnreachable, hostOrigin } from "../sim/remote/api";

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

  // the system is previewed at the size the table will be (24 to 35 worlds at three and four players)
  const tableKey = mode === "opening" ? "" : game.rivals.value[mode].length;
  useEffect(() => {
    setDraft(fmtSeed(seed));
    game.preview(seed, mode);
  }, [seed, mode, tableKey]);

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
  // the table as chosen: one rival reads exactly as it always did
  const many = mode === "opening" ? 0 : game.rivals.value[mode].length;
  const table = many > 1;

  return (
    <div class="start">
      <div class="start__veil" aria-hidden="true" />
      <div class="start__body">
        <div class="start__mark" aria-hidden="true">
          <Glyph name="mark" size={30} />
        </div>
        <h1 class="start__title">Starforge</h1>

        <ModePicker game={game} mode={mode} ready={modes} rivals={Math.max(1, many)} />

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
        ) : mode === "full" && table ? (
          <>
            <p class="start__premise">
              One star, {worlds} worlds, and {countWord(many + 1)} minds racing past strategy toward something none can take back.
            </p>
            <p class="start__sub">
              Train through every tier, deploy <span class="t-throughput">agents</span>, research, and at Transcendent
              build an <span class="t-throughput">ascension complex</span>. The first mind to complete its ascension wins;
              so does the last sovereign left standing. Every one of them wants it too.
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
        ) : table ? (
          <>
            <p class="start__premise">
              One star, {worlds} worlds, and {countWord(many)} other minds across the system that want the same ones.
            </p>
            <p class="start__sub">
              Every one of them is training too. Reach <span class="t-throughput">{goal}</span> first, or be the last
              sovereign standing. Each kind of world is good for one thing; three of them hold something no other world
              has.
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
                  {(save.rivals ?? 1) > 1
                    ? `${countWord(save.rivals ?? 1)} rivals · leader`
                    : save.rival
                      ? `${RIVAL_COPY[save.rival].name.toLowerCase()} rival ·`
                      : "rival"}{" "}
                  {save.rivalTierName.toLowerCase()} · {save.rivalWorlds ?? 0}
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

        <JoinHosted />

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

/**
 * The quiet way into a match someone else is hosting: an address, checked
 * before the page goes there, so a wrong or dead one is said here, kindly,
 * rather than on a blank lobby.
 */
function JoinHosted() {
  const [open, setOpen] = useState(false);
  const [addr, setAddr] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return (
      <div class="join-hosted">
        <button class="join-hosted__open" onClick={() => setOpen(true)}>
          Join a hosted match
        </button>
      </div>
    );
  }
  const go = async (e: Event) => {
    e.preventDefault();
    const origin = hostOrigin(addr);
    if (!origin) {
      setError("That is not an address. The host's terminal shows one like 192.168.1.20:7777.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await new HostApi(origin, (i, init) => fetch(i, init), 3000).info();
      const url = new URL(location.href);
      url.searchParams.set("host", origin);
      url.searchParams.delete("state");
      url.searchParams.delete("local");
      location.assign(url);
    } catch (err) {
      setBusy(false);
      const why = err instanceof HostUnreachable && err.status === 0 ? `Nothing answers at ${origin.replace(/^http:\/\//, "")}.` : err instanceof Error ? err.message : String(err);
      setError(`${why} Check the address, and that the host's server is running.`);
    }
  };
  return (
    <form class="join-hosted join-hosted__form" onSubmit={go}>
      <label class="lobby__field">
        <span class="label">Address of the match</span>
        <input
          class="lobby__input"
          value={addr}
          placeholder="127.0.0.1:7777"
          spellcheck={false}
          autoComplete="url"
          onInput={(e) => setAddr((e.target as HTMLInputElement).value)}
          autoFocus
        />
      </label>
      <button class="btn btn--quiet" type="submit" disabled={busy || !addr.trim()}>
        {busy ? "Looking…" : "Join"}
      </button>
      <button class="btn btn--quiet btn--small" type="button" onClick={() => setOpen(false)}>
        Cancel
      </button>
      {error ? (
        <p class="reason" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

const MODE_COPY: Record<MatchMode, { name: string; line: string }> = {
  opening: { name: "Opening", line: "Alone with the star. Learn the instrument." },
  skirmish: { name: "Skirmish", line: "One rival. First to Strategic, or to its home." },
  full: { name: "Full match", line: "The whole climb: agents, research, and the ascension." },
};

/** The skirmish's line at a table: the race and the last one standing. */
function tableLine(rivals: number): string {
  const n = countWord(rivals);
  return `${n.charAt(0).toUpperCase()}${n.slice(1)} rivals. First to Strategic, or the last one standing.`;
}

/** The rival's personalities, one honest line each: what it will do. */
export const RIVAL_COPY: Record<Personality, { name: string; line: string }> = {
  easy: { name: "Easy", line: "Raids and builds a lattice. Never invades." },
  standard: { name: "Standard", line: "Defends, relieves its sieges, takes weak colonies." },
  aggressor: { name: "Aggressor", line: "Builds for war and comes for capitals." },
};
const PERSONALITIES: readonly Personality[] = ["easy", "standard", "aggressor"];

/**
 * The opponents for this mode, remembered per mode. One rival is what it
 * always was: three personality cards, plus a quiet way to add another. With
 * more, a row of seats appears above the cards (each in its own colour and
 * mark, named as the match will name it), and the cards set the chosen seat.
 */
function RivalPicker({ game, mode }: { game: Game; mode: MatchMode }) {
  const list: readonly Personality[] = mode === "opening" ? ["easy"] : game.rivals.value[mode];
  const [seat, setSeat] = useState(0);
  const at = Math.min(seat, list.length - 1);
  const on = list[at] ?? "easy";
  const table = list.length > 1;
  const choose = (p: Personality) => game.chooseRival(p, mode, at);
  const add = () => {
    if (list.length >= MAX_RIVALS) return;
    game.setRivals([...list, list[list.length - 1] ?? "easy"], mode);
    setSeat(list.length);
  };
  const remove = (i: number) => {
    if (list.length <= 1) return;
    game.setRivals(list.filter((_, j) => j !== i), mode);
    setSeat((s) => Math.max(0, s >= i ? s - 1 : s));
  };
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = PERSONALITIES.indexOf(on);
    const next = PERSONALITIES[(i + step + PERSONALITIES.length) % PERSONALITIES.length]!;
    choose(next);
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-rival="${next}"]`)?.focus();
  };
  // seats are named as the match names them: you are Sovereign 1, the opponents 2 to 4 in seat order
  const slot = (i: number) => (Math.min(3, i + 1) as 1 | 2 | 3);
  return (
    <div class={`rivals pl-${slot(at)}${table ? " rivals--table" : ""}`}>
      <div class="rivals__head">
        <span class="rivals__label label">{table ? `${countWord(list.length)} rivals` : "Rival"}</span>
        {table ? (
          <div class="seats" role="tablist" aria-label="Rivals">
            {list.map((p, i) => (
              <span key={i} class={`seat pl-${slot(i)}${i === at ? " is-on" : ""}`}>
                <button role="tab" aria-selected={i === at} class="seat__pick" onClick={() => setSeat(i)}>
                  <Mark slot={slot(i)} />
                  <span class="seat__name">Sovereign {i + 2}</span>
                  <span class="seat__who">{RIVAL_COPY[p].name}</span>
                </button>
                <button class="seat__drop" onClick={() => remove(i)} aria-label={`Remove Sovereign ${i + 2}`} data-tip="Remove">
                  <Glyph name="close" size={10} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        {list.length < MAX_RIVALS ? (
          <button class="rivals__add" onClick={add} data-tip={`Play against ${countWord(list.length + 1)} rivals, every one for itself`}>
            + {table ? "Rival" : "Add a rival"}
          </button>
        ) : null}
      </div>
      <div class="rivals__cards" role="radiogroup" aria-label={table ? `Sovereign ${at + 2}` : "Rival"} onKeyDown={onKey}>
        {PERSONALITIES.map((p) => (
          <button
            key={p}
            data-rival={p}
            role="radio"
            aria-checked={p === on}
            tabIndex={p === on ? 0 : -1}
            class={`rival-pick${p === on ? " is-on" : ""}`}
            onClick={() => choose(p)}
          >
            <span class="rival-pick__name">{RIVAL_COPY[p].name}</span>
            <span class="rival-pick__line">{RIVAL_COPY[p].line}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** A radio group: arrows move between the modes this build can play; the choice previews at once. */
function ModePicker({ game, mode, ready, rivals }: { game: Game; mode: MatchMode; ready: readonly MatchMode[]; rivals: number }) {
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
            <span class="mode__line">{off ? "Not in this build yet." : m === "skirmish" && rivals > 1 ? tableLine(rivals) : MODE_COPY[m].line}</span>
          </button>
        );
      })}
    </div>
  );
}
