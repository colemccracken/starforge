import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Game, TreePage } from "../game/game";
import { fmtDuration, fmtInt, fmtRate, INFRA_NAME, KIND_NAME, MATERIAL_NAME, MATERIALS } from "../lib/format";
import { mindAwake } from "../lib/allocation";
import { tierName } from "../lib/text";
import { isSolo } from "../lib/players";
import { installationEffect, installationStats, levelChange, productionChanges, technologyTree, type TechnologyLevel, type TechnologyTree } from "../lib/technology";
import type { Body, BodyKind, Frame, GuideInstallation, GuideRules, GuideTier, InfraKind, Resources, TrackKind } from "../sim/contract";
import { Glyph, type GlyphName } from "./Glyph";
import { ResearchBenefits } from "./ResearchBenefits";
import { ResearchBoard, ResearchSummary } from "./ResearchBoard";
import { Sigil } from "./Sigil";
import { Cost } from "./bits";
import { UpgradeImpact } from "./UpgradeImpact";
import { QueueButton, upgradeOrder } from "./OrderQueue";
import "../styles/technology.css";

type View = {
  game: Game;
  rules: GuideRules;
  tree: TechnologyTree;
  frame: Frame | null;
  world?: Body;
  selection: string;
  level: number;
  inspect: (id: string, level?: number) => void;
  goTo: (id: TrackKind | InfraKind, technology?: string) => void;
};

