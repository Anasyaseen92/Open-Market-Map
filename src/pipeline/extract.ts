import type { CompanyPages, Extracted, LlmProvider } from "../llm/provider.js";
import { NoModelError } from "../llm/client.js";
import { chunk, pMap } from "../util.js";

/** Step 4: structured facts per company, 5 companies per LLM call, 12 calls in flight. */
export async function extractFacts(
  llm: LlmProvider,
  query: string,
  companies: CompanyPages[],
  opts: { onProgress?: (msg: string, frac: number) => void } = {},
): Promise<{ facts: Extracted[]; failed: string[] }> {
  const groups = chunk(companies, 5);
  const failed: string[] = [];
  let done = 0;
  let companiesDone = 0;
  const results = await pMap(groups, 12, async (group) => {
    try {
      const out = await llm.extract(query, group);
      const allowed = new Map(group.map((c) => [c.domain, c]));
      // Keep only entries for companies we sent, and only sources that are real pages we read.
      return out
        .filter((e) => allowed.has(e.domain))
        .map((e) => fixSources(e, allowed.get(e.domain)!));
    } catch (err) {
      if (err instanceof NoModelError) throw err;
      // One bad group should not sink the whole map.
      failed.push(...group.map((g) => g.domain));
      opts.onProgress?.(`extraction failed for ${group.length} companies: ${(err as Error).message}`, done / groups.length);
      return [];
    } finally {
      companiesDone += group.length;
      opts.onProgress?.(`extracted ${companiesDone}/${companies.length}`, ++done / groups.length);
    }
  });
  return { facts: results.flat(), failed };
}

function fixSources(e: Extracted, c: CompanyPages): Extracted {
  const urls = new Set(c.pages.map((p) => p.url));
  const fix = <T>(f: { value: T; source: string }) => ({ value: f.value, source: urls.has(f.source) ? f.source : c.url });
  return {
    ...e,
    description: fix(e.description),
    productType: fix(e.productType),
    pricing: fix(e.pricing),
    audience: fix(e.audience),
    openSource: fix(e.openSource),
  };
}
