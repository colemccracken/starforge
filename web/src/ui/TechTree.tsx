import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Game, TreePage } from "../game/game";
import { fmtDuration, fmtInt, fmtRate, INFRA_NAME, KIND_NAME, MATERIAL_NAME, MATERIALS } from "../lib/format";
import { mindAwake } from "../lib/firstSteps";
import { isSolo } from "../lib/players";
import { installationEffect, installationStats, levelChange, researchMarks, researchPaths, technologyTree, type Technology, type TechnologyTree } from "../lib/technology";
import type { Body, BodyKind, Frame, GuideInstallation, GuideResearch, GuideRules, GuideTier, InfraKind, Resources, TrackKind } from "../sim/contract";
import { Glyph, type GlyphName } from "./Glyph";
import { Sigil } from "./Sigil";
import { Cost } from "./bits";
import { UpgradeImpact } from "./UpgradeImpact";
import "../styles/technology.css";

type View = {
  rules: GuideRules;
  tree: TechnologyTree;
  frame: Frame | null;
  world?: Body;
  selection: string;
  level: number;
  inspect: (id: string, level?: number) => void;
  goTo: (id: TrackKind | InfraKind) => void;
};

const tierId = (tier: number) => `train_${tier}`;
const buildingName = (b: GuideInstallation) => INFRA_NAME[b.id as InfraKind];
const mark = (t: GuideResearch) => researchMarks[t.track as TrackKind] ?? "research";

