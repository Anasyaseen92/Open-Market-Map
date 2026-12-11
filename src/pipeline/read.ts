import fs from "node:fs";
import path from "node:path";
import type { WebClient } from "../olostep/client.js";
import type { CompanyPages } from "../llm/provider.js";
import { registrableDomain } from "./filter.js";

const CACHE_TTL_MS = 7 * 24 * 3600_000;

export interface ReadResult {
  companies: CompanyPages[];
  unreadable: { domain: string; url: string; error: string }[];
  batchIds: string[];
  mapCalls: number;
  cacheHits: number;
}

/** Picks the pricing and about pages from a site's URL list. */
export function pickKeyPages(urls: string[], domain: string): string[] {
  const same = urls.filter((u) => registrableDomain(u) === domain);
  const pricing = same.find((u) => /\/(pricing|plans)(\/|$|\?)/i.test(u));
  const about = same.find((u) => /\/(about|about-us|company)(\/|$|\?)/i.test(u));
  return [pricing, about].filter((u): u is string => !!u);
}

/** Every link on a page, relative links resolved against the page URL. */
export function pageLinks(md: string, base: string): string[] {
  const out = new Set<string>();
  for (const m of md.matchAll(/\]\(\s*<?([^\s)>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    try {
      const u = new URL(m[1], base);
      if (u.protocol === "http:" || u.protocol === "https:") out.add(u.href);
    } catch {
      /* not a URL */
    }
  }
  return [...out];
}

/** Time budgets: a few slow sites must not hold up the whole map. */
const HOME_BUDGET_MS = 150_000;
const KEY_PAGE_BUDGET_MS = 60_000;

/**
 * Step 3: read each company. Homepages are scraped in parallel; pricing and about pages are
 * found in the homepage's own links (no extra Map calls) and scraped in a second, shorter round.
 * Pages are cached on disk for a week so re-runs are free.
 */
export async function readCompanies(
  web: WebClient,
  targets: { domain: string; url: string }[],
  opts: {
    keyPages: boolean;
    region?: string;
    cacheDir?: string;
    /** Which linked pages to read after the homepage; pricing and about by default. */
    pickPages?: (urls: string[], domain: string) => string[];
    onProgress?: (msg: string, frac: number) => void;
  },
): Promise<ReadResult> {
  const cached = new Map<string, CompanyPages>();
  if (opts.cacheDir) {
    for (const t of targets) {
      const f = path.join(opts.cacheDir, `${t.domain}.json`);
      try {
        const stat = fs.statSync(f);
        if (Date.now() - stat.mtimeMs < CACHE_TTL_MS) cached.set(t.domain, JSON.parse(fs.readFileSync(f, "utf8")));
      } catch {
        /* not cached */
      }
    }
  }
  const todo = targets.filter((t) => !cached.has(t.domain));
  const batchIds: string[] = [];
  const unreadable: ReadResult["unreadable"] = [];
  const companies: CompanyPages[] = [];
  const homeShare = opts.keyPages ? 0.75 : 1;

  if (todo.length) {
    // Round 1: homepages.
    opts.onProgress?.(`reading ${todo.length} homepages`, 0);
    const home = await web.batchScrape(
      todo.map((t) => ({ id: t.domain, url: t.url })),
      {
        country: opts.region,
        deadlineMs: HOME_BUDGET_MS,
        onProgress: (d, total) => opts.onProgress?.(`read ${d}/${total} homepages`, homeShare * (d / Math.max(total, 1))),
      },
    );
    if (home.batchId) batchIds.push(home.batchId);
    const readable: CompanyPages[] = [];
    for (const t of todo) {
      const page = home.pages.get(t.domain);
      if (!page?.markdown || page.markdown.trim().length < 40) {
        unreadable.push({ domain: t.domain, url: t.url, error: page?.error ?? "empty page" });
        continue;
      }
      readable.push({ domain: t.domain, url: t.url, pages: [{ url: page.url, markdown: page.markdown }] });
    }

    // Round 2: pricing and about pages linked from each homepage.
    if (opts.keyPages && readable.length) {
      const items: { id: string; url: string }[] = [];
      for (const c of readable) {
        (opts.pickPages ?? pickKeyPages)(pageLinks(c.pages[0].markdown, c.url), c.domain).forEach((u, i) => items.push({ id: `${c.domain}|${i}`, url: u }));
      }
      if (items.length) {
        opts.onProgress?.(`reading ${items.length} ${opts.pickPages ? "linked" : "pricing and about"} pages`, homeShare);
        const extra = await web.batchScrape(items, {
          country: opts.region,
          deadlineMs: KEY_PAGE_BUDGET_MS,
          onProgress: (d, total) =>
            opts.onProgress?.(`read ${d}/${total} ${opts.pickPages ? "linked" : "pricing and about"} pages`, homeShare + (1 - homeShare) * (d / Math.max(total, 1))),
        });
        if (extra.batchId) batchIds.push(extra.batchId);
        const byDomain = new Map(readable.map((c) => [c.domain, c]));
        for (const it of items) {
          const p = extra.pages.get(it.id);
          if (p?.markdown && p.markdown.trim().length >= 40) byDomain.get(it.id.slice(0, it.id.lastIndexOf("|")))!.pages.push({ url: p.url, markdown: p.markdown });
        }
      }
    }

    for (const cp of readable) {
      companies.push(cp);
      if (opts.cacheDir) {
        fs.mkdirSync(opts.cacheDir, { recursive: true });
        fs.writeFileSync(path.join(opts.cacheDir, `${cp.domain}.json`), JSON.stringify(cp));
      }
    }
  }
  // Keep the caller's order.
  const order = new Map(targets.map((t, i) => [t.domain, i]));
  const all = [...companies, ...cached.values()].sort((a, b) => (order.get(a.domain) ?? 0) - (order.get(b.domain) ?? 0));
  return { companies: all, unreadable, batchIds, mapCalls: 0, cacheHits: cached.size };
}
