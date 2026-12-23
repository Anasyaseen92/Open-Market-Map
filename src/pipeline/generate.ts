import fs from "node:fs";
import path from "node:path";
import { slugify, type Config } from "../config.js";
import { readMapFile } from "../io/mapfile.js";
import { NoModelError } from "../llm/client.js";
import type { Extracted, LlmProvider } from "../llm/provider.js";
import type { WebClient } from "../olostep/client.js";
import { writeOutputs, type WrittenFiles } from "../output.js";
import type { Category, Company, MarketMap, ProgressFn, RunInfo } from "../types.js";
import { timed } from "../util.js";
import { clusterCompanies } from "./cluster.js";
import { discover } from "./discover.js";
import { extractFacts } from "./extract.js";
import { dedupeAndFilter, type Candidate } from "./filter.js";
import { readCompanies } from "./read.js";
import { Tracer } from "./trace.js";

export interface Deps {
  web: WebClient;
  llm: LlmProvider;
}

export interface GenerateResult extends WrittenFiles {
  map: MarketMap;
  run: RunInfo;
}

const noop: ProgressFn = () => {};

function newRun(query: string, deps: Deps, fake: boolean): RunInfo {
  return {
    query,
    startedAt: new Date().toISOString(),
    timingsMs: {},
    olostep: { credits: 0, searches: [], batches: [], maps: 0 },
    llm: { model: deps.llm.model, inputTokens: 0, outputTokens: 0, calls: 0 },
    counts: {},
    ...(fake ? { fake: true } : {}),
  };
}

function finishRun(run: RunInfo, deps: Deps, t0: number) {
  run.finishedAt = new Date().toISOString();
  run.timingsMs.total = Date.now() - t0;
  run.olostep.credits = deps.web.credits;
  run.llm.model = deps.llm.model;
  run.llm.inputTokens = Math.round(deps.llm.usage.inputTokens);
  run.llm.outputTokens = Math.round(deps.llm.usage.outputTokens);
  run.llm.calls = deps.llm.usage.calls;
}

export function mapDir(cfg: Pick<Config, "outDir" | "query">) {
  return path.resolve(cfg.outDir, slugify(cfg.query));
}

function toCompany(e: Extracted, url: string, pages: string[]): Company {
  return {
    name: e.name.trim() || e.domain,
    domain: e.domain,
    url,
    description: e.description,
    productType: e.productType,
    pricing: e.pricing,
    audience: e.audience,
    openSource: e.openSource,
    confidence: 1,
    sources: pages,
  };
}

function unreadableCompany(c: { domain: string; url: string }): Company {
  const name = c.domain.split(".")[0];
  const unknown = { value: "", source: c.url };
  return {
    name: name.charAt(0).toUpperCase() + name.slice(1),
    domain: c.domain,
    url: c.url,
    description: { value: "Site could not be read (blocked or JavaScript-only).", source: c.url },
    productType: unknown,
    pricing: { value: "unknown", source: c.url },
    audience: unknown,
    openSource: { value: "unknown", source: c.url },
    confidence: 0.3,
    sources: [c.url],
    unreadable: true,
  };
}

function buildCategories(
  companies: Company[],
  cluster: { categories: { name: string; description: string }[]; assignments: { domain: string; category: string; confidence: number }[] },
  keepEmpty: boolean,
): Category[] {
  const byDomain = new Map(cluster.assignments.map((a) => [a.domain, a]));
  const cats: Category[] = cluster.categories.map((c) => ({ name: c.name, description: c.description, companies: [] }));
  const byName = new Map(cats.map((c) => [c.name, c]));
  for (const co of companies) {
    const a = byDomain.get(co.domain);
    const cat = (a && byName.get(a.category)) ?? cats[cats.length - 1];
    co.confidence = a?.confidence ?? 0.3;
    cat.companies.push(co);
  }
  for (const c of cats) c.companies.sort((a, b) => b.confidence - a.confidence || a.name.localeCompare(b.name));
  return keepEmpty ? cats : cats.filter((c) => c.companies.length > 0);
}

