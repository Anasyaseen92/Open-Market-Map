import type { ClusterInput, ClusterResult, LlmProvider } from "../llm/provider.js";

/**
 * Step 5: categories + assignment with confidence. Any company the model skipped,
 * or put in a category it did not define, goes to the closest-named category with low confidence.
 */
export async function clusterCompanies(
  llm: LlmProvider,
  query: string,
  companies: ClusterInput[],
  fixed?: { name: string; description: string }[],
): Promise<ClusterResult> {
  const res = await llm.cluster(query, companies, fixed);
  const cats = fixed?.length ? fixed : dedupeCategories(res.categories);
  if (cats.length === 0) cats.push({ name: "Other", description: "Uncategorised companies." });
  const names = new Map(cats.map((c) => [c.name.toLowerCase(), c.name]));
  const assigned = new Map<string, { domain: string; category: string; confidence: number }>();
  for (const a of res.assignments) {
    const name = names.get(a.category.toLowerCase());
    if (!name) continue;
    assigned.set(a.domain, { domain: a.domain, category: name, confidence: clamp(a.confidence) });
  }
  let other: { name: string; description: string } | undefined;
  for (const c of companies) {
    if (assigned.has(c.domain)) continue;
    if (!other) {
      other = cats.find((x) => x.name.toLowerCase() === "other") ?? { name: "Other", description: "Companies that fit no category well." };
      if (!cats.includes(other)) cats.push(other);
    }
    assigned.set(c.domain, { domain: c.domain, category: other.name, confidence: 0.3 });
  }
  return { categories: cats, assignments: [...assigned.values()] };
}

function dedupeCategories(cats: { name: string; description: string }[]) {
  const seen = new Set<string>();
  return cats.filter((c) => {
    const k = c.name.trim().toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const clamp = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.5);
