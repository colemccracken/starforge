import { fmtInt } from "../lib/format";
import { installationStats, levelChange, productionChanges } from "../lib/technology";
import type { Body, Frame, GuideRules, Infra } from "../sim/contract";
import { Glyph, type GlyphName } from "./Glyph";

const statGlyphs: Partial<Record<string, GlyphName>> = {
  Common: "common", Volatiles: "volatiles", Rare: "rare",
  "Surface defence": "military_works", "Orbital defence": "defense_lattice",
  "Intercepts per salvo": "intercept", "Troop support": "ground_force",
};

/** The same next-level comparison beside Build and in the tree's local quote. */
export function UpgradeImpact({ body, infra, rules, strikes, research, compact }: {
  body: Body; infra: Infra; rules: GuideRules | null; strikes: boolean; research?: Frame["research"];
  compact?: boolean;
}) {
  const income = infra.kind === "mining_site";
  const changes = productionChanges(body, infra);
  if (!infra.effect && rules) {
    const u = rules.unlocks.find((u) => u.kind === "installation" && u.id === infra.kind);
    if (u?.kind === "installation") {
      for (const stat of installationStats(u, strikes ? rules.strike : null, body.kind, research, rules.unlocks)) {
        const change = levelChange(stat, Math.max(infra.level + 1, u.tier));
        if (change) changes.push(change);
      }
    }
  }
  if (!changes.length) return null;
  return (
    <div class="upgrade-impact">
      {income && <span title="Total world income per second">{compact ? "Income/s" : "Income / s"}</span>}
      {changes.map(({ name, before, after }) => {
        const icon = compact && (income || changes.length > 1) ? statGlyphs[name] : null;
        return (
          <span key={name} data-tip={icon ? name : undefined}>
            {icon ? <><Glyph name={icon} size={12} class={income ? `t-${icon}` : ""} /><span class="sr-only">{name}</span></> : name}
            {" "}<span class="num">{fmtInt(before)}{icon ? "→" : " → "}<strong class={after > before ? "t-success" : ""}>{fmtInt(after)}</strong></span>
          </span>
        );
      })}
    </div>
  );
}