function titleFor(query: string) {
  const q = query.trim();
  return `${q.charAt(0).toUpperCase()}${q.slice(1)} market map`;
}

/**
 * One quick LLM call on domain names and titles drops blogs, directories and publishers before
 * any page is scraped: most of the run's time and credits otherwise go to sites that are not companies.
 * If the call fails, or keeps almost nothing, every candidate is kept.
 */
async function screenCandidates(deps: Deps, query: string, pool: Candidate[], T: Record<string, number>): Promise<Candidate[]> {
  if (pool.length <= 8) return pool;
  try {
    const keep = await timed(T, "screen", () => deps.llm.screen(query, pool.map((c) => ({ domain: c.domain, hint: c.hint }))));
    const set = new Set(keep.map((d) => d.trim().toLowerCase()));
    const kept = pool.filter((c) => set.has(c.domain));
    return kept.length >= Math.min(5, pool.length) ? kept : pool;
  } catch (err) {
    // No AI at all: stop now, before credits go on reading sites nobody can sort.
    if (err instanceof NoModelError) throw err;
    return pool;
  }
}

/** The full six-step pipeline: discover, filter, read, extract, cluster, render. */
export async function generate(cfg: Config, rawDeps: Deps, onProgress: ProgressFn = noop): Promise<GenerateResult> {
  const t0 = Date.now();
  const run = newRun(cfg.query, rawDeps, cfg.fake);
  const T = run.timingsMs;
  const dir = mapDir(cfg);
  // Same clients, wrapped to record which API calls each step makes.
  const tracer = new Tracer(rawDeps);
  const deps: Deps = { web: tracer.web, llm: tracer.llm };

  // 1. Discover
  tracer.enter("discover");
  onProgress({ step: "discover", message: `Running ${cfg.queries} searches for "${cfg.query}"`, progress: 0 });
  const found = await timed(T, "discover", () =>
    discover(deps.web, cfg.query, {
      queries: cfg.queries,
      region: cfg.region,
      onProgress: (msg, f) => onProgress({ step: "discover", message: msg, progress: 0.2 * f }),
    }),
  );
  run.olostep.searches.push(...found.searchIds);
  run.olostep.batches.push(...found.batchIds);
  run.counts.rawUrls = found.raw.length;
  run.counts.listPages = found.listPages;

  // 2. Deduplicate and filter
  const candidates = dedupeAndFilter(found.raw);
  run.counts.candidates = candidates.length;
  if (candidates.length === 0) throw new Error(`No candidate companies found for "${cfg.query}". Try a broader phrase.`);
  const pool = candidates.slice(0, Math.min(300, Math.ceil(cfg.max * 2.5)));
  onProgress({ step: "filter", message: `${candidates.length} candidate domains; screening the top ${pool.length}`, progress: 0.2 });
  tracer.enter("screen");
  const screened = await screenCandidates(deps, cfg.query, pool, T);
  run.counts.screenedOut = pool.length - screened.length;
  const targets = screened.slice(0, Math.ceil(cfg.max * 1.25));
  onProgress({
    step: "filter",
    message: `kept ${screened.length} likely companies (dropped ${pool.length - screened.length} blogs, directories and other sites); reading ${targets.length}`,
    progress: 0.22,
  });

  // 3. Read
  tracer.enter("read");
  const read = await timed(T, "read", () =>
    readCompanies(deps.web, targets, {
      keyPages: cfg.keyPages,
      region: cfg.region,
      cacheDir: path.resolve(cfg.outDir, ".cache", "pages"),
      onProgress: (msg, f) => onProgress({ step: "read", message: msg, progress: 0.22 + 0.38 * f }),
    }),
  );
  run.olostep.batches.push(...read.batchIds);
  run.olostep.maps += read.mapCalls;
  run.counts.read = read.companies.length;
  run.counts.unreadable = read.unreadable.length;
  run.counts.cacheHits = read.cacheHits;

  // 4. Extract
  tracer.enter("extract");
  onProgress({ step: "extract", message: `Extracting facts for ${read.companies.length} companies with ${deps.llm.model}`, progress: 0.6 });
  const ex = await timed(T, "extract", () =>
    extractFacts(deps.llm, cfg.query, read.companies, {
      onProgress: (msg, f) => onProgress({ step: "extract", message: msg, progress: 0.6 + 0.25 * f }),
    }),
  );
  const rank = new Map(candidates.map((c, i) => [c.domain, i]));
  const pagesBy = new Map(read.companies.map((c) => [c.domain, c]));
  const relevant = ex.facts.filter((f) => f.relevant).sort((a, b) => (rank.get(a.domain) ?? 1e9) - (rank.get(b.domain) ?? 1e9));
  run.counts.irrelevant = ex.facts.length - relevant.length;
  run.counts.extractionFailed = ex.failed.length;
  let companies = relevant.slice(0, cfg.max).map((e) => {
    const p = pagesBy.get(e.domain)!;
    return toCompany(e, p.url, p.pages.map((x) => x.url));
  });
  // Unreadable sites mentioned by several sources are probably real: keep them, marked.
  const room = cfg.max - companies.length;
  if (room > 0) {
    const cand = new Map<string, Candidate>(candidates.map((c) => [c.domain, c]));
    const extras = read.unreadable.filter((u) => (cand.get(u.domain)?.mentions ?? 0) >= 2).slice(0, Math.min(room, 15));
    companies = companies.concat(extras.map(unreadableCompany));
  }
  if (companies.length === 0) throw new Error("No relevant companies were found after reading the sites. Try a broader phrase.");

  // 5. Cluster
  tracer.enter("cluster");
  onProgress({ step: "cluster", message: `Clustering ${companies.length} companies into categories`, progress: 0.86 });
  const fixed = cfg.categories === "auto" ? undefined : cfg.categories.map((n) => ({ name: n, description: "" }));
  const cl = await timed(T, "cluster", () =>
    clusterCompanies(
      deps.llm,
      cfg.query,
      companies.map((c) => ({ domain: c.domain, name: c.name, description: c.description.value, productType: c.productType.value })),
      fixed,
    ),
  );
  const map: MarketMap = {
    title: titleFor(cfg.query),
    query: cfg.query,
    generatedAt: new Date().toISOString(),
    theme: cfg.theme,
    categories: buildCategories(companies, cl, !!fixed),
  };
  run.counts.companies = companies.length;
  run.counts.categories = map.categories.length;

  // 6. Render and analyse
  onProgress({ step: "render", message: "Rendering poster, CSV and gap report", progress: 0.94 });
  tracer.enter("render");
  finishRun(run, deps, t0);
  const traceConfig = {
    query: cfg.query,
    queries: found.queries,
    max: cfg.max,
    ...(cfg.region ? { region: cfg.region } : {}),
    keyPages: cfg.keyPages,
    model: deps.llm.model,
  };
  run.trace = tracer.result(traceConfig, T);
  const written = await timed(T, "render", async () => writeOutputs(dir, map, { run }));
  // Final timings include rendering.
  run.trace = tracer.result(traceConfig, T);
  run.timingsMs.total = Date.now() - t0;
  run.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(dir, "run.json"), JSON.stringify(run, null, 2) + "\n");
  onProgress({ step: "done", message: `Map ready: ${companies.length} companies in ${map.categories.length} categories`, progress: 1 });
  return { ...written, map, run };
}

