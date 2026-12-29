/**
 * The mind: agents and research, in a drawer docked beside the model panel
 * so the coupling gauge stays in view while choosing. Every line of effect
 * is the sim's own sentence; every number is the frame's. Hovering or
 * focusing Deploy, Retire or Start redraws the gauge as it would be after.
 * Abandoning a project destroys its progress, so it is held, not clicked.
 * Each research project has its own reservation, progress and cancellation.
 * Multiple projects can run in the same track.
 */
import { useEffect, useRef, useState } from "preact/hooks";
import type { Game, MindTab } from "../game/game";
import type { Agent, Frame, Research, ResearchProject, ResearchTrack, TrackKind } from "../sim/contract";
import { mindAwake, shedOf } from "../lib/allocation";
import { fmtClock, fmtDuration, fmtEta, fmtInt, fmtRulesText } from "../lib/format";
import { findMindAction } from "../lib/previewMath";
import { tierName } from "../lib/text";
import { treeLink } from "../lib/treeRoute";
import { researchBenefits } from "../lib/researchBenefits";
import { ResearchBenefits } from "./ResearchBenefits";
import { ResearchIcon } from "./ResearchIcon";
import { researchMarks, technologyTrack } from "../lib/technology";
import { Glyph } from "./Glyph";
import { ActionReason, HoldConfirm, PreviewButton } from "./PreviewButton";
import { QueueButton } from "./OrderQueue";
import { Sigil } from "./Sigil";
import { Bar, Cost, Term } from "./bits";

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
            <span class="num mind__count" aria-label={`${projects.length - paused} running${paused ? `, ${paused} paused` : ""}`}>
              {projects.length - paused}
              {paused ? <span class="t-alert">+{paused}</span> : null}
            </span>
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
      <ul class="agents">
        {f.agents.map((a) => (
          <AgentRow key={a.kind} game={game} f={f} a={a} />
        ))}
      </ul>
      {last && (
        <p class="mind__voice" key={last.index}>
          <span class="label">Latest act · <span class="num">{fmtClock(last.tick)}</span></span>
          {last.text}
        </p>
      )}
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
          <span class="agent__tp num" data-tip="Throughput it reserves while it runs">
            {fmtInt(a.throughput)}
          </span>
        </div>
        <p class="agent__effect">{fmtRulesText(a.effect, game.rules.value?.tick_seconds)}</p>
        {a.next_effect ? (
          <p class="agent__next">
            <Sigil tier={nextTier} size={12} />
            <span>
              At {tierName(nextTier)}: {fmtRulesText(a.next_effect, game.rules.value?.tick_seconds)}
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
        {a.active && <span class="agent__state">{a.suspended ? "suspended" : "running"}</span>}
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
      const target = (technology && (document.getElementById(`study-${technology}`)
        ?? document.getElementById(`research-${technology}`))) || button;
      target?.focus({ preventScroll: true });
      (target?.closest(".track-project") ?? target)?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(raf);
  }, [reveal, game]);
  if (!research) return <p class="mind__intro">There is no research in this match.</p>;
  const row = (t: ResearchTrack) => (
    <TrackRow key={t.kind} game={game} f={f} t={t} open={open === t.kind} projects={projects.filter(p => p.track === t.kind)}
      picked={picked[t.kind]} onPick={(id) => setPicked((old) => ({ ...old, [t.kind]: id }))}
      onToggle={() => setOpen(open === t.kind ? null : t.kind)} />
  );
  return (
    <>
      {game.rules.value && (
        <a class="tree-link" {...treeLink(game, "research")}>
          <Glyph name="research" size={14} /> Tech tree <Glyph name="arrow" size={12} />
        </a>
      )}
      <Projects game={game} f={f} research={research} />
      <p class="mind__intro">
        {f.model.tier === 1 ? "Economy opens at Foundation. The other tracks open at Analytical."
          : "Finish any project to unlock the next age of its track. All other projects stay available."}
      </p>
      <section class="tracks" aria-label="Research tracks"><ul>{tracks.map(row)}</ul></section>
      <p class="mind__intro">Free throughput lets you run multiple projects in any track. Training and agents take priority. Paused projects keep their progress.</p>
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
  const [expanded, setExpanded] = useState(projects.length > 0);
  const reveal = game.revealTechnology.value;
  useEffect(() => {
    if (reveal && projects.some(p => p.technology === reveal)) setExpanded(true);
  }, [reveal, projects]);
  const paused = projects.filter((p) => p.paused).length;
  const running = projects.length - paused;
  const t = game.clock.value;
  const shed = shedOf(f);
  const ahead = shed.trainingStalled && shed.training > 0 ? "training" : shed.agents.length ? "suspended agents" : null;
  const name = (k: TrackKind) => research.tracks.find((x) => x.kind === k)?.name ?? k;
  return (
    <section class="studies" aria-label="Research under way">
      <button type="button" class="studies__head" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <span class="label">Under way</span>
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
        <Glyph name="arrow" size={11} />
      </button>
      {expanded && (projects.length ? <>
        <ul class="studies__list">
          {projects.map((p, i) => {
            const { value, left } = progressOf(p, f, t);
            // the sim serves projects oldest first, and a younger one that fits runs past a paused one
            const older = projects.slice(0, i).some((q) => !q.paused);
            const younger = projects.slice(i + 1).some((q) => !q.paused);
            let why = "";
            if (p.paused) {
              if (f.compute.free < p.throughput) {
                why = `Needs ${fmtInt(p.throughput)}. Only ${fmtInt(f.compute.free)} is free.`;
                if (younger) why += " Later projects that fit run meanwhile.";
                else if (older) why += " Older projects are served first.";
              } else if (ahead) why = `It waits behind ${ahead}, which come back first.`;
              else why = "Paused until its site and compute are available.";
            }
            return (
              <li key={p.technology} id={`study-${p.technology}`} tabIndex={-1} class={`study${p.paused ? " is-paused" : ""}`}>
                <div class="study__top">
                  <span class="study__name">
                    {p.name ?? name(p.track)} <span class="study__level">{name(p.track)} · L{p.target_level}</span>
                  </span>
                  <span class="study__pct num">{p.paused ? "paused" : `${Math.floor(value * 100)}%`}</span>
                  <HoldConfirm
                    id={`abandon-research-${p.technology}`}
                    class="btn btn--quiet btn--small btn--danger study__abandon"
                    note={`Abandon ${p.name ?? name(p.track)}. Progress and materials are lost.`}
                    onGo={() => game.command({ type: "cancel_research", track: p.track, technology: p.technology })}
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
        <p class="run__abandon-note studies__note">Abandoning a project loses its progress and setup materials.</p>
      </> : <p class="muted small">No projects are running.</p>)}
    </section>
  );
}

function TrackRow({ game, f, t, open, projects, onToggle, picked, onPick }: {
  game: Game; f: Frame; t: ResearchTrack; open: boolean; projects: ResearchProject[];
  onToggle: () => void; picked?: string; onPick: (id: string) => void;
}) {
  const path = open ? technologyTrack(t.kind, game.rules.value?.unlocks ?? [], t, projects, f.queue) : null;
  const selected = path?.levels.flatMap(l => l.choices).find(c => c.id === picked) ?? path?.preferred;
  const age = path?.levels.find(l => l.level === selected?.level);
  const project = selected?.project;
  const action = selected?.option && !project ? findMindAction(f, "research", selected.id) : null;
  const ready = t.options.filter(o => o.enabled).length;
  const queued = f.queue.filter(o => o.type === "research" && o.track === t.kind).length;
  const paused = projects.filter(p => p.paused).length;
  const running = projects.length - paused;
  const done = !projects.length && !t.options.length;
  const progress = project && progressOf(project, f, game.clock.value);
  // Keep the inspected project selected when affordability or completion changes.
  useEffect(() => {
    if (selected && !picked) onPick(selected.id);
  }, [selected?.id, picked]);
  const status = done ? "Complete" : t.min_level > f.model.tier ? tierName(t.min_level)
      : t.options.some(o => o.queueable) ? "Can queue" : "Locked";
  const id = `track-${t.kind}`;
  return (
    <li class={`track${open ? " is-open" : ""}${projects.length ? " is-active" : ""}${done ? " is-done" : ""}`}>
      <button type="button" class="track__row" aria-expanded={open} aria-controls={id} onClick={onToggle}>
        <span class="track__name"><Glyph name={researchMarks[t.kind]} size={14} />{t.name}</span>
        <span class="track__count num" data-tip="Completed projects in this track">{t.completed.length} / {t.options.length + t.completed.length}</span>
        <span class={`track__status${ready ? " is-ready" : ""}`}>
          {running > 0 && <span>{running} running</span>}
          {paused > 0 && <span class="t-alert">{paused} paused</span>}
          {ready > 0 && <span>{ready} ready</span>}
          {queued > 0 && <span>{queued} queued</span>}
          {!projects.length && !ready && !queued && status}
        </span>
        <Glyph name="arrow" size={11} class="track__chev" />
      </button>
      {open && (
        <div class="track__detail" id={id}>
          {path && selected && age && <>
            <div class="track__ages" role="group" aria-label={`${t.name} ages`}>
              {path.levels.map(l => (
                <button key={l.level} aria-pressed={l.level === age.level}
                  aria-label={`${tierName(l.level)} · ${l.choices.length} ${l.choices.length === 1 ? "project" : "projects"}`}
                  data-tip={tierName(l.level)} onClick={() => onPick(l.preferred.id)}>
                  L{l.level}
                  <span class="num">{l.choices.filter(c => c.status === "Complete").length}/{l.choices.length}</span>
                </button>
              ))}
            </div>
            <h4 class="label">{tierName(age.level)} projects</h4>
            {age.choices.map(c => (
              <div key={c.id} class="track-project" data-state={c.status}>
                <button id={`research-${c.id}`} type="button" aria-pressed={selected.id === c.id} onClick={() => onPick(c.id)}>
                  <span class="track-project__name">
                    <ResearchIcon id={c.id} size={17} />{c.name}
                    <small>{c.status === "Complete" && <Glyph name="check" size={12} />}{c.status}</small>
                  </span>
                  {game.rules.value ?
                    <ResearchBenefits rows={researchBenefits(game.rules.value, f, c.id)} compact />
                    : fmtRulesText(c.effect)}
                </button>
                {selected.id === c.id && (
                  <div class="track-project__quote">
                    <p>{fmtRulesText(c.effect, game.rules.value?.tick_seconds)}</p>
                    {progress || c.status === "Complete" ? (
                      <div class="track__progress">
                        {project && progress ? (
                          <span>{c.status} · {Math.floor(progress.value * 100)}% · {fmtInt(project.throughput)} throughput · {fmtEta(progress.left)} left</span>
                        ) : <span class="t-success">Research complete</span>}
                        <Bar value={progress?.value ?? 1} tone={project?.paused ? "alert" : "throughput"} />
                      </div>
                    ) : action && <>
                      <div class="track__meta">
                        <span><Glyph name="clock" size={11} /> <span class="num">{fmtDuration(c.ticks)}</span></span>
                        <span class="t-throughput" data-tip="Throughput reserved while this project runs">
                          <Glyph name="throughput" size={11} /> <span class="num">{fmtInt(c.throughput)}</span>
                        </span>
                        <Cost cost={c.cost} have={f.stockpiles} />
                      </div>
                      <div class="track__go">
                        <QueueButton game={game} frame={f} action={action} order={{ type: "research", track: t.kind, technology: c.id }}>
                          <PreviewButton frame={f} action={action} class="btn btn--small btn--mind"
                            onGo={() => game.command({ type: "start_research", track: t.kind, technology: c.id })}>
                            Research · {c.name}
                          </PreviewButton>
                        </QueueButton>
                        <ActionReason game={game} frame={f} action={action} />
                      </div>
                    </>}
                  </div>
                )}
              </div>
            ))}
          </>}
          {t.effect && <details class="track__now">
            <summary>Current {t.name} benefits</summary>
            {fmtRulesText(t.effect, game.rules.value?.tick_seconds)}
          </details>}
        </div>
      )}
    </li>
  );
}
