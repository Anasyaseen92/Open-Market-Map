/**
 * The single place that talks to Olostep. Every web call in the pipeline goes
 * through the WebClient interface, so tests and `--fake` runs swap in FakeWebClient.
 */
import { sleep, pMap } from "../util.js";

export interface SearchLink {
  url: string;
  title?: string | null;
  description?: string | null;
  markdown?: string | null;
}

export interface PageContent {
  url: string;
  markdown: string | null;
  error?: string;
}

export interface WebClient {
  readonly credits: number;
  /** Web search; with scrape=true each result's markdown is returned too. */
  search(query: string, opts?: { limit?: number; scrape?: boolean; country?: string }): Promise<{ id: string; links: SearchLink[] }>;
  /** URLs on a site, ranked by relevance to searchQuery. */
  map(url: string, opts?: { searchQuery?: string; topN?: number }): Promise<string[]>;
  /** Scrapes many URLs in one batch. Result keyed by custom id. */
  batchScrape(
    items: { id: string; url: string }[],
    opts?: { country?: string; onProgress?: (done: number, total: number) => void; deadlineMs?: number },
  ): Promise<{ batchId: string; pages: Map<string, PageContent> }>;
}

export class OlostepError extends Error {
  constructor(
    message: string,
    public status: number,
    public detail?: unknown,
  ) {
    super(message);
    this.name = "OlostepError";
  }
}

const BASE_URL = "https://api.olostep.com/v1";
const RETRYABLE = new Set([408, 409, 429, 500, 502, 503, 504]);
/** Up to this many pages are scraped with parallel /scrapes calls; above it, an Olostep Batch is used. */
const PARALLEL_SCRAPE_LIMIT = 600;
/** Olostep handles 40 parallel scrapes without slowing down (measured: p50 7 s, p90 24 s). */
const SCRAPE_CONCURRENCY = 40;
/** A page that takes longer than this is treated as unreadable rather than holding up the map. */
const SCRAPE_TIMEOUT_MS = 30_000;
const SEARCH_TIMEOUT_MS = 45_000;
const MAP_TIMEOUT_MS = 40_000;

export class OlostepClient implements WebClient {
  credits = 0;
  private apiKey: string;
  private baseUrl: string;

  constructor(opts: { apiKey?: string; baseUrl?: string; maxRetries?: number } = {}) {
    const key = opts.apiKey ?? process.env.OLOSTEP_API_KEY;
    if (!key) {
      throw new Error("OLOSTEP_API_KEY is not set. Get a key at https://olostep.com, or run with --fake to try the tool offline.");
    }
    this.apiKey = key;
    this.baseUrl = opts.baseUrl ?? process.env.OLOSTEP_BASE_URL ?? BASE_URL;
    this.maxRetries = opts.maxRetries ?? 4;
  }
  private maxRetries: number;