export function TechTree({ game, initial, rules }: { game: Game; initial: TreePage | InfraKind; rules: GuideRules }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLElement>(null);
  const playing = game.phase.value === "playing";
  const frame = playing ? game.frame.value : null;
  const worlds = frame?.bodies.filter((b) => b.intel === "owned" && !b.destroyed) ?? [];
  const [worldId, setWorldId] = useState(game.selected.peek());
  const world = worlds.find((b) => b.id === worldId) ?? worlds.find((b) => b.is_home) ?? worlds[0];
  const solo = frame ? isSolo(frame) : !game.hosted && game.rivals.value.length === 0;
  const tree = technologyTree(rules, solo, frame?.research);
  const firstPath = tree.chosen ?? tree.pending ?? tree.paths[0] ?? tree.tracks[0];
  const firstBuilding = tree.buildings.find((b) => b.id === "datacenter") ?? tree.buildings[0]!;
  const [page, setPage] = useState<TreePage>(initial === "research" ? "research" : "upgrades");
  const tab = firstPath ? page : "upgrades";
  const [pick, setPick] = useState<{ id: string; level?: number } | null>(() =>
    tree.buildings.some((b) => b.id === initial) ? { id: initial } : null,
  );
  const selection = pick?.id ?? (tab === "research" ? firstPath!.first.id : firstBuilding.id);
  const tier = rules.tiers.find((t) => tierId(t.tier) === selection);
  const tech = tree.tracks.find((t) => t.first.id === selection);
  const building = tree.buildings.find((b) => b.id === selection);
  const [expanded, setExpanded] = useState(!!pick);
  const close = () => dialog.current?.close();

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const speed = game.speed.peek();
    const pause = playing && !game.hosted && speed !== 0;
    if (pause) game.setSpeed(0);
    return () => {
      if (pause && game.phase.peek() === "playing" && !game.speed.peek()) game.setSpeed(speed);
      el.close();
    };
  }, [game, playing]);

  const celebration = game.celebration.value;
  useLayoutEffect(() => {
    if (celebration) dialog.current?.close();
  }, [celebration]);

  function switchPage(next: TreePage) {
    setPage(next);
    setPick(null);
    setExpanded(false);
    list.current?.scrollTo(0, 0);
    detail.current?.scrollTo(0, 0);
  }

  function inspect(id: string, level?: number) {
    const target = tree.buildings.some((b) => b.id === id) ? "upgrades"
      : tree.tracks.some((t) => t.first.id === id) ? "research" : tab;
    setPage(target);
    setPick({ id, level });
    setExpanded(true);
    detail.current?.scrollTo(0, 0);
  }

  useLayoutEffect(() => {
    if (!pick) return;
    dialog.current?.querySelector<HTMLElement>('.tech__tiers [aria-pressed="true"], .tech__scroll [aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pick, expanded]);

  function goTo(id: TrackKind | InfraKind) {
    close();
    if (id in INFRA_NAME && world) {
      game.closeComposer();
      game.openMind(null);
      game.focus(world.id, { infra: id as InfraKind });
    } else {
      game.revealTrack.value = id as TrackKind;
      game.openMind("research");
    }
  }

  const installed = world?.infrastructure?.find((i) => i.kind === building?.id);
  const level = pick?.level ?? Math.min((installed?.level ?? 0) + 1, installed?.max_level || building?.max_level || 1);
  const view: View = { rules, tree, frame, world, selection, level, inspect, goTo };
  return (
    <dialog ref={dialog} class={`tech${expanded ? " tech--detail" : ""}`} aria-labelledby="tech-title"
      onClose={() => {
        game.techTree.value = null;
        const url = new URL(location.href);
        if (url.searchParams.has("tree")) {
          url.searchParams.delete("tree");
          history.replaceState(history.state, "", url);
        }
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <header class="tech__head">
        <Glyph name="mark" size={25} />
        <h2 id="tech-title">Technology tree</h2>
        <div class="tech__key">
          {MATERIALS.map((m) => <span key={m} class={`amount amount--${m}`}><Glyph name={m} size={13} />{MATERIAL_NAME[m]}</span>)}
          <span class="t-throughput"><Glyph name="throughput" size={14} />Throughput</span>
        </div>
        <span class="tech__mode label">
          {rules.mode === "full" ? "Full game" : rules.mode === "opening" ? "Opening" : "Skirmish"}
          {solo && rules.mode !== "opening" && " · Solo"}
          {playing && !game.over && (game.hosted && game.speed.value ? " · Live" : " · Paused")}
        </span>
        <button class="icon-btn" aria-label="Close technology tree" onClick={close}><Glyph name="close" size={18} /></button>
      </header>
      <nav class="tech__tiers" aria-label="Model tiers">
        {rules.tiers.map((t) => (
          <button key={t.tier} aria-pressed={tier === t} class={frame?.model.tier === t.tier ? "is-current" : ""}
            onClick={() => inspect(tierId(t.tier))}>
            <Sigil tier={t.tier} size={26} />
            <span>{t.name}<small class="num">
              {t.training ? <><Glyph name="throughput" size={12} /> {fmtInt(frame?.path.find((p) => p.tier === t.tier)?.required_throughput ?? t.training.throughput)}</> : "Start"}
              {frame?.model.tier === t.tier && " · Now"}
            </small></span>
          </button>
        ))}
      </nav>
      <div class="tech__main">
        <div class="tech__chart">
          <div class="tech__tabs">
            {firstPath && <button aria-pressed={tab === "research"} onClick={() => switchPage("research")}>Research</button>}
            <button aria-pressed={tab === "upgrades"} onClick={() => switchPage("upgrades")}>Upgrades</button>
            {tab === "upgrades" && world && (
              <select aria-label="Inspect world" value={world.id} onChange={(e) => setWorldId(Number(e.currentTarget.value))}>
                {worlds.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            )}
          </div>
          <div class="tech__scroll" ref={list}>
            {tab === "research" ? <ResearchChart v={view} /> : <UpgradeChart v={view} />}
          </div>
        </div>
        <aside class="tech__detail" ref={detail} aria-label="Technology details" aria-live="polite">
          <button class="tree-link tech__back" onClick={() => setExpanded(false)}>← Back to tree</button>
          {tier ? <TierDetail t={tier} v={view} /> : tech ? <ResearchDetail t={tech} v={view} /> :
            building && <BuildingDetail u={building} v={view} />}
        </aside>
      </div>
    </dialog>
  );
}

function ResearchChart({ v }: { v: View }) {
  const { tree, frame } = v;
  function node(u: GuideResearch) {
    const live = frame?.research?.tracks.find((t) => t.kind === u.track);
    const project = frame?.research?.projects.find((p) => p.track === u.track);
    const path = tree.chosen ?? tree.pending;
    const locked = u.specialization && path && path.first !== u;
    const state = project ? (project.paused ? "Paused" : "Running") : locked ? "Locked"
      : live?.level ? `Lv ${live.level}` : live?.next?.enabled ? "Ready" : null;
    return (
      <button key={u.id} class={`tech-node${u.specialization ? " tech-node--path" : ""}${live?.level ? " is-done" : ""}`}
        aria-pressed={u.id === v.selection} onClick={() => v.inspect(u.id)}>
        <Glyph name={mark(u)} size={17} />
        <span>{u.name}{state && <small>{state}</small>}
          {u.specialization && <span class="tech-node__effect">{u.description}</span>}
        </span>
      </button>
    );
  }
  return (
    <>
      {tree.paths.length > 0 && (
        <p class="tech__intro">
          {tree.chosen ? <>Specialized in <strong>{tree.chosen.first.name}</strong>. Supporting research remains open.</>
            : tree.pending ? <>Finish <strong>{tree.pending.first.name}</strong> to commit, or abandon it to switch paths.</>
            : <>Complete both linked technologies at level 1. The first specialization you finish <strong>locks out the others</strong> for this match.</>}
        </p>
      )}
      {tree.paths.map(({ first, parents }) => (
        <section class={`tech-path${[first, ...parents].some((t) => t.id === v.selection) ? " is-active" : ""}`} key={first.id}>
          <h3 class="label">{researchPaths[first.track as TrackKind]}</h3>
          <div class="tech-path__parents">{parents.map(node)}</div>
          <svg viewBox="0 0 72 100" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 25H14C32 25 20 50 38 50H72M0 75H14C32 75 20 50 38 50M65 44L72 50L65 56" />
          </svg>
          {node(first)}
        </section>
      ))}
      {tree.independent.length > 0 && <>
        <h3 class="label tech__independent">Independent research</h3>
        <div class="tech__others">{tree.independent.map((t) => node(t.first))}</div>
      </>}
    </>
  );
}

function UpgradeChart({ v }: { v: View }) {
  return (
    <>
      {(["surface", "orbital"] as const).map((placement) => {
        const group = v.tree.buildings.filter((u) => u.placement === placement).sort((a, b) => a.tier - b.tier);
        if (!group.length) return null;
        return (
          <section class="tech-build" key={placement}>
            <h3 class="label"><span>{placement === "surface" ? "Surface" : "Orbit"}</span><span>Model</span><span>Upgrade levels</span></h3>
            {group.map((u) => {
              const local = v.world?.infrastructure?.find((i) => i.kind === u.id);
              const cap = v.world ? u.world_caps[v.world.kind] ?? u.max_level : u.max_level;
              return (
                <div key={u.id} class={`tech-build__row${v.selection === u.id ? " is-active" : ""}`}>
                  <button onClick={() => v.inspect(u.id)}>
                    <Glyph name={u.id as InfraKind} size={16} />{buildingName(u)}
                  </button>
                  <span>{v.rules.tiers.find((t) => t.tier === u.tier)?.name}</span>
                  <div class="tech-build__chain">
                    {u.levels.map(({ level }) => (
                      <button key={level} class={level > cap ? "is-capped" : level <= (local?.level ?? 0) ? "is-done" : ""}
                        aria-pressed={v.selection === u.id && v.level === level} onClick={() => v.inspect(u.id, level)}
                        aria-label={`${buildingName(u)} level ${level}${level > cap ? " unavailable here" : level <= (local?.level ?? 0) ? " built" : ""}`}>
                        {level}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}
      {v.world && <p class="tech__legend">Green levels are built on {v.world.name}. Crossed levels exceed this world’s limit.</p>}
    </>
  );
}

function Title({ icon, name, label }: { icon: GlyphName | number; name: string; label: string }) {
  return (
    <div class="tech-title">
      <div class="tech-title__seal" aria-hidden="true">
        {typeof icon === "number" ? <Sigil tier={icon} size={32} /> : <Glyph name={icon} size={25} />}
      </div>
      <div><p class="label">{label}</p><h3>{name}</h3></div>
    </div>
  );
}

function Quote({ cost, ticks, throughput, rules }: { cost: Resources; ticks: number; throughput?: number; rules: GuideRules }) {
  return (
    <div class="tech-quote">
      <Cost cost={cost} />
      <span><Glyph name="clock" size={13} /> {fmtDuration(ticks * rules.tick_seconds)}</span>
      {throughput !== undefined && <span class="t-throughput"><Glyph name="throughput" size={14} /> {fmtInt(throughput)} throughput</span>}
    </div>
  );
}

function TierLink({ v, tier }: { v: View; tier: number }) {
  return <button class="tech-jump" onClick={() => v.inspect(tierId(tier))}>{v.rules.tiers.find((t) => t.tier === tier)?.name}</button>;
}

function Links({ v, ids, dc }: { v: View; ids: string[]; dc?: number | null }) {
  return <>{ids.map((id) => {
    const building = v.tree.buildings.find((b) => b.id === id);
    const research = v.tree.tracks.find((t) => t.levels.some((l) => l.id === id));
    if (!building && !research) return null;
    const level = id === "datacenter" && dc ? dc : research?.levels.find((l) => l.id === id)?.level ?? 1;
    return <button key={id} class="tech-jump" onClick={() => v.inspect(research?.first.id ?? id, level)}>
      {building ? buildingName(building) : research!.first.name} · Lv {level}
    </button>;
  })}</>;
}

function ResearchDetail({ v, t }: { v: View; t: Technology }) {
  const { first } = t;
  const { rules, frame, tree } = v;
  const live = frame?.research?.tracks.find((x) => x.kind === first.track);
  const project = frame?.research?.projects.find((p) => p.track === first.track);
  const leads = [...tree.paths.map((p) => p.first), ...tree.buildings].filter((u) => u.requires.includes(first.id));
  return (
    <>
      <Title icon={mark(first)} name={first.name} label={first.specialization ? "Specialization" : "Research"} />
      {live && frame && !frame.match.outcome && <section class="tech-local">
        <p>{project ? `${project.paused ? "Paused" : "In progress"} · ${project.progress_ticks} / ${project.required_ticks} ticks`
          : live.next?.reason ?? (live.next ? "Ready to research." : "Fully researched.")}</p>
        {mindAwake(frame) && <button class="tech-jump" onClick={() => v.goTo(live.kind)}>View in Research <span aria-hidden="true">→</span></button>}
      </section>}
      <h4 class="label">Requires</h4>
      <div class="tech-links"><TierLink v={v} tier={first.tier} /><Links v={v} ids={first.requires} /></div>
      {t.levels.map((l) => (
        <section class="tech-rank" key={l.id}>
          <h4>Level {l.level} {l.level > 1 && <TierLink v={v} tier={l.tier} />}
            {(live?.level ?? 0) >= l.level && <span class="t-success">Complete</span>}
          </h4>
          <p>{l.level > 1 && "Replaces level 1. "}{l.description}</p>
          <Quote rules={rules} cost={l.cost} ticks={l.ticks} throughput={l.throughput} />
        </section>
      ))}
      {leads.length > 0 && <>
        <h4 class="label">Leads to</h4>
        <div class="tech-links"><Links v={v} ids={leads.map((u) => u.id)} /></div>
      </>}
      {first.specialization && !tree.chosen && <p class="tech__note">Completing level 1 commits you to this specialization.</p>}
    </>
  );
}

function LevelBenefits({ v, u }: { v: View; u: GuideInstallation }) {
  const { level, world } = v;
  const stats = installationStats(u, v.tree.strike, world?.kind);
  const harvest = u.id === "harvest_platform";
  return (
    <table class="tech-benefits">
      <caption class="label">
        {harvest ? "Base output per tick" : "Base effect by level"}
        {harvest && world?.kind === "gas_giant" && " · Gas giant"}
      </caption>
      <thead>
        <tr>
          <th scope="col">Level</th>
          {u.levels.map((l) => (
            <th key={l.level} scope="col" class={l.level === level ? "is-selected" : ""}>
              <button aria-label={`Show level ${l.level} benefits`} aria-pressed={l.level === level}
                onClick={() => v.inspect(u.id, l.level)}>{l.level}</button>
            </th>
          ))}
          <th scope="col">Gain at L{level}</th>
        </tr>
      </thead>
      <tbody>
        {stats.map((stat) => {
          const change = levelChange(stat, level);
          const gain = change ? change.after - change.before : null;
          return (
            <tr key={stat.name}>
              <th scope="row">{stat.name}</th>
              {u.levels.map((l) => {
                const total = stat.totals[l.level - 1];
                return <td key={l.level} class={l.level === level ? "is-selected" : ""}>
                  {total === undefined ? "—" : fmtInt(total) + (stat.percent ? "%" : "")}
                </td>;
              })}
              <td class={gain ? "t-success" : ""}>
                {gain === null ? "—" : gain === 0 ? "0" : fmtRate(gain) + (stat.percent ? " pts" : "")}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function BuildingDetail({ v, u }: { v: View; u: GuideInstallation }) {
  const { rules, tree, world, level } = v;
  const local = world?.infrastructure?.find((i) => i.kind === u.id);
  const limit = world ? u.world_caps[world.kind] ?? u.max_level : undefined;
  const minTier = u.foundation_cap && level > u.foundation_cap ? 2 : u.tier;
  const next = local && local.level + 1 === level && !v.frame?.match.outcome ? local.upgrade : null;
  const leads = tree.buildings.filter((b) => b.requires.includes(u.id));
  const trains = rules.tiers.filter((t) => t.training && (t.training.complex ? u.id === "ascension_complex" : u.id === "datacenter"));
  return (
    <>
      <Title icon={u.id as InfraKind} name={buildingName(u)} label={u.placement === "orbital" ? "Orbital installation" : "Surface installation"} />
      <p>{installationEffect(u)}</p>
      <LevelBenefits v={v} u={u} />
      <h4 class="label">Level {level} requires</h4>
      <div class="tech-links">
        <TierLink v={v} tier={minTier} />
        {level > 1 && <button class="tech-jump" onClick={() => v.inspect(u.id, level - 1)}>Level {level - 1}</button>}
        <Links v={v} ids={u.requires} dc={u.datacenter_level} />
      </div>
      {u.foundation_cap && <p class="tech__note">Foundation allows upgrades up to level {u.foundation_cap}.</p>}
      {u.datacenter_level && <p class="tech__note">The working datacenter must be on the same world.</p>}
      {world && <section class="tech-local">
        <strong>{world.name} · {limit ? `Level ${local?.level ?? 0} of ${limit}` : "Unavailable here"}</strong>
        {local?.project ? <p>{{ upgrade: "Building", repair: "Repairing", recycle: "Recycling" }[local.project.kind]} · {fmtDuration(local.project.remaining_ticks * rules.tick_seconds)} remaining</p>
          : limit !== undefined && level > limit ? (limit ? <p>Above this world’s limit.</p> : null)
          : local?.repair ? <p>Repair this installation before upgrading.</p>
          : next && local ? <>
            {local.effect && <UpgradeImpact body={world} infra={local} rules={rules} strikes={!!tree.strike} />}
            <Quote rules={rules} cost={next.cost} ticks={next.ticks} />
            <p>{next.reason ?? "Ready to build."}</p>
          </> : null}
        {local && <button class="tech-jump" onClick={() => v.goTo(local.kind)}>View on {world.name} <span aria-hidden="true">→</span></button>}
      </section>}
      <h4 class="label">Base cost per upgrade</h4>
      <div class="tech-prices">
        {u.levels.map((l) => <button key={l.level} aria-pressed={level === l.level} onClick={() => v.inspect(u.id, l.level)}>
          <span>Lv {l.level}</span><Cost cost={l.cost} /><span class="num">{fmtDuration(l.ticks * rules.tick_seconds)}</span>
        </button>)}
      </div>
      <p class="tech__note">Standard build capacity, before local conditions and bonuses.</p>
      {leads.length + trains.length > 0 && <>
        <h4 class="label">Leads to</h4>
        <div class="tech-links">
          <Links v={v} ids={leads.map((b) => b.id)} />
          {trains.map((t) => <TierLink key={t.tier} v={v} tier={t.tier} />)}
        </div>
      </>}
      <h4 class="label">Maximum level by world</h4>
      <dl class="tech-caps">
        {Object.entries(u.world_caps).map(([kind, cap]) => (
          <div key={kind}><dt>{KIND_NAME[kind as BodyKind]}</dt><dd class="num">{cap || "—"}</dd></div>
        ))}
      </dl>
    </>
  );
}

function TierDetail({ v, t }: { v: View; t: GuideTier }) {
  const run = t.training;
  const path = v.frame?.path.find((p) => p.tier === t.tier);
  const buildings = v.tree.buildings.filter((b) => b.tier === t.tier);
  const research = v.tree.tracks.flatMap((tech) => tech.levels).filter((l) => l.tier === t.tier);
  const final = v.rules.tiers.at(-1) === t;
  return (
    <>
      <Title icon={t.tier} name={t.name} label={`Model tier ${t.tier}`} />
      {final ? <p>Reaching this tier wins the game.</p> : t.benefits.map((line) => <p key={line}>{line}</p>)}
      {run && <>
        <h4 class="label">Requires</h4>
        <div class="tech-links">
          <TierLink v={v} tier={t.tier - 1} />
          <Links v={v} ids={[run.complex ? "ascension_complex" : "datacenter"]} dc={run.datacenter_level} />
        </div>
        <p>{run.connected_worlds} connected {run.connected_worlds === 1 ? "world" : "worlds"}</p>
        <Quote rules={v.rules} cost={path?.cost ?? run.cost} ticks={path?.required_ticks ?? run.ticks}
          throughput={path?.required_throughput ?? run.throughput} />
      </>}
      {buildings.length > 0 && <>
        <h4 class="label">New buildings</h4>
        <div class="tech-links"><Links v={v} ids={buildings.map((b) => b.id)} /></div>
      </>}
      {research.length > 0 && <>
        <h4 class="label">New research</h4>
        <div class="tech-links"><Links v={v} ids={research.map((l) => l.id)} /></div>
      </>}
    </>
  );
}
