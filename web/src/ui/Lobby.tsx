/**
 * The hosted lobby: the table before the match, in the start screen's place
 * and manner (the same title, the same veil over the system, one column of
 * serif and small caps), not a form. Who sits where, in the colour and mark
 * each will wear; a name (remembered) and the code when the host set one;
 * the host's Start with what it does to open seats; everyone else's wait.
 * The honest states too: nothing answers, the table is full, the match is
 * over and only the host can begin another.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import type { Game } from "../game/game";
import type { RemoteSim } from "../sim/remote/remote";
import type { SeatRecord } from "../sim/remote/seat";
import { heldSeat, humansSeated, lobbySeats, lobbyView, type LobbySeat } from "../lib/lobby";
import { countWord, fmtSeed } from "../lib/format";
import { lastTier, leftOut } from "../lib/rules";
import type { GuideRules } from "../sim/contract";
import { Glyph } from "./Glyph";
import { Mark } from "./Mark";
import { SystemSummary } from "./SystemSummary";
import { RIVAL_COPY } from "./StartScreen";
import { freeRect, rectOf, sameRect } from "./layout";

/**
 * The rules, said only when they are not the game's own: a server started
 * with the short ruleset. The game's own rules need no words. What it leaves
 * out and its last tier are the engine's.
 */
function shortRules(r: GuideRules | null): string {
  const out = leftOut(r);
  return `Short rules: ${out ? `${out}. ` : ""}First to ${lastTier(r)} wins, or the last to hold their homeworld.`;
}

