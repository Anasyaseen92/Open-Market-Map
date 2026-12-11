import fs from "node:fs";
import YAML from "yaml";
import { z } from "zod";
import { OPEN_SOURCE_VALUES, PRICING_VALUES } from "../llm/provider.js";
import type { Company, MarketMap } from "../types.js";

/**
 * map.yaml is the editable source of truth: move companies between categories,
 * rename categories, delete or hand-add companies, then `render`.
 */
const CompanyYaml = z.object({
  name: z.string().min(1),
  domain: z.string().min(1),
  url: z.string().optional(),
  description: z.string().default(""),
  product_type: z.string().default(""),
  pricing: z.enum(PRICING_VALUES).catch("unknown").default("unknown"),
  audience: z.string().default(""),
  open_source: z.enum(OPEN_SOURCE_VALUES).catch("unknown").default("unknown"),
  confidence: z.number().min(0).max(1).default(1),
  sources: z
    .object({
      description: z.string().optional(),
      product_type: z.string().optional(),
      pricing: z.string().optional(),
      audience: z.string().optional(),
      open_source: z.string().optional(),
    })
    .default({}),
  pages: z.array(z.string()).default([]),
  unreadable: z.boolean().optional(),
  status: z.enum(["new", "missing"]).optional(),
});

const MapYaml = z.object({
  title: z.string(),
  query: z.string(),
  generated_at: z.string(),
  refreshed_at: z.string().optional(),
  theme: z.enum(["light", "dark"]).default("light"),
  categories: z.array(
    z.object({
      name: z.string().min(1),
      description: z.string().default(""),
      companies: z.array(CompanyYaml).nullable().default([]).transform((v) => v ?? []),
    }),
  ),
});

export function mapToYamlObject(m: MarketMap) {
  return {
    title: m.title,
    query: m.query,
    generated_at: m.generatedAt,
    ...(m.refreshedAt ? { refreshed_at: m.refreshedAt } : {}),
    theme: m.theme,
    categories: m.categories.map((c) => ({
      name: c.name,
      description: c.description,
      companies: c.companies.map((co) => ({
        name: co.name,
        domain: co.domain,
        url: co.url,
        description: co.description.value,
        product_type: co.productType.value,
        pricing: co.pricing.value,
        audience: co.audience.value,
        open_source: co.openSource.value,
        confidence: Math.round(co.confidence * 100) / 100,
        sources: {
          description: co.description.source,
          product_type: co.productType.source,
          pricing: co.pricing.source,
          audience: co.audience.source,
          open_source: co.openSource.source,
        },
        pages: co.sources,
        ...(co.unreadable ? { unreadable: true } : {}),
        ...(co.status ? { status: co.status } : {}),
      })),
    })),
  };
}

export function mapToYaml(m: MarketMap): string {
  const header =
    "# Open Market Map — edit freely, then run: open-market-map render <this file>\n" +
    "# Move a company by cutting its block into another category; rename categories in place.\n";
  return header + YAML.stringify(mapToYamlObject(m), { lineWidth: 0 });
}

export function parseMapObject(raw: unknown): MarketMap {
  const r = MapYaml.safeParse(raw);
  if (!r.success) {
    const msg = r.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`map.yaml is not valid: ${msg}`);
  }
  const y = r.data;
  return {
    title: y.title,
    query: y.query,
    generatedAt: y.generated_at,
    refreshedAt: y.refreshed_at,
    theme: y.theme,
    categories: y.categories.map((c) => ({
      name: c.name,
      description: c.description,
      companies: c.companies.map((co): Company => {
        const url = co.url ?? `https://${co.domain}`;
        const src = (k: keyof typeof co.sources) => co.sources[k] ?? url;
        return {
          name: co.name,
          domain: co.domain,
          url,
          description: { value: co.description, source: src("description") },
          productType: { value: co.product_type, source: src("product_type") },
          pricing: { value: co.pricing, source: src("pricing") },
          audience: { value: co.audience, source: src("audience") },
          openSource: { value: co.open_source, source: src("open_source") },
          confidence: co.confidence,
          sources: co.pages.length ? co.pages : [url],
          ...(co.unreadable ? { unreadable: true } : {}),
          ...(co.status ? { status: co.status } : {}),
        };
      }),
    })),
  };
}

export function readMapFile(file: string): MarketMap {
  return parseMapObject(YAML.parse(fs.readFileSync(file, "utf8")));
}