  private async request<T>(
    method: "GET" | "POST",
    pathname: string,
    body?: unknown,
    query?: Record<string, string>,
    limits: { timeoutMs?: number; maxRetries?: number; retryTimeouts?: boolean } = {},
  ): Promise<T> {
    const url = new URL(this.baseUrl + pathname);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
    const maxRetries = limits.maxRetries ?? this.maxRetries;
    let attempt = 0;
    for (;;) {
      let res: Response;
      try {
        res = await fetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            "Content-Type": "application/json",
            "User-Agent": "open-market-map",
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(limits.timeoutMs ?? 120_000),
        });
      } catch (err) {
        const timedOut = (err as Error).name === "TimeoutError";
        if (!(timedOut && limits.retryTimeouts === false) && attempt++ < maxRetries) {
          await sleep(backoff(attempt));
          continue;
        }
        throw new OlostepError(`Network error calling Olostep ${pathname}: ${(err as Error).message}`, 0);
      }
      if (res.ok) {
        const json = (await res.json()) as T & { credits_consumed?: number | null };
        if (typeof json?.credits_consumed === "number") this.credits += json.credits_consumed;
        return json;
      }
      if (RETRYABLE.has(res.status) && attempt++ < maxRetries) {
        const retryAfter = Number(res.headers.get("retry-after"));
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : backoff(attempt));
        continue;
      }
      let detail: unknown;
      try {
        detail = await res.json();
      } catch {
        detail = await res.text().catch(() => undefined);
      }
      const d = detail as { detail?: string; message?: string; title?: string } | undefined;
      const reason = d?.detail ?? d?.message ?? d?.title ?? res.statusText;
      const hint =
        res.status === 401 ? " (check OLOSTEP_API_KEY)" : res.status === 402 ? " (Olostep credits exhausted)" : "";
      throw new OlostepError(`Olostep ${method} ${pathname} failed: ${res.status} ${reason}${hint}`, res.status, detail);
    }
  }

  async search(query: string, opts: { limit?: number; scrape?: boolean; country?: string } = {}) {
    const body: Record<string, unknown> = { query, limit: opts.limit ?? 25 };
    if (opts.scrape) body.scrape_options = { formats: ["markdown"], timeout: 25 };
    const res = await this.request<{
      id: string;
      result?: { links?: { url: string; title?: string | null; description?: string | null; markdown_content?: string | null }[] };
    }>("POST", "/searches", body, undefined, { timeoutMs: SEARCH_TIMEOUT_MS, maxRetries: 2, retryTimeouts: false });
    return {
      id: res.id,
      links: (res.result?.links ?? []).map((l) => ({
        url: l.url,
        title: l.title,
        description: l.description,
        markdown: l.markdown_content,
      })),
    };
  }

  async map(url: string, opts: { searchQuery?: string; topN?: number } = {}) {
    const body: Record<string, unknown> = { url, include_subdomain: false };
    if (opts.searchQuery) body.search_query = opts.searchQuery;
    if (opts.topN) body.top_n = opts.topN;
    const res = await this.request<{ urls?: string[] }>("POST", "/maps", body, undefined, { timeoutMs: MAP_TIMEOUT_MS, maxRetries: 1, retryTimeouts: false });
    return res.urls ?? [];
  }

  async batchScrape(
    items: { id: string; url: string }[],
    opts: { country?: string; onProgress?: (done: number, total: number) => void; deadlineMs?: number } = {},
  ) {
    const pages = new Map<string, PageContent>();
    if (items.length === 0) return { batchId: "", pages };

    // Olostep batches queue as background jobs and take minutes even for a handful of pages.
    // For map-sized jobs, parallel single scrapes cost the same (1 credit a page) and finish in seconds.
    if (items.length <= PARALLEL_SCRAPE_LIMIT) {
      let done = 0;
      // Past the deadline no new page is started; pages in flight still get their own timeout.
      const deadline = opts.deadlineMs ? Date.now() + opts.deadlineMs : Infinity;
      await pMap(items, SCRAPE_CONCURRENCY, async (it) => {
        try {
          if (Date.now() > deadline) {
            pages.set(it.id, { url: it.url, markdown: null, error: "site too slow: not scraped in time" });
            return;
          }
          const left = deadline - Date.now();
          const body: Record<string, unknown> = { url_to_scrape: it.url, formats: ["markdown"] };
          if (opts.country) body.country = opts.country;
          const r = await this.request<{ result?: { markdown_content?: string | null; markdown_hosted_url?: string | null } }>(
            "POST",
            "/scrapes",
            body,
            undefined,
            { timeoutMs: Math.max(5_000, Math.min(SCRAPE_TIMEOUT_MS, left)), maxRetries: 1, retryTimeouts: false },
          );
          let md = r.result?.markdown_content ?? null;
          if (!md && r.result?.markdown_hosted_url) {
            md = await fetch(r.result.markdown_hosted_url, { signal: AbortSignal.timeout(20_000) })
              .then((x) => (x.ok ? x.text() : null))
              .catch(() => null);
          }
          pages.set(it.id, { url: it.url, markdown: md, ...(md ? {} : { error: "empty page" }) });
        } catch (err) {
          pages.set(it.id, { url: it.url, markdown: null, error: (err as Error).message });
        } finally {
          opts.onProgress?.(++done, items.length);
        }
      });
      return { batchId: "", pages };
    }

    const body: Record<string, unknown> = { items: items.map((i) => ({ custom_id: i.id, url: i.url })) };
    if (opts.country) body.country = opts.country;
    const created = await this.request<{ id: string; status: string }>("POST", "/batches", body);
    const batchId = created.id;

    // Poll until the batch completes. A few slow sites must not hold up the whole map:
    // stop waiting when progress stalls (sooner once most pages are in) or at the overall cap,
    // then keep whatever finished. Unfinished items come back with an error and count as unreadable.
    const total = items.length;
    const start = Date.now();
    const hardCap = Math.min(15 * 60_000, Math.max(4 * 60_000, total * 4_000));
    let status = created.status;
    let done = 0;
    let lastChange = Date.now();
    while (status !== "completed") {
      await sleep(5000);
      const b = await this.request<{ status: string; completed_urls?: number; total_urls?: number }>("GET", `/batches/${batchId}`);
      status = b.status;
      const now = b.completed_urls ?? 0;
      if (now !== done) {
        done = now;
        lastChange = Date.now();
        opts.onProgress?.(done, b.total_urls ?? total);
      }
      if (status === "failed") break;
      const stalled = Date.now() - lastChange;
      const mostlyDone = done >= total * 0.8;
      if ((mostlyDone && stalled > 60_000) || stalled > 180_000 || Date.now() - start > hardCap) break;
    }

    // Collect items (paginated; a running batch lists only finished items), then retrieve each page's markdown.
    const batchItems: { custom_id: string; retrieve_id: string; url: string }[] = [];
    const seenIds = new Set<string>();
    let cursor: number | undefined;
    for (let guard = 0; guard < 100; guard++) {
      const q: Record<string, string> = { limit: "1000" };
      if (cursor !== undefined) q.cursor = String(cursor);
      const page = await this.request<{ items?: { custom_id: string; retrieve_id: string; url: string }[]; cursor?: number | null }>(
        "GET",
        `/batches/${batchId}/items`,
        undefined,
        q,
      );
      const fresh = (page.items ?? []).filter((it) => !seenIds.has(it.custom_id));
      for (const it of fresh) seenIds.add(it.custom_id);
      batchItems.push(...fresh);
      if (fresh.length === 0 || page.cursor === undefined || page.cursor === null || page.cursor === cursor) break;
      cursor = page.cursor;
    }

    await pMap(batchItems, 10, async (it) => {
      try {
        const r = await this.request<{ markdown_content?: string | null; markdown_hosted_url?: string | null; size_exceeded?: boolean }>(
          "GET",
          "/retrieve",
          undefined,
          { retrieve_id: it.retrieve_id },
        );
        let md = r.markdown_content ?? null;
        if (!md && r.size_exceeded && r.markdown_hosted_url) {
          md = await fetch(r.markdown_hosted_url).then((x) => (x.ok ? x.text() : null)).catch(() => null);
        }
        pages.set(it.custom_id, { url: it.url, markdown: md });
      } catch (err) {
        pages.set(it.custom_id, { url: it.url, markdown: null, error: (err as Error).message });
      }
    });
    const missing = status === "completed" ? "not returned by batch" : "site too slow: not scraped in time";
    for (const i of items) if (!pages.has(i.id)) pages.set(i.id, { url: i.url, markdown: null, error: missing });
    return { batchId, pages };
  }
}

function backoff(attempt: number) {
  return Math.min(30_000, 1000 * 2 ** (attempt - 1)) + Math.random() * 500;
}
