import type { MarketMap } from "../types.js";

const COLUMNS = [
  "name", "url", "description", "category", "product_type", "pricing", "audience", "open_source", "confidence",
  "description_source", "pricing_source", "audience_source", "open_source_source", "sources",
];

function cell(v: unknown): string {
  const s = String(v ?? "");
  // Quote, and neutralise spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) || safe !== s ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function toCsv(m: MarketMap): string {
  const rows = [COLUMNS.join(",")];
  for (const cat of m.categories) {
    for (const c of cat.companies) {
      rows.push(
        [
          c.name, c.url, c.description.value, cat.name, c.productType.value, c.pricing.value, c.audience.value,
          c.openSource.value, c.confidence.toFixed(2), c.description.source, c.pricing.source, c.audience.source,
          c.openSource.source, c.sources.join(" "),
        ].map(cell).join(","),
      );
    }
  }
  return rows.join("\n") + "\n";
}
