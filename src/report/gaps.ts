import type { MarketMap } from "../types.js";

export interface GapStats {
  name: string;
  count: number;
  share: number;
  openSource: number;
  free: number;
  enterprise: number;
  lowConfidence: number;
  label: "crowded" | "thin" | "empty" | "balanced";
}

export function gapStats(m: MarketMap): GapStats[] {
  const total = m.categories.reduce((n, c) => n + c.companies.length, 0) || 1;
  const nonEmpty = m.categories.filter((c) => c.companies.length > 0);
  const mean = total / Math.max(nonEmpty.length, 1);
  return m.categories
    .map((c): GapStats => {
      const n = c.companies.length;
      return {
        name: c.name,
        count: n,
        share: n / total,
        openSource: c.companies.filter((x) => x.openSource.value === "yes" || x.openSource.value === "partial" || x.pricing.value === "open-source").length,
        free: c.companies.filter((x) => x.pricing.value === "free" || x.pricing.value === "freemium" || x.pricing.value === "open-source").length,
        enterprise: c.companies.filter((x) => x.pricing.value === "contact-sales").length,
        lowConfidence: c.companies.filter((x) => x.confidence < 0.6).length,
        label: n === 0 ? "empty" : n >= Math.max(mean * 1.5, 8) ? "crowded" : n <= Math.max(2, mean * 0.4) ? "thin" : "balanced",
      };
    })
    .sort((a, b) => b.count - a.count);
}

/** gaps.md: crowded vs thin/empty categories and plain positioning notes. */
export function gapsReport(m: MarketMap): string {
  const stats = gapStats(m);
  const total = stats.reduce((n, s) => n + s.count, 0);
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const lines: string[] = [];
  lines.push(`# Gap analysis: ${m.title}`, "");
  lines.push(`${total} companies in ${stats.filter((s) => s.count).length} categories. Generated ${m.generatedAt.slice(0, 10)} from the live web.`, "");
  lines.push("| Category | Companies | Share | Open source | Free / freemium | Contact sales | Low confidence |");
  lines.push("|---|---:|---:|---:|---:|---:|---:|");
  for (const s of stats) lines.push(`| ${s.name} | ${s.count} | ${pct(s.share)} | ${s.openSource} | ${s.free} | ${s.enterprise} | ${s.lowConfidence} |`);
  lines.push("");

  const crowded = stats.filter((s) => s.label === "crowded");
  const thin = stats.filter((s) => s.label === "thin" || s.label === "empty");
  lines.push("## Crowded categories", "");
  lines.push(crowded.length ? crowded.map((s) => `- **${s.name}** — ${s.count} companies (${pct(s.share)} of the map). Differentiation is hard here; expect price and feature competition.`).join("\n") : "- None stands out: companies are spread fairly evenly.");
  lines.push("", "## Thin or empty categories", "");
  lines.push(thin.length ? thin.map((s) => `- **${s.name}** — ${s.count === 0 ? "no companies found" : `only ${s.count}`}. A possible opening, or a category the search missed: check by hand.`).join("\n") : "- None: every category has several players.");

  const notes: string[] = [];
  for (const s of stats) {
    if (s.count >= 4 && s.openSource === 0) notes.push(`- No open-source option in **${s.name}** (${s.count} companies).`);
    if (s.count >= 4 && s.free === 0) notes.push(`- No free or freemium entry point in **${s.name}**.`);
    if (s.count >= 4 && s.enterprise / s.count >= 0.6) notes.push(`- **${s.name}** is mostly sales-led (${s.enterprise}/${s.count} say "contact sales"): room for a self-serve product.`);
    if (s.count >= 3 && s.lowConfidence / s.count >= 0.5) notes.push(`- **${s.name}** has many low-confidence placements; the category may be too broad or overlap another.`);
  }
  const unreadable = m.categories.flatMap((c) => c.companies).filter((c) => c.unreadable);
  if (unreadable.length) notes.push(`- ${unreadable.length} companies could not be read (blocked or JavaScript-only sites); their facts are incomplete.`);
  lines.push("", "## Positioning notes", "", notes.length ? notes.join("\n") : "- Nothing unusual found in pricing or open-source mix.");
  lines.push("", "_Every fact in companies.csv links to the page it came from. Check before you quote it._", "");
  return lines.join("\n");
}
