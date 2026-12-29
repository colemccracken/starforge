/**
 * The start screen: one game. The title, one statement of what the game is,
 * the table you will sit at (you and up to three rivals, each with a
 * personality; none at all is the same game, alone with the star), the seed,
 * New game, Continue for the latest save, and the quiet way into a hosted
 * match. The system behind it is the one this seed and this table will make.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { MAX_RIVALS, type Game } from "../game/game";
import { earlierRules, fromEarlierVersion, recordMode, type SaveRecord } from "../game/save";
import type { MatchMode, Personality } from "../sim/contract";
import { randomSeed } from "../sim/client";
import { countWord, fmtAgo, fmtClock, fmtSeed } from "../lib/format";
import { lastTier, leftOut } from "../lib/rules";
import { treeLink } from "../lib/treeRoute";
import type { Slot } from "../lib/players";
import { Glyph } from "./Glyph";
import { Mark } from "./Mark";
import { SystemSummary } from "./SystemSummary";
import { Trailer } from "./Trailer";
import { setDevRules } from "./devRules";
import { freeRect, rectOf, sameRect } from "./layout";
import { HostApi, HostUnreachable, hostOrigin } from "../sim/remote/api";

export function StartScreen({ game, initialSeed }: { game: Game; initialSeed: number | string }) {
  // the game's own rules, unless a dev escape chose a fixture
  const mode = game.mode.value;
  // A malformed link stays editable and cannot silently start a different game.
  const [initial] = useState(() => typeof initialSeed === "number"
    ? String(initialSeed) : game.sim.resolveSeed?.(initialSeed)?.seed);
  const [seed, setSeed] = useState(() => initial ?? String(randomSeed()));
  const [draft, setDraft] = useState(initial === undefined ? String(initialSeed) : fmtSeed(initial));
  const [invalid, setInvalid] = useState(initial === undefined);
  const stage = useRef<HTMLDivElement>(null);
  const newGame = useRef<HTMLButtonElement>(null);
  const save = game.latestSave.value;
  const f = game.frame.value;
  const table = game.rivals.value;
  const rivals = mode === "opening" ? 0 : table.length;

  // the system behind the screen is the one this seed and this table make (more worlds at a larger table)
  useEffect(() => {
    if (game.phase.peek() === "start") game.preview(seed, mode);
  }, [seed, mode, rivals]);

  useEffect(() => {
    // Keep the title and trailer in view when the menu needs to scroll.
    newGame.current?.focus({ preventScroll: true });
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

  const choose = (next: string) => {
    setSeed(next);
    setDraft(fmtSeed(next));
    setInvalid(false);
  };
  const reroll = () => choose(String(randomSeed()));
  const commitDraft = () => {
    const system = game.sim.resolveSeed?.(draft);
    if (!system) {
      setInvalid(true);
      return;
    }
    choose(system.seed);
    return system.seed;
  };
  const start = () => {
    const next = commitDraft();
    if (next !== undefined) game.requestNewGame(next, mode);
  };

  const shown = f && f.match.mode === mode ? f : null;
  const worlds = shown ? countWord(shown.bodies.length) : null;

  return (
    <div class="start">
      <div class="start__veil" aria-hidden="true" />
      <div class="start__body start__body--menu">
        <div class="start__mark">
          <Glyph name="mark" size={30} />
          {game.rules.value && (
            <a class="tree-link" {...treeLink(game, mode === "opening" ? "upgrades" : "research")}>
              <Glyph name="research" size={15} /> Tech tree <Glyph name="arrow" size={12} />
            </a>
          )}
        </div>
        <h1 class="start__title">Starforge</h1>

        <p class="start__premise">
          {mode === "opening" ? (
            <>One star{worlds ? `, ${worlds} worlds,` : ""} and a mind that can think only as fast as it can power itself.</>
          ) : rivals === 0 ? (
            <>One star{worlds ? `, ${worlds} worlds,` : ""} and one mind, racing only the clock.</>
          ) : (
            <>
              One star{worlds ? `, ${worlds} worlds,` : ""} and {countWord(rivals + 1)} minds racing to ascend.
            </>
          )}
        </p>
        <p class="start__sub">
          Your model runs on <span class="t-throughput">throughput</span>: the lesser of your <span class="t-energy">energy</span> and
          your <span class="t-capacity">datacenter capacity</span>. Survey, claim, balance the two, and train it tier by tier.
          {mode === "opening" ? null : rivals === 0 ? (
            <> {mode === "full" ? "Completing its ascension wins" : `Reaching ${lastTier(game.rules.value)} wins`}; the clock keeps the score.</>
          ) : (
            <> {mode === "full" ? "Ascend first" : `Reach ${lastTier(game.rules.value)} first`} or be the last to hold your homeworld. Losing it ends your game.</>
          )}
        </p>

        <Trailer />

        {mode !== "full" ? <DevRulesNote game={game} mode={mode} /> : null}

        {mode !== "opening" ? <TableSetter game={game} list={table} alone={game.solo.value} /> : null}

        <div class="start__actions">
          <button class="btn btn--primary btn--large" onClick={start} ref={newGame}>
            New game
          </button>
          <div class="seed">
            <label class="label" for="seed-input">
              Name or seed
            </label>
            <input
              id="seed-input"
              class="seed__input num"
              value={draft}
              autoComplete="off"
              spellcheck={false}
              aria-invalid={invalid}
              aria-describedby={invalid ? "seed-error" : undefined}
              onFocus={(e) => e.currentTarget.select()}
              onInput={(e) => {
                setDraft(e.currentTarget.value);
                setInvalid(false);
              }}
              onBlur={commitDraft}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") choose(seed);
              }}
              data-tip="Enter a system name or number. Use the same table to replay the map."
            />
            <button class="icon-btn" onClick={reroll} aria-label="Roll a new seed" data-tip="New seed">
              <Glyph name="reroll" size={15} />
            </button>
          </div>
        </div>

        {invalid && (
          <p id="seed-error" class="reason" role="alert">Enter a system name or a whole number. Try Vaelora or 482913.</p>
        )}
        {shown && game.sim.system?.seed === seed && shown.match.players === rivals + 1 && (
          <SystemSummary system={game.sim.system} report={game.sim.parity} />
        )}

        {save ? <Continue game={game} save={save} /> : null}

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

function savedSystem(game: Game, save: SaveRecord) {
  return save.system ?? (Number.isSafeInteger(save.seed) ? game.sim.resolveSeed?.(String(save.seed)) : null);
}

export function ReplaceSaveDialog({ game }: { game: Game }) {
  const pending = game.pendingStart.value;
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    if (!pending) return;
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, [pending]);
  if (!pending) return null;
  const { save, seed, mode } = pending;
  const system = savedSystem(game, save);
  const cancel = () => {
    // Close while still mounted so the browser can focus the original button.
    dialog.current?.close();
    game.pendingStart.value = null;
  };
  return (
    <dialog ref={dialog} class="replace-save" aria-labelledby="replace-title" aria-describedby="replace-note" onCancel={cancel}>
      <h2 id="replace-title">Replace unfinished game?</h2>
      <p id="replace-note">
        Starting a new game will replace your save for <strong>{system?.name ?? `seed ${fmtSeed(save.seed)}`}</strong>{" "}
        at <span class="num">{fmtClock(save.tick)}</span>. You won’t be able to continue it.
      </p>
      <div class="replace-save__actions">
        <button class="btn btn--quiet" autoFocus onClick={cancel}>Keep save</button>
        <button class="btn btn--alert" onClick={() => game.requestNewGame(seed, mode, save)}>Replace save</button>
      </div>
    </dialog>
  );
}

/**
 * The latest save, whatever its rules. One kept under rules the game no
 * longer starts says so ("earlier rules"); it loads and plays as it was.
 */
