import type { WebClient } from "../olostep/client.js";
import { pMap } from "../util.js";
import { isBlocked, registrableDomain } from "./filter.js";

const TEMPLATES = [
  "best {q} tools",
  "{q} alternatives",
  "open-source {q}",
  "{q} startups",
  "top {q} companies",
  "{q} software",
  "{q} platforms comparison",
  "{q} API",
  "{q} for enterprise",
  "{q} vendors {year}",
  "{q} pricing",
  "new {q} startups {year}",
  "{q} market map",
  "{q} tools for developers",
  "{q} no-code tools",
  "{q} self-hosted",
  "{q} SaaS",
  "{q} free tools",
  "{q} landscape",
  "{q} competitors",
];

export function discoveryQueries(query: string, n: number): string[] {
  const year = String(new Date().getFullYear());
  return TEMPLATES.slice(0, n).map((t) => t.replace("{q}", query.trim()).replace("{year}", year));
}

const MD_LINK = /\]\((https?:\/\/[^\s)]+)\)/g;
const BARE_URL = /(?<![(\w])https?:\/\/[^\s)<>"'\]]+/g;

/** Outbound links from a list page's markdown (company names in listicles link to the company). */
export function linksFromMarkdown(md: string): string[] {
  const out = new Set<string>();
  for (const m of md.matchAll(MD_LINK)) out.add(m[1]);
  for (const m of md.matchAll(BARE_URL)) out.add(m[0]);
  return [...out];
}

const MD_ANCHOR = /\[([^\]\n]{2,80})\]\((https?:\/\/[^\s)]+)\)/g;

/** Outbound links with their anchor text (a listicle's anchor is usually the company name). */
export function anchorsFromMarkdown(md: string): { url: string; text: string }[] {
  const out = new Map<string, string>();
  for (const m of md.matchAll(MD_ANCHOR)) {
    const text = m[1].replace(/[*_`]/g, "").trim();
    if (text && !out.has(m[2])) out.set(m[2], text);
  }
  for (const u of linksFromMarkdown(md)) if (!out.has(u)) out.set(u, "");
  return [...out].map(([url, text]) => ({ url, text }));
}

export function looksLikeList(link: { url: string; title?: string | null }) {
  const t = `${link.title ?? ""} ${link.url}`.toLowerCase();
  return /(best|top[\s-]\d|top \w+ tools|alternatives|\bvs\b|comparison|compare|\blist\b|\d+\s+\w*\s*tools)/.test(t);
}

export interface RawLink {
  url: string;
  direct: boolean;
  /** Search result title or the list page's anchor text, used to screen out non-companies. */
  title?: string;
}

export interface DiscoverResult {
  raw: RawLink[];
  searchIds: string[];
  batchIds: string[];
  queries: string[];
  listPages: number;
}

/**
 * Step 1: run varied searches. Company sites in the results count directly;
 * list pages ("best X tools", directories) are scraped in one batch and mined for company links.
 */
export async function discover(
  web: WebClient,
  query: string,
  opts: { queries: number; queryList?: string[]; region?: string; maxListPages?: number; onProgress?: (msg: string, frac: number) => void },
): Promise<DiscoverResult> {
  const queries = opts.queryList?.length ? opts.queryList : discoveryQueries(query, opts.queries);
  const raw: RawLink[] = [];
  const searchIds: string[] = [];
  const listPages = new Map<string, string>(); // url -> url
  let done = 0;
  const failures: string[] = [];
  await pMap(queries, 10, async (q) => {
    try {
      const res = await web.search(q, { limit: 25, country: opts.region });
      searchIds.push(res.id);
      for (const link of res.links) {
        if (looksLikeList(link) || isBlocked(link.url)) {
          if (!listPages.has(link.url)) listPages.set(link.url, link.url);
        } else {
          raw.push({ url: link.url, direct: true, title: link.title ?? undefined });
        }
      }
    } catch (err) {
      // One failed search should not sink the map; the others usually cover the same ground.
      failures.push((err as Error).message);
      opts.onProgress?.(`search "${q}" failed, continuing`, done / queries.length);
    } finally {
      opts.onProgress?.(`searched "${q}"`, ++done / queries.length);
    }
  });

  if (failures.length === queries.length) throw new Error(`Every web search failed: ${failures[0]}`);

  // One list page per domain, at most maxListPages.
  const seen = new Set<string>();
  const pages: { id: string; url: string }[] = [];
  for (const url of listPages.keys()) {
    const d = registrableDomain(url);
    if (!d || seen.has(d)) continue;
    seen.add(d);
    pages.push({ id: `list${pages.length}`, url });
    if (pages.length >= (opts.maxListPages ?? 20)) break;
  }
  const batchIds: string[] = [];
  if (pages.length) {
    opts.onProgress?.(`reading ${pages.length} list pages`, 1);
    const { batchId, pages: content } = await web.batchScrape(pages, {
      country: opts.region,
      deadlineMs: 60_000,
      onProgress: (d, total) => opts.onProgress?.(`read ${d}/${total} list pages`, 1),
    });
    if (batchId) batchIds.push(batchId);
    for (const p of content.values()) {
      if (!p.markdown) continue;
      const own = registrableDomain(p.url);
      for (const a of anchorsFromMarkdown(p.markdown)) {
        if (registrableDomain(a.url) !== own) raw.push({ url: a.url, direct: false, title: a.text || undefined });
      }
    }
  }
  return { raw, searchIds, batchIds, queries, listPages: pages.length };
}
