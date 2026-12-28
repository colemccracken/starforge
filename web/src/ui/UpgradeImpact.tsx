import { fmtInt } from "../lib/format";
import { installationStats, levelChange, productionChanges } from "../lib/technology";
import type { Body, GuideRules, Infra } from "../sim/contract";

/** The same next-level comparison beside Build and in the tree's local quote. */
export function UpgradeImpact({ body, infra, rules, strikes }: {
  body: Body; infra: Infra; rules: GuideRules | null; strikes: boolean;
}) {
  const income = infra.kind === "harvest_platform" || infra.kind === "mining_site";
  const changes = productionChanges(body, infra);
  if (!infra.effect && rules) {
    const u = rules.unlocks.find((u) => u.kind === "installation" && u.id === infra.kind);
    if (u?.kind === "installation") {
      for (const stat of installationStats(u, strikes ? rules.strike : null, body.kind)) {
        const change = levelChange(stat, infra.level + 1);
        if (change) changes.push(change);
      }
    }
  }
  if (!changes.length) return null;
  return (
    <div class="upgrade-impact">
      {income && <span title="Total world income per tick">Income / tick</span>}
      {changes.map(({ name, before, after }) => (
        <span key={name}>{name} <span class="num">{fmtInt(before)} → <strong class={after > before ? "t-success" : ""}>{fmtInt(after)}</strong></span></span>
      ))}
    </div>
  );
}
