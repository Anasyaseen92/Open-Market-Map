import { z } from "zod";

export const PRICING_VALUES = ["free", "freemium", "paid", "usage-based", "contact-sales", "open-source", "unknown"] as const;
export const OPEN_SOURCE_VALUES = ["yes", "partial", "no", "unknown"] as const;

const sourced = <T extends z.ZodTypeAny>(value: T) =>
  z.object({
    value,
    source: z.string().describe("URL of the page (from those given) that supports this value"),
  });

export const ExtractedSchema = z.object({
  domain: z.string(),
  name: z.string().describe("Company or product name as written on its site"),
  relevant: z
    .boolean()
    .describe("true only if this is a company/product that itself offers something in the requested category (not a blog, directory, media site or unrelated business)"),
  description: sourced(z.string().describe("One plain sentence, max 20 words, saying what it does")),
  productType: sourced(z.string().describe("2-4 words, e.g. 'scraping API', 'browser extension'")),
  pricing: sourced(z.enum(PRICING_VALUES)),
  audience: sourced(z.string().describe("Main target customer in 1-4 words")),
  openSource: sourced(z.enum(OPEN_SOURCE_VALUES)),
});
export type Extracted = z.infer<typeof ExtractedSchema>;

export const ExtractBatchSchema = z.object({ companies: z.array(ExtractedSchema) });

export const ClusterSchema = z.object({
  categories: z.array(z.object({ name: z.string(), description: z.string() })),
  assignments: z.array(
    z.object({
      domain: z.string(),
      category: z.string(),
      confidence: z.number().describe("0 to 1"),
    }),
  ),
});
export type ClusterResult = z.infer<typeof ClusterSchema>;

export const ScreenSchema = z.object({
  keep: z.array(z.string()).describe("Domains, copied exactly, that are likely companies or products offering something in the market"),
});

export const PlaceSchema = z.object({
  category: z.string().describe("One category name from the map, copied exactly"),
  confidence: z.number().describe("0 to 1"),
  reason: z.string().describe("One sentence, max 25 words: why the company belongs in that category"),
  competitors: z
    .array(z.object({ domain: z.string(), why: z.string().describe("Max 12 words: what the two companies have in common") }))
    .describe("Up to 5 companies from the map that compete most directly, closest first"),
});
export type PlaceResult = z.infer<typeof PlaceSchema>;

/** One company to place on a finished map, with the map it goes on. */
export interface PlaceInput {
  categories: { name: string; description: string }[];
  companies: { domain: string; name: string; category: string; productType: string; audience: string; description: string }[];
  company: { domain: string; name: string; description: string; productType: string; pricing: string; audience: string; openSource: string };
}

export const ProfileSchema = z.object({
  name: z.string().describe("Company or product name as written on its site"),
  description: z.string().describe("One plain sentence, max 20 words, saying what it does"),
  market: z.string().describe("The market as 2-5 words a buyer would search for, e.g. 'AI web scraping', 'feature flag platforms'"),
});
export type Profile = z.infer<typeof ProfileSchema>;

export const CompareSchema = z.object({
  summary: z.string().describe("2-3 plain sentences: where the company stands against these competitors. Address it as 'you'."),
  capabilities: z
    .array(
      z.object({
        name: z.string().describe("2-5 words: a capability buyers in this market compare on, e.g. 'AI data extraction', 'SOC 2 compliance'"),
        ai: z.boolean().describe("true if the capability uses AI, LLMs, machine learning or AI agents"),
        you: z.object({
          has: z.boolean().describe("true only if the company's own pages show it"),
          source: z.string().describe("URL of the company's page that shows it; empty when has is false"),
        }),
        competitors: z
          .array(z.object({ domain: z.string(), source: z.string().describe("URL of that competitor's page that shows it") }))
          .describe("Every competitor whose own pages show this capability"),
      }),
    )
    .describe("8 to 14 capabilities, including every AI capability any of these companies shows"),
  improvements: z
    .array(
      z.object({
        capability: z.string().describe("Name of the capability this is about, copied exactly from the list above"),
        title: z.string().describe("What to do, imperative, max 10 words"),
        why: z.string().describe("One sentence on what competitors do that makes this matter"),
        steps: z.array(z.string()).describe("2-3 concrete first steps"),
        impact: z.enum(["high", "medium", "low"]),
        effort: z.enum(["small", "medium", "large"]),
      }),
    )
    .describe("3 to 6 improvements for the company, most valuable first, on capabilities where competitors are ahead, AI first"),
});
export type CompareResult = z.infer<typeof CompareSchema>;

export const VerifySchema = z.object({
  results: z.array(
    z.object({
      capability: z.string().describe("The capability, copied exactly"),
      shown: z.boolean().describe("true only if the page shows the company offers this capability"),
      quote: z.string().describe("Up to 20 words copied from the page as evidence; empty when shown is false"),
    }),
  ),
});
export type VerifyResult = z.infer<typeof VerifySchema>;

export interface ScreenInput {
  domain: string;
  hint?: string;
}

export interface CompanyPages {
  domain: string;
  url: string;
  pages: { url: string; markdown: string }[];
}

export interface ClusterInput {
  domain: string;
  name: string;
  description: string;
  productType: string;
}

export interface LlmProvider {
  readonly model: string;
  readonly usage: { inputTokens: number; outputTokens: number; calls: number };
  /** Cheap pre-check on domain names and titles: which candidates are likely vendors in the market. */
  screen(query: string, candidates: ScreenInput[]): Promise<string[]>;
  extract(query: string, companies: CompanyPages[]): Promise<Extracted[]>;
  cluster(query: string, companies: ClusterInput[], fixedCategories?: { name: string; description: string }[]): Promise<ClusterResult>;
  /** "Where do I fit?": the best category for one new company and its closest competitors on the map. */
  place(query: string, input: PlaceInput): Promise<PlaceResult>;
  /** "Check my company": name the company and its market from its own pages. */
  profile(company: CompanyPages): Promise<Profile>;
  /** "Check my company": capabilities compared across the company and its competitors, with improvements. */
  compare(market: string, you: CompanyPages, competitors: CompanyPages[]): Promise<CompareResult>;
  /** "Check my company": before a gap is reported, does this page of the company's own site show it after all? */
  verify(company: string, items: { capability: string; url: string; markdown: string }[]): Promise<VerifyResult>;
}