/** The address as people say it: no scheme for plain http. */
export function addressOf(origin: string): string {
  return origin.replace(/^http:\/\//, "");
}

export function Lobby({ game }: { game: Game }) {
  const h = game.hosted;
  const stage = useRef<HTMLDivElement>(null);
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
  if (!h) return null;
  const info = h.info.value;
  const seat = h.seat.value;
  const link = h.link.value;
  const view = lobbyView(info, seat, { reachable: link !== "lost", attaching: h.attaching.value });
  const where = addressOf(h.origin);
  // a seat this browser held before: the table is coloured from it, and the page offers it back
  const remembered = seat ? null : heldSeat(info, h.remembered.value);

  return (
    <div class="start lobby">
      <div class="start__veil" aria-hidden="true" />
      <div class="start__body lobby__body">
        <div class="start__mark" aria-hidden="true">
          <Glyph name="mark" size={30} />
        </div>
        <h1 class="start__title">Starforge</h1>
        <div class="lobby__kicker label">
          Hosted match{info ? <> · seed <span class="num">{fmtSeed(info.system?.seed ?? info.seed)}</span></> : null}
          <span class="lobby__where"> at {where}</span>
        </div>
        <p class="start__premise lobby__premise">{premise(view, info ? countWord(info.seats.length) : null, remembered?.name ?? null)}</p>
        {info?.mode === "skirmish" ? <p class="lobby__mode">{shortRules(game.rules.value)}</p> : null}
        {info?.system && <SystemSummary system={info.system} report={info.parity} />}

        {info ? <Seats seats={lobbySeats(info, seat?.seat ?? remembered?.seat ?? null)} seated={!!seat} lobby={info.state === "lobby"} /> : null}

        {h.notice.value && !seat ? <p class="lobby__notice">{h.notice.value}</p> : null}

        {view.kind === "join" ? (
          <JoinForm h={h} code={view.code} held={remembered} />
        ) : view.kind === "host" ? (
          <HostStart h={h} open={view.open} alone={info ? humansSeated(info) <= 1 : true} />
        ) : view.kind === "waiting" ? (
          <p class="lobby__wait">
            <span class="lobby__pulse" aria-hidden="true" />
            Waiting for {view.host ?? "the host"} to start the match.
          </p>
        ) : view.kind === "full" ? (
          remembered ? (
            <Rejoin h={h} rec={remembered} />
          ) : (
            <p class="lobby__wait">
              {view.running
                ? "Every seat is taken and the match is under way. If one of them is yours, open this address in the browser you joined from."
                : "Every human seat is taken. If one of them is yours, open this address in the browser you joined from."}
            </p>
          )
        ) : view.kind === "finished" ? (
          <div class="lobby__ends">
            {remembered ? <Rejoin h={h} rec={remembered} /> : null}
            <p class="lobby__wait">To play again, the host stops the server and starts it again; this page finds the new table by itself.</p>
          </div>
        ) : view.kind === "unreachable" ? (
          <p class="lobby__wait lobby__wait--lost" role="status">
            <span class="lobby__pulse lobby__pulse--lost" aria-hidden="true" />
            Nothing answers at {where}. Trying again every few seconds; if the host has stopped the server, ask them to start it.
          </p>
        ) : (
          <p class="lobby__wait">
            <span class="lobby__pulse" aria-hidden="true" />
            {view.kind === "entering" ? "The match is starting…" : seat || h.attaching.value ? "Finding your seat…" : `Reaching ${where}…`}
          </p>
        )}

        <div class="lobby__foot">
          <button class="btn btn--quiet btn--small" onClick={() => game.leaveHosted()}>
            Leave{seat ? " (your seat is kept)" : ""}
          </button>
        </div>
      </div>
      <div class="start__stage" ref={stage} aria-hidden="true" />
    </div>
  );
}

function premise(view: ReturnType<typeof lobbyView>, seats: string | null, held: string | null): string {
  switch (view.kind) {
    case "join":
      return held ? `This browser sat here as ${held}.` : `A table of ${seats ?? "several"} is set. Take a seat.`;
    case "host":
      return "You hold the clock. Start when the table is ready.";
    case "waiting":
      return "Your seat is taken. The others are gathering.";
    case "full":
      if (held) return view.running ? `The match goes on. ${held}'s seat is kept for you.` : `${held}'s seat is kept for you.`;
      return view.running ? "This match is already under way." : "This table is full.";
    case "finished":
      return "This match is over.";
    case "unreachable":
      return "No table at this address yet.";
    case "entering":
      return "The match begins.";
    default:
      return "Finding the table.";
  }
}

/** The table: one row per seat, in the colour and mark it will wear. */
function Seats({ seats, seated, lobby }: { seats: LobbySeat[]; seated: boolean; lobby: boolean }) {
  return (
    <ol class="lobby__seats" aria-label="Seats">
      {seats.map((s) => {
        const tag = s.kind === "bot" && s.personality ? `${RIVAL_COPY[s.personality].name} bot` : null;
        const presence =
          s.presence === "here" ? "here" : s.presence === "away" ? "away" : s.presence === "open" ? (s.becomesBot && !s.you ? "not arrived" : "open") : null;
        return (
          <li key={s.seat} class={`lseat pl-${s.slot} lseat--${s.presence}${s.you ? " lseat--you" : ""}`}>
            <Mark slot={s.slot} size={11} />
            <span class="lseat__name">
              {s.name ?? (s.you && !seated ? "Your seat" : "Open seat")}
              {s.you && seated ? <span class="lseat__you"> · you</span> : null}
            </span>
            <span class="lseat__tags">
              {s.host ? <span class="lseat__host label" data-tip="Starts the match, sets the speed and the pause">host</span> : null}
              {tag ? <span class="lseat__bot">{tag}</span> : null}
              {presence ? (
                <span class={`lseat__presence lseat__presence--${s.presence}`} data-tip={s.presence === "away" ? "Their browser has not called for a few seconds" : undefined}>
                  {presence}
                </span>
              ) : null}
            </span>
            {s.becomesBot && lobby && !(s.you && !seated) ? <span class="lseat__note">a Standard bot if still open at the start</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

const CODE_WORDS: Record<string, string> = {
  bad_code: "That is not this match's code. The host's terminal shows it, under the address.",
  full: "Every seat at this table is taken.",
  finished: "This match has ended.",
};

function JoinForm({ h, code, held }: { h: RemoteSim; code: boolean; held: SeatRecord | null }) {
  const [name, setName] = useState(() => h.rememberedName);
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState(false);
  if (held && !fresh) return <Rejoin h={h} rec={held} onNew={() => setFresh(true)} />;
  const submit = async (e: Event) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) {
      setError("Choose a name the others will see.");
      return;
    }
    // two players under one name would read as one: the table should never show a name twice
    const taken = h.info.peek()?.seats.some((s) => s.kind === "human" && s.claimed && s.name?.toLowerCase() === n.toLowerCase());
    if (taken) {
      setError(`${n} is already at the table. Choose another name.`);
      return;
    }
    if (code && !joinCode.trim()) {
      setError("This table needs the code the host was shown.");
      return;
    }
    setBusy(true);
    setError(null);
    const res = await h.join(n, code ? joinCode : undefined);
    setBusy(false);
    if (!res.ok) setError(CODE_WORDS[res.code] ?? (res.code === "unreachable" ? `No answer from ${addressOf(h.origin)}. ${res.message}` : res.message));
  };
  return (
    <form class="lobby__join" onSubmit={submit}>
      <label class="lobby__field">
        <span class="label">Your name</span>
        <input
          class="lobby__input"
          value={name}
          maxLength={24}
          autoComplete="nickname"
          spellcheck={false}
          onInput={(e) => setName((e.target as HTMLInputElement).value)}
          autoFocus={!name}
        />
      </label>
      {code ? (
        <label class="lobby__field lobby__field--code">
          <span class="label">Join code</span>
          <input
            class="lobby__input num"
            value={joinCode}
            maxLength={16}
            autoComplete="off"
            spellcheck={false}
            onInput={(e) => setJoinCode((e.target as HTMLInputElement).value)}
            autoFocus={!!name}
          />
        </label>
      ) : null}
      <button class="btn btn--primary btn--large" type="submit" disabled={busy} autoFocus={!!name && !code}>
        {busy ? "Joining…" : "Take a seat"}
      </button>
      {error ? (
        <p class="reason lobby__error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

/** A seat this browser held here before: rejoin it, or join as someone new. */
function Rejoin({ h, rec, onNew }: { h: RemoteSim; rec: SeatRecord; onNew?: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    const res = await h.rejoin(rec);
    setBusy(false);
    if (!res.ok) setError(res.code === "unreachable" ? `No answer from ${addressOf(h.origin)}.` : "That seat is no longer this browser's: the match was restarted.");
  };
  return (
    <div class="lobby__join lobby__join--rejoin">
      <button class="btn btn--primary btn--large" onClick={go} disabled={busy} autoFocus>
        {busy ? "Rejoining…" : `Rejoin as ${rec.name}`}
      </button>
      {onNew ? (
        <button
          class="btn btn--quiet"
          onClick={() => {
            h.dismissRemembered();
            onNew();
          }}
        >
          Join as someone new
        </button>
      ) : null}
      {error ? (
        <p class="reason lobby__error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function HostStart({ h, open, alone }: { h: RemoteSim; open: number; alone: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = async () => {
    setBusy(true);
    setError(null);
    const res = await h.control("start");
    setBusy(false);
    if (!res.ok) setError(res.message);
  };
  return (
    <div class="lobby__start">
      <button class="btn btn--primary btn--large" onClick={start} disabled={busy} autoFocus>
        {busy ? "Starting…" : "Start the match"}
      </button>
      <p class="lobby__mode">
        {open > 0
          ? `${countWord(open).replace(/^./, (c) => c.toUpperCase())} open ${open === 1 ? "seat goes to a Standard bot" : "seats go to Standard bots"} when it starts.`
          : alone
            ? "Every other seat is a bot."
            : "Every seat is taken."}{" "}
        From then on you set the speed and the pause for everyone.
      </p>
      {error ? (
        <p class="reason lobby__error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
