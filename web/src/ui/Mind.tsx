/**
 * The mind: agents and research, in a drawer docked beside the model panel
 * so the coupling gauge stays in view while choosing. Every line of effect
 * is the sim's own sentence; every number is the frame's. Hovering or
 * focusing Deploy, Retire or Start redraws the gauge as it would be after.
 * Abandoning a project destroys its progress, so it is held, not clicked.
 * Research runs in parallel (stage 11): one project per track, each with its
 * own reservation, progress, pause and abandon; specializations are mutually exclusive.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import type { Game, MindTab } from "../game/game";
import type { Agent, Frame, Research, ResearchProject, ResearchTrack, TrackKind } from "../sim/contract";
import { mindAwake, shedOf } from "../lib/allocation";
import { fmtDuration, fmtEta, fmtInt } from "../lib/format";
import { findMindAction } from "../lib/previewMath";
import { tierName } from "../lib/text";
import { Glyph } from "./Glyph";
import { ActionReason, HoldConfirm, PreviewButton } from "./PreviewButton";
import { Sigil } from "./Sigil";
import { Bar, Cost, Label, Pips, Term } from "./bits";

export function MindDrawer({ game }: { game: Game }) {
  const tab = game.mind.value;
  const f = game.frame.value;
  const ref = useRef<HTMLDivElement>(null);
  const has = !!f && mindAwake(f);
  useEffect(() => {
    if (tab && has) ref.current?.querySelector<HTMLElement>(`[data-tab="${tab}"]`)?.focus({ preventScroll: true });
  }, [tab, has]);
  if (!tab || !f || !has) return null;
  const deployed = f.agents.filter((a) => a.active);
  const suspended = deployed.filter((a) => a.suspended).length;
  const projects = f.research?.projects ?? [];
  const paused = projects.filter((p) => p.paused).length;
  const select = (t: MindTab) => game.openMind(t);
  const onTabKey = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next: MindTab = tab === "agents" ? "research" : "agents";
    select(next);
    ref.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
  };
  return (
    <div class="mind" ref={ref} role="dialog" aria-label="The mind: agents and research">
      <header class="mind__head">
        <div class="mind__tabs" role="tablist" aria-label="The mind" onKeyDown={onTabKey}>
          <button
            type="button"
            role="tab"
            data-tab="agents"
            aria-selected={tab === "agents"}
            tabIndex={tab === "agents" ? 0 : -1}
            class={`mind__tab${tab === "agents" ? " is-on" : ""}${suspended ? " is-shed" : ""}`}
            onClick={() => select("agents")}
          >
            <Glyph name="agent" size={13} />
            Agents
            <span class="num mind__count">
              {deployed.length - suspended}
              {suspended ? <span class="t-alert">+{suspended}</span> : null}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            data-tab="research"
            aria-selected={tab === "research"}
            tabIndex={tab === "research" ? 0 : -1}
            class={`mind__tab${tab === "research" ? " is-on" : ""}${paused ? " is-shed" : ""}`}
            onClick={() => select("research")}
          >
            <Glyph name="research" size={13} />
            Research
            {projects.length ? (
              <span class="num mind__count" aria-label={`${projects.length - paused} running${paused ? `, ${paused} paused` : ""}`}>
                {projects.length - paused}
                {paused ? <span class="t-alert">+{paused}</span> : null}
              </span>
            ) : null}
          </button>
        </div>
        <span class="mind__free" data-tip="Unreserved throughput: what a new agent or project can take.">
          <Term k="free">Free</Term> <span class="num">{fmtInt(f.compute.free)}</span>
        </span>
        <button class="icon-btn mind__close" onClick={() => game.openMind(null)} aria-label="Close the mind (Esc)" data-tip="Close (Esc)">
          <Glyph name="close" size={13} />
        </button>
      </header>
      <div class="mind__body" role="tabpanel" aria-label={tab === "agents" ? "Agents" : "Research"} key={tab}>
        {tab === "agents" ? <Agents game={game} f={f} /> : <ResearchTab game={game} f={f} research={f.research} />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ agents

function Agents({ game, f }: { game: Game; f: Frame }) {
  if (f.model.tier < 2) return <p class="mind__intro">Agents unlock at {tierName(2)}.</p>;
  const acts = game.log.value.filter((e) => e.kind === "agent_acted");
  const last = acts.at(-1) ?? null;
  return (
    <>
      <p class="mind__intro">
        Each <Term k="agents">agent</Term> reserves its throughput while it runs. When throughput falls short the newest is
        suspended first.
      </p>
      {last ? (
        <p class="mind__voice" key={last.index}>
          <span class="label">Latest act</span> {last.text}
          <span class="num mind__ago"> · {fmtEta(f.tick - last.tick)} ago</span>
        </p>
      ) : null}
      <ul class="agents">
        {f.agents.map((a) => (
          <AgentRow key={a.kind} game={game} f={f} a={a} />
        ))}
      </ul>
    </>
  );
}

function AgentRow({ game, f, a }: { game: Game; f: Frame; a: Agent }) {
  const state = a.active ? (a.suspended ? "suspended" : "running") : a.deploy.enabled ? "ready" : "idle";
  const locked = !a.active && a.effect === "Unlocks at Analytical.";
  const action = findMindAction(f, a.active ? "retire" : "deploy", a.kind);
  const nextTier = f.model.tier + 1;
  return (
    <li class={`agent agent--${state}${locked ? " agent--locked" : ""}`}>
      <span class="agent__mark" aria-hidden="true">
        <svg width="22" height="22" viewBox="-11 -11 22 22">
          <circle class="agent__ring" r="9" />
          <circle class="agent__core" r="3.2" />
        </svg>
      </span>
      <div class="agent__main">
        <div class="agent__top">
          <span class="agent__name">{a.name}</span>
          {a.active ? <span class={`agent__state${a.suspended ? " t-alert" : ""}`}>{a.suspended ? "suspended" : "running"}</span> : null}
          <span class="agent__tp num" data-tip="Throughput it reserves while it runs">
            {fmtInt(a.throughput)}
          </span>
        </div>
        <p class="agent__effect">{a.effect}</p>
        {a.next_effect ? (
          <p class="agent__next">
            <Sigil tier={nextTier} size={12} />
            <span>
              At {tierName(nextTier)}: {a.next_effect}
            </span>
          </p>
        ) : null}
        {a.suspended ? <p class="reason reason--alert">Suspended until more compute is available.</p> : null}
        {action && !a.active ? <ActionReason game={game} frame={f} action={action} /> : null}
      </div>
      <div class="agent__act">
        {action ? (
          <PreviewButton
            frame={f}
            action={action}
            class={a.active ? "btn btn--quiet btn--small" : "btn btn--small btn--mind"}
            onGo={() => game.command(a.active ? { type: "retire_agent", agent: a.kind } : { type: "deploy_agent", agent: a.kind })}
          >
            {a.active ? "Retire" : "Deploy"}
          </PreviewButton>
        ) : null}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------- research

function ResearchTab({ game, f, research }: { game: Game; f: Frame; research: Research | null }) {
  const projects = research?.projects ?? [];
  const tracks = research?.tracks ?? [];
  const [open, setOpen] = useState<TrackKind | null>(f.model.tier === 1 ? "economy" : null);
  const [picked, setPicked] = useState<Partial<Record<TrackKind, string>>>({});
  const reveal = game.revealTrack.value;
  useEffect(() => {
    if (!reveal) return;
    setOpen(reveal);
    const technology = game.revealTechnology.peek();
    if (technology) setPicked((old) => ({ ...old, [reveal]: technology }));
    const raf = requestAnimationFrame(() => {
      game.revealTrack.value = null;
      game.revealTechnology.value = null;
      const button = document.querySelector<HTMLButtonElement>(`[aria-controls="track-${reveal}"]`);
      button?.focus({ preventScroll: true });
      button?.closest("li")?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(raf);
  }, [reveal, game]);
  if (!research) return <p class="mind__intro">There is no research in this match.</p>;
  const byTrack = new Map(projects.map((p) => [p.track, p]));
  const chosen = tracks.find((t) => t.level === 4);
  const pending = tracks.find((t) => byTrack.get(t.kind)?.target_level === 4);
  const row = (t: ResearchTrack) => (
    <TrackRow key={t.kind} game={game} f={f} t={t} open={open === t.kind} project={byTrack.get(t.kind) ?? null}
      picked={picked[t.kind]} onPick={(id) => setPicked((old) => ({ ...old, [t.kind]: id }))}
      onToggle={() => setOpen(open === t.kind ? null : t.kind)} />
  );
  return (
    <>
      {game.rules.value && (
        <button class="tree-link" aria-haspopup="dialog" onClick={() => game.techTree.value = "research"}>
          <Glyph name="research" size={14} /> Research &amp; upgrade tree <Glyph name="arrow" size={12} />
        </button>
      )}
      {projects.length > 0 && <Projects game={game} f={f} research={research} />}
      <p class="mind__intro">
        {chosen ? <>Specialized in <strong>{chosen.name}</strong>. Other tracks remain open through level 3.</>
          : pending ? <>Complete <strong>{pending.name}</strong> to specialize. Cancel to switch.</>
          : f.model.tier === 1 ? "Economy is available now. The other tracks open at Analytical."
          : !tracks.some(t => t.choice_levels?.length) ? "This match uses the original research paths."
          : <>Choose one project per level. You can mix choices across ages.{tracks.some((t) => t.max_level === 4) && " Only one track can reach level 4."}</>}
      </p>
      <section class="tracks" aria-label="Research tracks"><ul>{tracks.map(row)}</ul></section>
      <p class="mind__intro">Run projects in parallel, one per track. Training and agents take priority. Paused projects keep their progress.</p>
    </>
  );
}

/** A project's progress, eased between ticks while it runs. */
function progressOf(p: ResearchProject, f: Frame, t: number): { value: number; left: number } {
  const frac = p.paused ? 0 : Math.max(0, Math.min(1, t - f.tick));
  return {
    value: Math.min(1, (p.progress_ticks + frac) / Math.max(1, p.required_ticks)),
    left: Math.max(0, p.required_ticks - p.progress_ticks - frac),
  };
}