function Continue({ game, save }: { game: Game; save: SaveRecord }) {
  const rivals = save.rivals ?? 1;
  const older = earlierRules(save);
  if (fromEarlierVersion(save)) return <EarlierSave game={game} save={save} />;
  const system = savedSystem(game, save);
  return (
    <button class="continue" onClick={() => game.continueGame(recordMode(save))}>
      <span class="continue__label label">Continue</span>
      <span class="continue__what">
        <span class="continue__tier">{save.tierName}</span>
        <span class="num">
          {save.worlds} {save.worlds === 1 ? "world" : "worlds"} · {fmtClock(save.tick)}
        </span>
        {recordMode(save) !== "opening" && rivals > 0 && save.rivalTierName ? (
          <span class="continue__rival num">
            {rivals > 1 ? `${countWord(rivals)} rivals · leader` : save.rival ? `${RIVAL_COPY[save.rival].name.toLowerCase()} rival ·` : "rival"}{" "}
            {save.rivalTierName.toLowerCase()} · {save.rivalWorlds ?? 0}
          </span>
        ) : null}
      </span>
      <span class="continue__when muted">
        {older ? (
          <span class="continue__rules" data-tip={recordMode(save) === "opening" ? "Saved under earlier rules: alone, to Analytical" : "Saved under earlier rules: no agents, research or strikes; first to Strategic"}>
            earlier rules
          </span>
        ) : null}
        {older ? " · " : ""}
        {save.winner ? (save.winner === "you" ? "won · " : "lost · ") : ""}
        {system && `${system.name} · `}seed {fmtSeed(system?.seed ?? save.seed)} · saved {fmtAgo(Date.now() - save.savedAt)}
      </span>
      <Glyph name="arrow" size={14} class="continue__go" />
    </button>
  );
}

/**
 * A save the engine will not load: made by an earlier version of the game.
 * Said plainly, never offered as Continue, and clearable; the next save
 * along (if any) takes its place.
 */
function EarlierSave({ game, save }: { game: Game; save: SaveRecord }) {
  return (
    <div class="continue continue--stale" role="group" aria-label="A save from an earlier version of the game">
      <span class="continue__label label">Saved</span>
      <span class="continue__what">
        <span class="continue__tier">{save.tierName}</span>
        <span class="num">
          {save.worlds} {save.worlds === 1 ? "world" : "worlds"} · {fmtClock(save.tick)}
        </span>
      </span>
      <span class="continue__when muted">From an earlier version of the game: it cannot be continued.</span>
      <button type="button" class="continue__clear btn btn--quiet" onClick={() => game.discardSave(recordMode(save))}>
        Clear
      </button>
    </div>
  );
}

