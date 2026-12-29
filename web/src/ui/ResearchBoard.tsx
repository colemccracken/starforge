import { researchBenefits } from "../lib/researchBenefits";
import { researchLore } from "../lib/researchLore";
import { fmtDuration, fmtInt, fmtRulesText, MATERIALS, MATERIAL_NAME } from "../lib/format";
import { researchMarks, trackTitle, type TechnologyChoice, type TechnologyLevel, type TechnologyTree } from "../lib/technology";
import type { Frame, GuideRules, GuideTier } from "../sim/contract";
import { Glyph, type GlyphName } from "./Glyph";
import { ResearchIcon } from "./ResearchIcon";
import { ResearchBenefits } from "./ResearchBenefits";
import { Sigil } from "./Sigil";
import "../styles/researchBoard.css";

export interface BoardView {
  rules: GuideRules;
  frame: Frame | null;
  tree: TechnologyTree;
  selection: string;
  inspect: (id: string) => void;
}

type Status = TechnologyChoice["status"];
const stateIcon: Record<NonNullable<Status>, GlyphName> = {
  Running: "clock", Complete: "check", Ready: "play", Paused: "pause", Locked: "lock",
  Queued: "clock", "Can queue": "clock",
};
function ProjectState({ status, label = false }: { status: Status; label?: boolean }) {
  return status ? <span class="rd-state" data-state={status} title={status}>
    <Glyph name={stateIcon[status]} size={label ? 13 : 12} />
    {label ? status : <span class="sr-only">{status}</span>}
  </span> : null;
}

export function ResearchPrice({ choice, v, labels = false }: { choice: TechnologyChoice; v: BoardView; labels?: boolean }) {
  const have = choice.status === "Complete" || choice.status === "Running" || choice.status === "Paused" ? null : v.frame;
  const price = (icon: GlyphName, title: string, value: string, short = false) =>
    <span key={icon} class="rd-price__part" data-icon={icon} data-short={short} title={title} aria-label={`${title} ${value}`}>
      <Glyph name={icon} size={labels ? 16 : 13} /><span class="num">{value}</span>{labels && <small>{title}</small>}
    </span>;
  return <span class={`rd-price${labels ? " rd-price--labels" : ""}`}>
    <span>{MATERIALS.map(m => price(m, MATERIAL_NAME[m], fmtInt(choice.cost[m]), !!have && have.stockpiles[m] < choice.cost[m]))}</span>
    <span>
      {price("throughput", "Throughput", fmtInt(choice.throughput), !!have && have.compute.free < choice.throughput)}
      {price("clock", "Time", fmtDuration(choice.ticks * v.rules.tick_seconds))}
    </span>
  </span>;
}

function Project({ v, choice, cards }: {
  v: BoardView; choice: TechnologyChoice; cards: boolean;
}) {
  const rows = cards ? researchBenefits(v.rules, v.frame, choice.id) : [];
  return (
    <button class="rd-project" type="button" data-state={choice.status}
      aria-pressed={choice.id === v.selection} onClick={() => v.inspect(choice.id)}>
      <span class="rd-project__head">
        <ResearchIcon id={choice.id} size={cards ? 23 : 18} />
        <span>{choice.name}</span>
        <ProjectState status={choice.status} />
      </span>
      {rows.length > 0 && <ResearchBenefits rows={rows} compact />}
      {cards && <ResearchPrice choice={choice} v={v} />}
    </button>
  );
}

function Age({ age, v, status }: { age: GuideTier; v: BoardView; status?: string }) {
  const id = `train_${age.tier}`;
  const throughput = v.frame?.path.find(t => t.tier === age.tier)?.required_throughput ?? age.training?.throughput;
  return <button type="button" class="rd-age__title" aria-pressed={id === v.selection} onClick={() => v.inspect(id)}>
    <span class="rd-age__name">
      <Sigil tier={age.tier} size={18} />
      <span class="label">{age.name}</span>
      {!!throughput && <span class="num" title="Training throughput"><Glyph name="throughput" size={12} />{fmtInt(throughput)}</span>}
    </span>
    {status && <small>{v.frame?.model.tier === age.tier && <span class="rd-now">Current · </span>}{status}</small>}
  </button>;
}

