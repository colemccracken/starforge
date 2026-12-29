import { researchBenefits } from "../lib/researchBenefits";
import { researchLore } from "../lib/researchLore";
import { fmtInt, MATERIALS, MATERIAL_NAME } from "../lib/format";
import { researchMarks, type TechnologyChoice, type TechnologyLevel, type TechnologyTree } from "../lib/technology";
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
  Running: "clock", Complete: "check", Ready: "play", Paused: "pause", "Track busy": "clock", Locked: "lock",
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
      {price("clock", "Time", `${choice.ticks * v.rules.tick_seconds}s`)}
    </span>
  </span>;
}

function Project({ v, choice, cards, foundation = false }: {
  v: BoardView; choice: TechnologyChoice; cards: boolean; foundation?: boolean;
}) {
  const rows = cards || foundation ? researchBenefits(v.rules, v.frame, choice.id) : [];
  return (
    <button class="rd-project" type="button" data-state={choice.status}
      aria-pressed={choice.id === v.selection} onClick={() => v.inspect(choice.id)}>
      <span class="rd-project__head">
        <ResearchIcon id={choice.id} size={cards || foundation ? 23 : 18} />
        <span>{choice.name}</span>
        <ProjectState status={choice.status} />
      </span>
      {rows.length > 0 && <ResearchBenefits rows={rows} compact />}
      {(cards || foundation) && <ResearchPrice choice={choice} v={v} />}
    </button>
  );
}

function Age({ age, v }: { age: GuideTier; v: BoardView }) {
  const id = `train_${age.tier}`;
  const throughput = v.frame?.path.find(t => t.tier === age.tier)?.required_throughput ?? age.training?.throughput;
  return <button type="button" class="rd-age__title" aria-pressed={id === v.selection} onClick={() => v.inspect(id)}>
    <Sigil tier={age.tier} size={18} />
    <span class="label">{age.name}</span>
    {!!throughput && <span class="num" title="Training throughput"><Glyph name="throughput" size={12} />{fmtInt(throughput)}</span>}
    {v.frame?.model.tier === age.tier && <span class="rd-now">Current</span>}
  </button>;
}

export function ResearchBoard({ v, cards }: { v: BoardView; cards: boolean }) {
  const { rules, tree: { tracks }, frame } = v;
  const foundation = tracks.find(t => t.kind === "economy")?.levels.find(l => l.level === 1);
  const last = rules.tiers.at(-1)!;
  const ages = rules.tiers.filter(t => t.tier > 1 && t.tier < last.tier);
  const heading = (t: typeof tracks[number]) => <h3 key={t.kind} data-track={t.kind}>
    <Glyph name={researchMarks[t.kind]} size={18} />
    <span>{t.kind}</span>
    {t.live && <small class="num">{t.live.completed.length}/{t.total}</small>}
  </h3>;
  return (
    <div class="rd-board" data-view={cards ? "cards" : "overview"} style={{ "--tracks": tracks.length }}>
      {foundation && <section class="rd-foundation" data-track="economy">
        <Age age={rules.tiers[0]!} v={v} />
        {foundation.choices.map(c => <Project key={c.id} choice={c} v={v} cards={cards} foundation />)}
      </section>}
      <div class="rd-columns">{tracks.map(heading)}</div>
      {ages.map(age => {
        const groups = tracks.map(t => ({ track: t, level: t.levels.find(l => l.level === age.tier) }));
        const choices = groups.flatMap(g => g.level?.choices ?? []);
        const ready = choices.filter(c => c.status === "Ready").length;
        const complete = choices.filter(c => c.status === "Complete").length;
        if (!choices.length) return null;
        return (
          <section class="rd-age" aria-label={age.name} key={age.tier}>
            <div class="rd-age__bar">
              <Age age={age} v={v} />
              <span class="rd-rule" />
              {frame && <small>{complete === choices.length ? "Complete" : ready ? `${ready} ready` : `${complete} of ${choices.length} complete`}</small>}
            </div>
            <div class="rd-lanes" style={{ "--projects": Math.max(...groups.map(g => g.level?.choices.length ?? 0)) }}>
              {groups.map(({ track, level }) => (
                <div class="rd-lane" role="group" aria-label={`${age.name} ${track.kind}`} key={track.kind} data-track={track.kind}>
                  {heading(track)}
                  {level?.choices.map(c => <Project v={v} key={c.id} choice={c} cards={cards} />)}
                </div>
              ))}
            </div>
          </section>
        );
      })}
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
        <Glyph name={researchMarks[node.track]} /><span class="label">{node.track} · {age?.name}</span>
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
      <p class="rd-lore">{researchLore[choice.id] ?? choice.effect}</p>
      <h4 class="label">Benefits</h4>
      <ResearchBenefits rows={researchBenefits(v.rules, v.frame, choice.id)} />
      <h4 class="label">Research cost</h4>
      <ResearchPrice v={v} choice={choice} labels />
    </div>
  );
}
