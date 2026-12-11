import type { PageContent, SearchLink, WebClient } from "../olostep/client.js";
import { fakeCompanies, fakeHomepage, inventFakeCompany, type FakeCompany } from "./data.js";

/** Offline stand-in for Olostep. Deterministic for a given query. */
export class FakeWebClient implements WebClient {
  credits = 0;
  calls: { search: number; map: number; batch: number } = { search: 0, map: 0, batch: 0 };
  private companies: FakeCompany[] = [];
  private byDomain = new Map<string, FakeCompany>();
  private lists = new Map<string, string>();
  /**
   * unreadable: domains that "fail" to load, to exercise unreadable handling.
   * invent: read any other domain as a made-up company (used by "Where do I fit?" in demo mode).
   */
  constructor(private opts: { unreadable?: string[]; delayMs?: number; invent?: boolean } = {}) {}

  private ensure(query: string) {
    if (this.companies.length) return;
    this.companies = fakeCompanies(query);
    for (const c of this.companies) this.byDomain.set(c.domain, c);
  }

  async search(query: string, opts: { limit?: number; scrape?: boolean } = {}) {
    this.calls.search++;
    this.credits += 5;
    await this.delay();
    // The base phrase is the query minus template words; fake data keys off the last word.
    this.ensure(query.replace(/\b(best|tools|alternatives|open-source|startups|top|companies|software|platforms|api|for|enterprise|vendors|\d{4})\b/gi, " "));
    const seed = hash(query);
    const limit = opts.limit ?? 25;
    const links: SearchLink[] = [];
    // A listicle with links to many companies, plus a directory and a few direct company hits.
    const picks = this.companies.filter((_, i) => (i + seed) % 3 === 0).slice(0, 15);
    const listUrl = `https://techblog.example-media.com/best-tools-${seed % 100}`;
    const listMd = picks.map((c) => `- [${c.name}](https://www.${c.domain}/?ref=list) — ${c.tagline}`).join("\n");
    this.lists.set(listUrl, listMd);
    links.push({ url: listUrl, title: `The ${picks.length} best tools`, markdown: opts.scrape ? listMd : null });
    links.push({ url: `https://www.g2.com/categories/x-${seed % 7}`, title: "G2 category" });
    for (const c of this.companies.filter((_, i) => (i + seed) % 5 === 1).slice(0, limit - 2)) {
      links.push({ url: `https://${c.domain}/`, title: c.name, description: c.tagline, markdown: opts.scrape ? fakeHomepage(c) : null });
    }
    return { id: `search_fake_${seed}`, links: links.slice(0, limit) };
  }

  async map(url: string) {
    this.calls.map++;
    this.credits += 1;
    const host = new URL(url).hostname.replace(/^www\./, "");
    return [`https://${host}/pricing`, `https://${host}/about`, `https://${host}/blog`];
  }

  async batchScrape(items: { id: string; url: string }[], opts: { onProgress?: (d: number, t: number) => void } = {}) {
    this.calls.batch++;
    this.credits += items.length;
    await this.delay();
    const pages = new Map<string, PageContent>();
    items.forEach((it, i) => {
      const u = new URL(it.url);
      const host = u.hostname.replace(/^www\./, "");
      const c = this.byDomain.get(host) ?? (this.opts.invent && !this.lists.has(it.url) ? inventFakeCompany(host) : undefined);
      const list = this.lists.get(it.url);
      if (list) {
        pages.set(it.id, { url: it.url, markdown: list });
      } else if (!c || this.opts.unreadable?.includes(host)) {
        pages.set(it.id, { url: it.url, markdown: null, error: "blocked" });
      } else if (u.pathname.startsWith("/pricing")) {
        pages.set(it.id, { url: it.url, markdown: `# ${c.name} pricing\n\nModel: ${c.pricing}. Plans for ${c.audience}.` });
      } else if (u.pathname.startsWith("/about")) {
        pages.set(it.id, { url: it.url, markdown: `# About ${c.name}\n\n${c.name} serves ${c.audience}.` });
      } else {
        pages.set(it.id, { url: it.url, markdown: fakeHomepage(c) });
      }
      opts.onProgress?.(i + 1, items.length);
    });
    return { batchId: `batch_fake_${this.calls.batch}`, pages };
  }

  private delay() {
    return new Promise((r) => setTimeout(r, this.opts.delayMs ?? 0));
  }
}

function hash(s: string) {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}