const tierId = (tier: number) => `train_${tier}`;
const buildingName = (b: GuideInstallation) => INFRA_NAME[b.id as InfraKind];
const trackTitle = (track: string) => track.charAt(0).toUpperCase() + track.slice(1);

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
  const tree = technologyTree(rules, solo, frame?.research, frame?.queue);
  const firstPath = tree.tracks.find(t => t.preferred.project) ?? tree.tracks.find(t => t.ready) ?? tree.tracks[0];
  const firstBuilding = tree.buildings.find((b) => b.id === "datacenter") ?? tree.buildings[0]!;
  const [page, setPage] = useState<TreePage>(initial === "research" ? "research" : "upgrades");
  const tab = firstPath ? page : "upgrades";
  const [pick, setPick] = useState<{ id: string; level?: number } | null>(() =>
    tree.buildings.some((b) => b.id === initial) ? { id: initial } : null,
  );
  const selection = pick?.id ?? (tab === "research" ? firstPath!.preferred.id : firstBuilding.id);
  const tier = rules.tiers.find((t) => tierId(t.tier) === selection);
  const tech = tree.byChoice.get(selection);
  const cards = game.techCards.value;
  const research = tab === "research";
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

  function setCards(next: boolean) {
    game.techCards.value = next;
    setExpanded(false);
  }

  function switchPage(next: TreePage) {
    setPage(next);
    setPick(null);
    setExpanded(false);
    list.current?.scrollTo(0, 0);
    detail.current?.scrollTo(0, 0);
  }

  function inspect(id: string, level?: number) {
    const target = tree.buildings.some((b) => b.id === id) ? "upgrades"
      : tree.byChoice.has(id) ? "research" : tab;
    setPage(target);
    setPick({ id, level });
    setExpanded(true);
    detail.current?.scrollTo(0, 0);
  }

  useLayoutEffect(() => {
    if (!pick) return;
    dialog.current?.querySelector<HTMLElement>('.tech__tiers [aria-pressed="true"], .tech__scroll [aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pick, expanded, tab, cards]);

  function goTo(id: TrackKind | InfraKind, technology?: string) {
    close();
    if (id in INFRA_NAME && world) {
      game.closeComposer();
      game.openMind(null);
      game.focus(world.id, { infra: id as InfraKind });
    } else {
      game.revealTechnology.value = technology ?? null;
      game.revealTrack.value = id as TrackKind;
      game.openMind("research");
    }
  }

  const installed = world?.infrastructure?.find((i) => i.kind === building?.id);
  const level = pick?.level ?? tech?.level ??
    Math.max(building?.tier ?? 1, Math.min((installed?.level ?? 0) + 1, installed?.max_level || building?.max_level || 1));
  const view: View = { game, rules, tree, frame, world, selection, level, inspect, goTo };
  return (
    <dialog ref={dialog} class={`tech${research ? " tech--research" : ""}${expanded ? " tech--detail" : ""}`} aria-labelledby="tech-title"
      onClose={() => {
        game.techTree.value = null;
        const url = new URL(location.href);
        if (url.searchParams.has("tree")) {
          url.searchParams.delete("tree");
          if (url.searchParams.get("layout") === "cards") url.searchParams.delete("layout");
          history.replaceState(history.state, "", url);
        }
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
    >
      <header class="tech__head">
        <Glyph name="mark" size={25} />
        <h2 id="tech-title">{research ? "Research" : "Upgrades"}</h2>
        {firstPath && <button class="tech-switch" onClick={() => switchPage(research ? "upgrades" : "research")}>
          <Glyph name={research ? "site" : "research"} size={16} />
          {research ? "Upgrades" : "Research"} <Glyph name="arrow" size={13} />
        </button>}
        <div class="tech__key">
          {MATERIALS.map(m => <span key={m} class={`amount amount--${m}`} title={MATERIAL_NAME[m]}>
            <Glyph name={m} size={15} /><span>{MATERIAL_NAME[m]}</span>{frame && <b class="num">{fmtInt(frame.stockpiles[m])}</b>}
          </span>)}
          <span class="t-throughput" title="Free throughput"><Glyph name="throughput" size={16} />
            <span>{frame ? "Free" : "Throughput"}</span>{frame && <b class="num">{fmtInt(frame.compute.free)}</b>}
          </span>
        </div>
        <span class="tech__mode label">
          {playing ? (game.hosted && game.speed.value ? "Live" : "Paused")
            : solo && rules.mode !== "opening" ? "Solo" : rules.mode === "full" ? "Full game" : rules.mode}
        </span>
        <div role="group" aria-label="Catalog layout" class="tech-layout">
          <button type="button" aria-label="Overview" title="Overview" aria-pressed={!cards} onClick={() => setCards(false)}>
            <Glyph name="overview" size={15} /><span>Overview</span>
          </button>
          <button type="button" aria-label="Cards" title="Cards" aria-pressed={cards} onClick={() => setCards(true)}>
            <Glyph name="cards" size={15} /><span>Cards</span>
          </button>
        </div>
        <button class="icon-btn" autoFocus aria-label="Close technology tree" onClick={close}><Glyph name="close" size={18} /></button>
      </header>
      {!research && <nav class="tech__tiers" aria-label="Model tiers">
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
      </nav>}
      <div class="tech__main">
        <div class="tech__chart">
          {!research && world && <label class="tech-world">Inspect world
            <select value={world.id} onChange={(e) => setWorldId(Number(e.currentTarget.value))}>
              {worlds.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>}
          <div class="tech__scroll" ref={list}>
            {research ? <ResearchBoard v={view} cards={cards} /> : cards ? <UpgradeCards v={view} /> : <UpgradeChart v={view} />}
          </div>
        </div>
        <aside class="tech__detail" ref={detail} aria-label="Technology details" aria-live="polite">
          <button class="tree-link tech__back" onClick={() => setExpanded(false)}>← Back to tree</button>
          {tier ? <TierDetail t={tier} v={view} /> : tech ? <ResearchDetail node={tech} v={view} /> :
            building && <BuildingDetail u={building} v={view} />}
        </aside>
      </div>
    </dialog>
  );
}

const statMarks: Record<string, GlyphName> = {
  Energy: "energy", Capacity: "capacity", Common: "common", Rare: "rare", Volatiles: "volatiles",
  "Troop support": "ground_force", "Warship support": "warship", "Intercepts per salvo": "intercept",
  "Warhead storage": "warhead", "Base yield": "mining_site",
};

function UpgradeCards({ v }: { v: View }) {
  const { tree, frame, rules, world } = v;
  return (
    <div class="upgrade-cards">
      <p class="tech__note">
        {world ? `The next upgrade shows costs and output on ${world.name}. Other levels show standard costs and per-installation benefits.`
          : "Base effects and standard build costs by level."}
      </p>
      {[...tree.buildings].sort((a, b) => a.tier - b.tier).map(u => {
        const local = world?.infrastructure?.find(i => i.kind === u.id);
        const stats = installationStats(u, tree.strike, world?.kind, frame?.research, rules.unlocks);
        const cap = world ? u.world_caps[world.kind] ?? u.max_level : u.max_level;
        return <section key={u.id}>
          <h3><Glyph name={u.id as InfraKind} size={18} />{buildingName(u)}<small class="label">{u.placement}</small></h3>
          <div class="upgrade-cards__levels">
            {u.levels.map(base => {
              const level = base.level;
              const built = level <= (local?.level ?? 0);
              const capped = level > cap;
              const next = local && Math.max(u.tier, local.level + 1) === level && !capped ? local.upgrade : null;
              const quote = next ?? base;
              const production = next && world && local ? productionChanges(world, local) : [];
              const changes = production.length ? production : stats.flatMap(stat => {
                const change = levelChange(stat, level);
                return change ? [{ ...change, percent: stat.percent }] : [];
              });
              return <button key={level} style={{ "--level": level }}
                aria-pressed={v.selection === u.id && v.level === level}
                onClick={() => v.inspect(u.id, level)}>
                <span class="upgrade-cards__title"><Sigil tier={level} size={16} />Level {level}
                  {built && <Glyph name="check" size={14} title="Built" />}
                  {next && !built && <small>{production.length ? "World total" : "Local"}</small>}
                </span>
                {capped ? <span class="muted">Above world limit</span> : <>
                  <ResearchBenefits compact rows={changes.map(c => {
                    const unit = "percent" in c && c.percent ? "%" : production.length && u.id === "mining_site" ? "/tick" : "";
                    return {
                      icon: statMarks[c.name] ?? u.id as InfraKind, label: c.name,
                      before: fmtInt(c.before) + unit, after: fmtInt(c.after) + unit,
                    };
                  })} />
                  <Quote cost={quote.cost} ticks={quote.ticks} rules={rules} />
                </>}
              </button>;
            })}
          </div>
        </section>;
      })}
    </div>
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
                      <button key={level} style={{ gridColumn: level }} class={level > cap ? "is-capped" : level <= (local?.level ?? 0) ? "is-done" : ""}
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
    <span class="tech-quote">
      <Cost cost={cost} />
      <span><Glyph name="clock" size={13} /> {fmtDuration(ticks * rules.tick_seconds)}</span>
      {throughput !== undefined && <span class="t-throughput"><Glyph name="throughput" size={14} /> {fmtInt(throughput)} throughput</span>}
    </span>
  );
}

function TierLink({ v, tier, upgrade }: { v: View; tier: number; upgrade?: boolean }) {
  const age = v.rules.tiers.find((t) => t.tier === tier);
  if (!age || (upgrade && age === v.rules.tiers.at(-1))) return <span>{tierName(tier)} · Full game</span>;
  return <button class="tech-jump" onClick={() => v.inspect(tierId(tier))}>{age.name}</button>;
}

function Links({ v, ids, dc, required }: { v: View; ids: string[]; dc?: number | null; required?: boolean }) {
  return <>{ids.map((id) => {
    const building = v.tree.buildings.find((b) => b.id === id);
    const research = v.tree.byChoice.get(id);
    if (research) {
      // A link to a level represents all its projects.
      const { choices, preferred, track, level } = research;
      const completed = required && choices.find(c => c.status === "Complete");
      const name = choices.length === 1 ? preferred.name
        : required ? `Any ${trackTitle(track)} project` : trackTitle(track);
      return <button key={id} class="tech-jump" onClick={() => v.inspect(completed ? completed.id : preferred.id)}>
        {name} · L{level}
      </button>;
    }
    if (!building) return null;
    const level = id === "datacenter" && dc ? dc : building.tier;
    return <button key={id} class="tech-jump" onClick={() => v.inspect(id, level)}>
      {buildingName(building)} · Lv {level}
    </button>;
  })}</>;
}

function ResearchDetail({ v, node }: { v: View; node: TechnologyLevel }) {
  const { frame, tree } = v;
  const track = tree.tracks.find(t => t.kind === node.track)!;
  const choice = node.choices.find(c => c.id === v.selection)!;
  const { live } = track;
  const { project } = choice;
  const leads = [...track.levels, ...tree.buildings].filter(u => u.requires.includes(node.id));
  const name = trackTitle(node.track);
  const canPlay = !!frame && !frame.match.outcome && mindAwake(frame);
  return (
    <>
      <ResearchSummary v={v} choice={choice} node={node} />
      {canPlay && live && <section class="rd-action">
        {project ? <>
          <p><Glyph name={project.paused ? "pause" : "clock"} size={14} /> {choice.status} · {project.progress_ticks} / {project.required_ticks} ticks</p>
          <button class="tech-jump" onClick={() => v.goTo(live.kind, choice.id)}>Manage project →</button>
        </> : <>
          {choice.option?.reason && <p>{choice.option.reason}</p>}
          <QueueButton game={v.game} frame={frame} order={{ type: "research", track: node.track, technology: choice.id }}>
            {choice.option?.enabled &&
              <button class="btn btn--commit btn--block" onClick={() => v.game.command({ type: "start_research", track: node.track, technology: choice.id })}>
                <Glyph name="research" size={17} /> Start research
              </button>}
          </QueueButton>
        </>}
      </section>}
      <h4 class="label">Requires</h4>
      <div class="tech-links"><TierLink v={v} tier={node.level} /><Links v={v} ids={node.requires} required /></div>
      {leads.length > 0 && <>
        <h4 class="label">Leads to</h4>
        <div class="tech-links"><Links v={v} ids={leads.map(u => u.id)} /></div>
      </>}
      {canPlay && live && !project &&
        <button class="tech-jump" onClick={() => v.goTo(live.kind, choice.id)}>View in Research →</button>}
      <details class="rd-total" key={choice.id}>
        <summary>Project rules</summary>
        <p>{choice.effect}</p>
      </details>
      {live?.effect && <details class="rd-total">
        <summary>{name} benefits in effect</summary>
        <p>{live.effect}</p>
      </details>}
    </>
  );
}

function LevelBenefits({ v, u }: { v: View; u: GuideInstallation }) {
  const { level, world } = v;
  const stats = installationStats(u, v.tree.strike, world?.kind, v.frame?.research, v.rules.unlocks);
  const bonus = stats.find(s => s.bonus)?.bonus;
  return (
    <table class="tech-benefits">
      <caption class="label">
        {bonus ? <>Includes {bonus.name} (+{bonus.amount} per site)</> : "Base effect by level"}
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
  const next = local && Math.max(u.tier, local.level + 1) === level && !v.frame?.match.outcome ? local.upgrade : null;
  const leads = tree.buildings.filter((b) => b.requires.includes(u.id));
  const trains = rules.tiers.filter((t) => t.training && (t.training.complex ? u.id === "ascension_complex" : u.id === "datacenter"));
  return (
    <>
      <Title icon={u.id as InfraKind} name={buildingName(u)} label={u.placement === "orbital" ? "Orbital installation" : "Surface installation"} />
      <p>{installationEffect(u)}</p>
      <LevelBenefits v={v} u={u} />
      <h4 class="label">Level {level} requires</h4>
      <div class="tech-links">
        <TierLink v={v} tier={level} upgrade />
        {level > u.tier && <button class="tech-jump" onClick={() => v.inspect(u.id, level - 1)}>Level {level - 1}</button>}
        <Links v={v} ids={u.requires} dc={u.datacenter_level} required />
      </div>
      {u.datacenter_level && <p class="tech__note">The working datacenter must be on the same world.</p>}
      {world && <section class="tech-local">
        <strong>{world.name} · {limit ? `Level ${local?.level ?? 0} of ${limit}` : "Unavailable here"}</strong>
        {local?.project ? <p>{{ upgrade: "Building", repair: "Repairing", recycle: "Recycling" }[local.project.kind]} · {fmtDuration(local.project.remaining_ticks * rules.tick_seconds)} remaining</p>
          : limit !== undefined && level > limit ? (limit ? <p>Above this world’s limit.</p> : null)
          : local?.repair ? <p>Repair this installation before upgrading.</p>
          : next && local ? <>
            {local.effect && <UpgradeImpact body={world} infra={local} rules={rules} strikes={!!tree.strike} research={v.frame?.research} />}
            <Quote rules={rules} cost={next.cost} ticks={next.ticks} />
            <p>{next.reason ?? "Ready to build."}</p>
            {v.frame && <QueueButton game={v.game} frame={v.frame} order={upgradeOrder(world.id, local)} />}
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
  const research = v.tree.tracks.flatMap((tech) => tech.levels).filter((l) => l.level === t.tier);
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