/** Re-render from an edited map.yaml: no web or LLM calls. */
export function renderFromYaml(file: string, overrides: { theme?: "light" | "dark" } = {}): WrittenFiles & { map: MarketMap } {
  const map = readMapFile(file);
  if (overrides.theme) map.theme = overrides.theme;
  const written = writeOutputs(path.dirname(path.resolve(file)), map, { writeYaml: !!overrides.theme });
  return { ...written, map };
}

/**
 * Refresh an existing map: search again, add new companies to the existing categories,
 * and flag companies whose sites no longer load as "missing".
 */
export async function refresh(dir: string, cfg: Config, deps: Deps, onProgress: ProgressFn = noop): Promise<GenerateResult> {
  const t0 = Date.now();
  const file = path.join(dir, "map.yaml");
  if (!fs.existsSync(file)) throw new Error(`No map.yaml in ${dir}`);
  const map = readMapFile(file);
  const run = newRun(map.query, deps, cfg.fake);
  const T = run.timingsMs;
  for (const c of map.categories) for (const co of c.companies) delete co.status;
  const existing = new Map(map.categories.flatMap((c) => c.companies.map((co) => [co.domain, co] as const)));

  onProgress({ step: "discover", message: `Searching again for "${map.query}"`, progress: 0 });
  const found = await timed(T, "discover", () =>
    discover(deps.web, map.query, { queries: cfg.queries, region: cfg.region, onProgress: (m, f) => onProgress({ step: "discover", message: m, progress: 0.25 * f }) }),
  );
  run.olostep.searches.push(...found.searchIds);
  run.olostep.batches.push(...found.batchIds);
  const total = [...existing.keys()].length;
  const freshPool = dedupeAndFilter(found.raw, new Set(existing.keys())).slice(0, Math.max(20, Math.ceil(total * 0.6)));
  const fresh = (await screenCandidates(deps, map.query, freshPool, T)).slice(0, Math.max(10, Math.ceil(total * 0.3)));
  onProgress({ step: "filter", message: `${fresh.length} new candidate domains`, progress: 0.3 });

  // Re-read every existing homepage (no cache) plus the new candidates.
  const targets = [...[...existing.values()].map((c) => ({ domain: c.domain, url: c.url })), ...fresh];
  const read = await timed(T, "read", () =>
    readCompanies(deps.web, targets, {
      keyPages: false,
      region: cfg.region,
      onProgress: (m, f) => onProgress({ step: "read", message: m, progress: 0.3 + 0.35 * f }),
    }),
  );
  run.olostep.batches.push(...read.batchIds);
  const unreadable = new Set(read.unreadable.map((u) => u.domain));
  let missing = 0;
  for (const co of existing.values()) {
    if (unreadable.has(co.domain)) {
      co.status = "missing";
      missing++;
    }
  }

  const newPages = read.companies.filter((c) => !existing.has(c.domain));
  const ex = await timed(T, "extract", () =>
    extractFacts(deps.llm, map.query, newPages, { onProgress: (m, f) => onProgress({ step: "extract", message: m, progress: 0.65 + 0.2 * f }) }),
  );
  const added = ex.facts.filter((f) => f.relevant).map((e) => {
    const p = newPages.find((x) => x.domain === e.domain)!;
    const co = toCompany(e, p.url, p.pages.map((x) => x.url));
    co.status = "new";
    return co;
  });
  if (added.length) {
    onProgress({ step: "cluster", message: `Placing ${added.length} new companies in existing categories`, progress: 0.88 });
    const cl = await timed(T, "cluster", () =>
      clusterCompanies(
        deps.llm,
        map.query,
        added.map((c) => ({ domain: c.domain, name: c.name, description: c.description.value, productType: c.productType.value })),
        map.categories.map((c) => ({ name: c.name, description: c.description })),
      ),
    );
    const byName = new Map(map.categories.map((c) => [c.name, c]));
    for (const co of added) {
      const a = cl.assignments.find((x) => x.domain === co.domain);
      co.confidence = a?.confidence ?? 0.3;
      let cat = a ? byName.get(a.category) : undefined;
      if (!cat) {
        const name = a?.category ?? "Other";
        cat = { name, description: "", companies: [] };
        map.categories.push(cat);
        byName.set(name, cat);
      }
      cat.companies.push(co);
    }
  }
  map.refreshedAt = new Date().toISOString();
  run.counts = { existing: total, added: added.length, missing, candidates: fresh.length };
  finishRun(run, deps, t0);
  const written = await timed(T, "render", async () => writeOutputs(dir, map, { run }));
  run.timingsMs.total = Date.now() - t0;
  run.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(dir, "run.json"), JSON.stringify(run, null, 2) + "\n");
  onProgress({ step: "done", message: `Refreshed: ${added.length} new, ${missing} missing`, progress: 1 });
  return { ...written, map, run };
}