export function ResearchBoard({ v, cards }: { v: BoardView; cards: boolean }) {
  const { rules, tree: { tracks }, frame } = v;
  const last = rules.tiers.at(-1)!;
  const ages = rules.tiers.filter(age => tracks.some(t => t.levels.some(level => level.level === age.tier)));
  return (
    <div class="rd-board" data-view={cards ? "cards" : "overview"}
      style={{ "--tracks": tracks.length, "--tiers": ages.length }}>
      <div class="rd-matrix" role="table" aria-label="Research by track and tier">
        <div class="rd-columns" role="row">
          <div class="rd-corner label" role="columnheader">Track</div>
          {ages.map(age => {
            const choices = tracks.flatMap(t => t.levels.find(l => l.level === age.tier)?.choices ?? []);
            const ready = choices.filter(c => c.status === "Ready").length;
            const complete = choices.filter(c => c.status === "Complete").length;
            const status = complete === choices.length ? "Complete" : ready ? `${ready} ready` : `${complete} of ${choices.length} complete`;
            return (
              <div key={age.tier} role="columnheader" class="rd-tier" data-current={frame?.model.tier === age.tier}>
                <Age age={age} v={v} status={frame ? status : undefined} />
              </div>
            );
          })}
        </div>
        {tracks.map(track => {
          const projects = Math.max(...track.levels.map(level => level.choices.length));
          return (
            <div key={track.kind} role="row" class="rd-row" data-track={track.kind} style={{ "--projects": projects }}>
              <div class="rd-track" role="rowheader">
                <h3>
                  <Glyph name={researchMarks[track.kind]} size={21} />
                  <span>{trackTitle(track.kind)}</span>
                  {track.live && <small class="num">{track.live.completed.length}/{track.total}</small>}
                </h3>
              </div>
              {ages.map(age => {
                const level = track.levels.find(l => l.level === age.tier);
                return (
                  <div class="rd-lane" role="cell" key={age.tier} aria-label={`${trackTitle(track.kind)} · ${age.name}`}>
                    {level ? level.choices.map(choice => (
                      <Project key={choice.id} v={v} choice={choice} cards={cards} />
                    )) : <span class="rd-empty"><span class="sr-only">No projects</span></span>}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      <div class="rd-end">
        <Age v={v} age={last} />
        <span class="rd-victory">Model victory</span>
        <span class="rd-rule" />
        {frame && <span class="rd-legend"><ProjectState status="Ready" label /><ProjectState status="Complete" label /><ProjectState status="Locked" label /></span>}
      </div>
    </div>
  );
}

/** Combine thematic descriptions with the live effect of just this purchase. */
export function ResearchSummary({ v, choice, node }: { v: BoardView; choice: TechnologyChoice; node: TechnologyLevel }) {
  const age = v.rules.tiers.find(t => t.tier === node.level);
  return (
    <div class="rd-summary" data-track={node.track}>
      <div class="rd-eyebrow">
        <Glyph name={researchMarks[node.track]} /><span class="label">{trackTitle(node.track)} · {age?.name}</span>
        <ProjectState status={choice.status} label />
      </div>
      <div class="rd-art" aria-hidden="true">
        <svg viewBox="0 0 360 112" fill="none" stroke="currentColor" stroke-width=".8">
          <path d="M0 56H108M252 56H360M116 56h12m104 0h12" opacity=".45" />
          <ellipse cx="180" cy="56" rx="156" ry="28" stroke-dasharray="1 4" opacity=".5" />
          <ellipse cx="180" cy="56" rx="118" ry="31" transform="rotate(-13 180 56)" opacity=".26" />
          <circle cx="180" cy="56" r="54" stroke-dasharray="1 5" opacity=".6" />
          <circle cx="180" cy="56" r="47" opacity=".42" />
          <path d="M147 23a47 47 0 0 1 66 0M147 89a47 47 0 0 0 66 0" />
          <circle cx="65" cy="82" r="3" fill="currentColor" /><circle cx="295" cy="30" r="3" fill="currentColor" />
        </svg>
        <ResearchIcon id={choice.id} size={54} />
      </div>
      <h3>{choice.name}</h3>
      <p class="rd-lore">{researchLore[choice.id] ?? fmtRulesText(choice.effect, v.rules.tick_seconds)}</p>
      <h4 class="label">Benefits</h4>
      <ResearchBenefits rows={researchBenefits(v.rules, v.frame, choice.id)} />
      <h4 class="label">Research cost</h4>
      <ResearchPrice v={v} choice={choice} labels />
    </div>
  );
}