/**
 * Every project under way, oldest first (the order the sim serves them), each
 * with its own progress, reservation or reason, and its own hold-to-abandon.
 */
function Projects({ game, f, research }: { game: Game; f: Frame; research: Research }) {
  const projects = research.projects;
  const paused = projects.filter((p) => p.paused).length;
  const running = projects.length - paused;
  const t = game.clock.value;
  const shed = shedOf(f);
  const ahead = shed.trainingStalled && shed.training > 0 ? "training" : shed.agents.length ? "suspended agents" : null;
  const name = (k: TrackKind) => research.tracks.find((x) => x.kind === k)?.name ?? k;
  return (
    <section class="studies" aria-label="Research under way" aria-live="polite">
      <div class="studies__head">
        <Label>Under way</Label>
        <span class="studies__count">
          <span class="num">{running}</span> running
          {paused ? (
            <>
              , <span class="num t-alert">{paused}</span> <span class="t-alert">paused</span>
            </>
          ) : null}
        </span>
        <span class="studies__tp" data-tip="Throughput the running projects reserve">
          <Glyph name="throughput" size={11} /> <span class="num">{fmtInt(f.compute.research)}</span>
        </span>
      </div>
      <ul class="studies__list">
        {projects.map((p, i) => {
          const { value, left } = progressOf(p, f, t);
          // the sim serves projects oldest first, and a younger one that fits runs past a paused one
          const older = projects.slice(0, i).some((q) => !q.paused);
          const younger = projects.slice(i + 1).some((q) => !q.paused);
          let why = "";
          if (p.paused) {
            if (f.compute.free < p.throughput) {
              why = `Needs ${fmtInt(p.throughput)}; ${fmtInt(f.compute.free)} is free.`;
              if (younger) why += " Later projects that fit run meanwhile.";
              else if (older) why += " Older projects are served first.";
            } else if (ahead) why = `It waits behind ${ahead}, which come back first.`;
            else why = "Paused until its site and compute are available.";
          }
          const id = `abandon-research-${p.track}`;
          return (
            <li key={p.track} class={`study${p.paused ? " is-paused" : ""}`}>
              <div class="study__top">
                <span class="study__name">
                  {p.name ?? name(p.track)} <span class="study__level">{name(p.track)} · L{p.target_level}</span>
                </span>
                <span class="study__pct num">{p.paused ? "paused" : `${Math.floor(value * 100)}%`}</span>
                <HoldConfirm
                  id={id}
                  class="btn btn--quiet btn--small btn--danger study__abandon"
                  note={`Abandon ${p.name ?? name(p.track)}. You can choose again. Progress and materials are lost.`}
                  onGo={() => game.command(projects.length > 1 ? { type: "cancel_research", track: p.track } : { type: "cancel_research" })}
                >
                  Abandon
                </HoldConfirm>
              </div>
              <Bar value={value} tone={p.paused ? "alert" : "throughput"} />
              {p.paused ? (
                <p class="study__meta reason reason--alert">{why}</p>
              ) : (
                <p class="study__meta">
                  <span class="num">{fmtEta(left)}</span> productive time left · reserving{" "}
                  <span class="num t-throughput">{fmtInt(p.throughput)}</span>
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <p class="run__abandon-note studies__note">Abandon to switch projects. Spent materials and progress are lost.</p>
    </section>
  );
}

function TrackRow({ game, f, t, open, project, onToggle, picked, onPick }: {
  game: Game; f: Frame; t: ResearchTrack; open: boolean; project: ResearchProject | null;
  onToggle: () => void; picked?: string; onPick: (id: string) => void;
}) {
  const action = findMindAction(f, "research", t.kind);
  const next = t.next;
  const choices = next?.alternative ? [next, next.alternative] : [];
  const selected = choices.length ? choices.find(c => c.id === (project?.technology ?? picked)) : next;
  const done = !next;
  const active = !!project;
  // the same eased figure as the list above, so the two never disagree by a point
  const pct = project ? Math.floor(progressOf(project, f, game.clock.value).value * 100) : 0;
  const status = project ? (project.paused ? "paused" : `${pct}%`)
    : !t.next ? "complete"
    : t.next.level > f.model.tier ? `Lv ${t.next.level}`
    : t.next.enabled ? `+${fmtInt(t.next.throughput)}` : "";
  const id = `track-${t.kind}`;
  return (
    <li class={`track${t.level > 0 ? " has-level" : ""}${open ? " is-open" : ""}${active ? " is-active" : ""}${project?.paused ? " is-paused" : ""}${done ? " is-done" : ""}`}>
      <button type="button" class="track__row" aria-expanded={open} aria-controls={id} onClick={onToggle}>
        <span class="track__name" data-tip={t.effect ?? (next?.alternative ? `${next.name} or ${next.alternative.name}` : next?.effect)}>{t.name}</span>
        <Pips value={t.level} max={t.max_level} class="track__pips" />
        <span class={`track__status num${t.next?.enabled && !active ? " is-ready" : ""}`}>{status}</span>
        <Glyph name="arrow" size={11} class="track__chev" />
      </button>
      {open ? (
        <div class="track__detail" id={id}>
          {t.effect ? (
            <p class="track__now">
              <span class="label">Now</span> {t.effect}
            </p>
          ) : null}
          {next ? (
            <>
              <p class="track__meta">
                <span class="label">L{next.level}</span>
                <span><Glyph name="clock" size={11} /> <span class="num">{fmtDuration(next.ticks)}</span></span>
                <span data-tip="Throughput reserved while this project runs">
                  <Glyph name="throughput" size={11} /> <span class="num">{fmtInt(next.throughput)}</span>
                </span>
                <Cost cost={next.cost} have={f.stockpiles} />
              </p>
              {choices.length && !project ? (
                <fieldset class="research-pair">
                  <legend class="sr-only">Choose one {t.name} project at level {next.level}</legend>
                  {choices.map(c => (
                    <label key={c.id} class={selected?.id === c.id ? "is-picked" : ""}>
                      <input type="radio" name={id} checked={selected?.id === c.id} onChange={() => onPick(c.id)} />
                      <span><strong>{c.name}</strong>{c.effect}</span>
                    </label>
                  ))}
                </fieldset>
              ) : (
                <p class="track__next"><strong>{selected?.name ?? project?.name}</strong> {selected?.effect}</p>
              )}
              {project ? (
                <p class="track__meta">
                  <span class={project.paused ? "t-alert" : "t-throughput"}>
                    {project.paused ? "Paused" : "Under way"} · <span class="num">{pct}%</span>
                  </span>
                </p>
              ) : action ? (
                <div class="track__go">
                  {selected ? (
                    <PreviewButton frame={f} action={action} class="btn btn--small btn--mind"
                      onGo={() => game.command({ type: "start_research", track: t.kind, technology: selected.id })}>
                      {next.level === 4 ? "Specialize" : "Research"} · {selected.name}
                    </PreviewButton>
                  ) : <button type="button" disabled class="btn btn--small btn--mind">Choose a project</button>}
                  <ActionReason game={game} frame={f} action={action} />
                </div>
              ) : null}
            </>
          ) : (
            <p class="track__meta muted">Track complete.</p>
          )}
        </div>
      ) : null}
    </li>
  );
}
