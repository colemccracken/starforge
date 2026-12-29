import type { ResearchBenefit } from "../lib/researchBenefits";
import { Glyph } from "./Glyph";
import "../styles/researchBenefits.css";

/** The same numerical comparison in catalog cards, the inspector and the live drawer. */
export function ResearchBenefits({ rows, compact = false }: { rows: ResearchBenefit[]; compact?: boolean }) {
  return (
    <span class={`benefit-list${compact ? " benefit-list--compact" : ""}`}>
      {rows.map(({ label, icon, before, after, note }) => (
        <span key={label} class="benefit" title={compact ? note : undefined}>
          <span class="benefit__label"><Glyph name={icon} size={compact ? 13 : 16} />{label}</span>
          <span class="benefit__change num">
            {before !== undefined && <><span>{before}</span><span class="benefit__arrow">→</span></>}
            <strong data-unchanged={before === after}>{after}</strong>
          </span>
          {!compact && note && <small>{note}</small>}
        </span>
      ))}
    </span>
  );
}