/** Shown only under a dev escape: which fixture rules a new game would start with, and the way back. */
function DevRulesNote({ game, mode }: { game: Game; mode: MatchMode }) {
  // the ruleset's last tier and what it leaves out, as the engine states them
  const r = game.rules.value;
  const last = r?.tiers.at(-1)?.name ?? "its last tier";
  const out = leftOut(r);
  return (
    <p class="dev-rules">
      <span class="dev-rules__tag">dev</span>
      {mode === "opening" ? `Opening rules: alone, to ${last}.` : `Skirmish rules: ${out ? `${out}; ` : ""}first to ${last}.`}
      <button class="dev-rules__back" onClick={() => setDevRules(game, "full")}>
        Back to the game
      </button>
    </p>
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

/** The rival's personalities, one honest line each: what it will do. */
export const RIVAL_COPY: Record<Personality, { name: string; line: string }> = {
  easy: { name: "Easy", line: "Raids and builds a lattice. Never invades." },
  standard: { name: "Standard", line: "Defends, relieves its sieges, takes weak colonies." },
  aggressor: { name: "Aggressor", line: "Builds for war and takes worlds by force." },
};
const PERSONALITIES: readonly Personality[] = ["easy", "standard", "aggressor"];

/** Seats are named as the game names them: you are Sovereign 1, the rivals 2 to 4 in seat order, in their colours. */
function slotOf(i: number): Slot {
  return Math.min(3, i + 1) as Slot;
}

/**
 * The table: one hairline row per seat, as in the lobby, in the colour and
 * mark each will wear. You first; then each rival with its personality (a
 * choice of three, the chosen one's line beneath) and a way to drop it; then
 * a quiet way to add one, up to three. Every rival can go (`alone`, where the
 * build plays solo games): the table is then you, with the system to
 * yourself, and the same game.
 */
function TableSetter({ game, list, alone }: { game: Game; list: readonly Personality[]; alone: boolean }) {
  const least = alone ? 0 : 1;
  const add = () => {
    if (list.length >= MAX_RIVALS) return;
    game.setRivals([...list, list[list.length - 1] ?? "standard"]);
  };
  const remove = (i: number) => {
    if (list.length <= least) return;
    game.setRivals(list.filter((_, j) => j !== i));
  };
  const next = list.length + 1;
  return (
    <section class="tableset" aria-labelledby="tableset-label">
      <div class="tableset__head">
        <span class="label" id="tableset-label">
          The table
        </span>
        {list.length < MAX_RIVALS ? (
          <button class="tableset__add" onClick={add} data-tip={next === 1 ? "Play against one rival" : `Play against ${countWord(next)} rivals, every one for itself`}>
            + Add a rival
          </button>
        ) : null}
      </div>
      <ol class="tableset__seats">
        <li class="tseat tseat--you pl-0">
          <Mark slot={0} size={11} />
          <span class="tseat__name">You</span>
          <span class="tseat__tag">Sovereign 1</span>
        </li>
        {list.map((p, i) => (
          <RivalSeat key={i} game={game} p={p} i={i} onRemove={list.length > least ? () => remove(i) : null} />
        ))}
        {list.length === 0 ? <li class="tseat tseat--alone">No rivals: every world here is yours to take.</li> : null}
      </ol>
    </section>
  );
}

function RivalSeat({ game, p, i, onRemove }: { game: Game; p: Personality; i: number; onRemove: (() => void) | null }) {
  const name = `Sovereign ${i + 2}`;
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = PERSONALITIES.indexOf(p);
    const q = PERSONALITIES[(at + step + PERSONALITIES.length) % PERSONALITIES.length]!;
    game.chooseRival(q, i);
    (e.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-rival="${q}"]`)?.focus();
  };
  return (
    <li class={`tseat pl-${slotOf(i)}`}>
      <Mark slot={slotOf(i)} size={11} />
      <span class="tseat__name">{name}</span>
      <span class="tseat__pick" role="radiogroup" aria-label={`${name}: personality`} onKeyDown={onKey}>
        {PERSONALITIES.map((q) => (
          <button
            key={q}
            data-rival={q}
            role="radio"
            aria-checked={q === p}
            tabIndex={q === p ? 0 : -1}
            class={`tseat__opt${q === p ? " is-on" : ""}`}
            onClick={() => game.chooseRival(q, i)}
          >
            {RIVAL_COPY[q].name}
          </button>
        ))}
      </span>
      {onRemove ? (
        <button class="tseat__drop" onClick={onRemove} aria-label={`Remove ${name}`} data-tip="Remove">
          <Glyph name="close" size={10} />
        </button>
      ) : (
        <span class="tseat__drop" aria-hidden="true" />
      )}
      <span class="tseat__line">{RIVAL_COPY[p].line}</span>
    </li>
  );
}
