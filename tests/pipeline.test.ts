import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig, VERSION } from "../src/config.js";
import { FakeWebClient } from "../src/fake/web.js";
import { mapToYaml, readMapFile } from "../src/io/mapfile.js";
import { FakeLlmProvider } from "../src/llm/fake.js";
import { OlostepClient, OlostepError } from "../src/olostep/client.js";
import { clusterCompanies } from "../src/pipeline/cluster.js";
import { anchorsFromMarkdown, discover, discoveryQueries, linksFromMarkdown } from "../src/pipeline/discover.js";
import { dedupeAndFilter, isBlocked, registrableDomain } from "../src/pipeline/filter.js";
import { generate, refresh, renderFromYaml } from "../src/pipeline/generate.js";
import { pageLinks, pickKeyPages } from "../src/pipeline/read.js";
import type { ScreenInput } from "../src/llm/provider.js";
import { buildGuide, rebuildScript } from "../src/report/build.js";
import { ensurePoweredBy, normalizePublicUrl, renderShareCard, renderSharePage, sharePosts, xLength } from "../src/share/share.js";
import { layoutPoster, POSTER } from "../src/render/layout.js";
import { renderSvg } from "../src/render/svg.js";
import { toCsv } from "../src/report/csv.js";
import { gapsReport } from "../src/report/gaps.js";
import { startServer } from "../src/server/server.js";
import { findStandouts, FitError, normalizeCompanyUrl, placeCompany, renderFitCard } from "../src/fit/fit.js";
import { assemble, CheckError, checkMarkdown, pickCheckPages, pickYourPages, plainSummary, runCheck } from "../src/check/check.js";
import type { CompanyPages, CompareResult } from "../src/llm/provider.js";
import type { Category, Company, MarketMap } from "../src/types.js";

let tmp: string;
beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omm-test-"));
});
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

function company(name: string, extra: Partial<Company> = {}): Company {
  const url = `https://${name.toLowerCase()}.com`;
  return {
    name,
    domain: `${name.toLowerCase()}.com`,
    url,
    description: { value: `${name} does things`, source: url },
    productType: { value: "api", source: url },
    pricing: { value: "freemium", source: `${url}/pricing` },
    audience: { value: "developers", source: url },
    openSource: { value: "no", source: url },
    confidence: 0.9,
    sources: [url],
    ...extra,
  };
}

describe("filter", () => {
  it("normalises registrable domains", () => {
    expect(registrableDomain("https://www.Firecrawl.dev/pricing")).toBe("firecrawl.dev");
    expect(registrableDomain("https://app.example.co.uk/x")).toBe("example.co.uk");
    expect(registrableDomain("http://127.0.0.1/x")).toBeNull();
  });
  it("blocks directories, media and social sites", () => {
    expect(isBlocked("https://www.g2.com/categories/x")).toBe(true);
    expect(isBlocked("https://medium.com/@a/b")).toBe(true);
    expect(isBlocked("https://docs.firecrawl.dev")).toBe(true);
    expect(isBlocked("https://firecrawl.dev")).toBe(false);
  });
  it("blocks CDNs and asset hosts that list pages link to for images", () => {
    expect(isBlocked("https://d1abc.cloudfront.net/logo.png")).toBe(true);
    expect(isBlocked("https://acme.imgix.net/x.jpg")).toBe(true);
    expect(isBlocked("https://media.licdn.com/dms/image/x")).toBe(true);
    expect(isBlocked("https://cdn.prod.website-files.com/x.webp")).toBe(true);
    expect(isBlocked("https://cdn.acme.io/app.js")).toBe(true);
    expect(isBlocked("https://www.yelp.com/biz/x")).toBe(true);
  });
  it("keeps country second-level domains whole", () => {
    expect(registrableDomain("https://www.shop.co.il/he")).toBe("shop.co.il");
    expect(registrableDomain("https://acme.com.pk")).toBe("acme.com.pk");
  });
  it("dedupes and ranks by mentions", () => {
    const out = dedupeAndFilter([
      { url: "https://a.io", direct: true },
      { url: "https://www.b.io/x", direct: false },
      { url: "https://b.io/y", direct: false },
      { url: "https://g2.com/z", direct: true },
    ]);
    expect(out.map((c) => c.domain)).toEqual(["b.io", "a.io"]);
    expect(out[0].mentions).toBe(2);
  });
});

describe("discover helpers", () => {
  it("builds varied queries", () => {
    const q = discoveryQueries("AI web scraping", 4);
    expect(q).toEqual(["best AI web scraping tools", "AI web scraping alternatives", "open-source AI web scraping", "AI web scraping startups"]);
  });
  it("mines links from list-page markdown", () => {
    const links = linksFromMarkdown("- [Foo](https://foo.io/?ref=x) and see https://bar.ai/docs.");
    expect(links).toContain("https://foo.io/?ref=x");
    expect(links.some((l) => l.startsWith("https://bar.ai/docs"))).toBe(true);
  });
  it("keeps anchor text so candidates can be screened by name", () => {
    expect(anchorsFromMarkdown("1. [**Pinecone**](https://pinecone.io) - managed")).toEqual([{ url: "https://pinecone.io", text: "Pinecone" }]);
  });
  it("finds pricing and about pages in a homepage's own links, relative ones included", () => {
    const md = "[Pricing](/pricing) [About](https://www.x.io/about-us \"About\") [Docs](https://docs.x.io) [Them](https://other.io/pricing)";
    expect(pickKeyPages(pageLinks(md, "https://x.io"), "x.io")).toEqual(["https://x.io/pricing", "https://www.x.io/about-us"]);
  });
  it("keeps going when some searches fail, and fails clearly when all do", async () => {
    const web = new FakeWebClient();
    const search = web.search.bind(web);
    let n = 0;
    web.search = async (q, o) => (n++ % 2 ? search(q, o) : Promise.reject(new Error("Olostep 503")));
    const res = await discover(web, "AI web scraping", { queries: 6 });
    expect(res.raw.length).toBeGreaterThan(0);
    web.search = async () => Promise.reject(new Error("Olostep 402 (credits exhausted)"));
    await expect(discover(web, "AI web scraping", { queries: 3 })).rejects.toThrow(/Every web search failed: Olostep 402/);
  });
  it("picks pricing and about pages", () => {
    expect(pickKeyPages(["https://x.io/blog", "https://x.io/pricing", "https://x.io/about-us", "https://other.io/pricing"], "x.io")).toEqual([
      "https://x.io/pricing",
      "https://x.io/about-us",
    ]);
  });
});

describe("cluster", () => {
  it("puts skipped or unknown-category companies in Other", async () => {
    const llm = {
      model: "t",
      usage: { inputTokens: 0, outputTokens: 0, calls: 0 },
      extract: async () => [],
      cluster: async () => ({
        categories: [{ name: "APIs", description: "" }, { name: "apis", description: "dupe" }],
        assignments: [
          { domain: "a.io", category: "APIS", confidence: 1.7 },
          { domain: "b.io", category: "Nope", confidence: 0.9 },
        ],
      }),
    };
    const res = await clusterCompanies(llm, "q", [
      { domain: "a.io", name: "A", description: "", productType: "" },
      { domain: "b.io", name: "B", description: "", productType: "" },
    ]);
    expect(res.categories.map((c) => c.name)).toEqual(["APIs", "Other"]);
    expect(res.assignments.find((a) => a.domain === "a.io")).toMatchObject({ category: "APIs", confidence: 1 });
    expect(res.assignments.find((a) => a.domain === "b.io")).toMatchObject({ category: "Other", confidence: 0.3 });
  });
});

describe("render", () => {
  const bigMap = (n: number, cats: number): MarketMap => ({
    title: "Test market map",
    query: "test",
    generatedAt: "2026-12-11T00:00:00Z",
    theme: "light",
    categories: Array.from({ length: cats }, (_, ci): Category => ({
      name: `Category ${ci}`,
      description: "",
      companies: Array.from({ length: Math.ceil(n / cats) + (ci === 0 ? 20 : 0) }, (_, i) => company(`Co${ci}x${i}`)),
    })),
  });

  it("keeps every box inside the 1600x900 poster", () => {
    for (const [n, cats] of [[10, 2], [60, 6], [150, 10], [400, 8]] as const) {
      const { boxes } = layoutPoster(bigMap(n, cats).categories);
      for (const b of boxes) {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w).toBeLessThanOrEqual(POSTER.width - POSTER.margin + 1);
        expect(b.y + b.h).toBeLessThanOrEqual(POSTER.height - POSTER.footerH + 1);
        for (const c of b.chips) expect(c.y + c.h).toBeLessThanOrEqual(b.y + b.h + 1);
      }
    }
  });
  it("shows all 150 companies without overflow", () => {
    const m = bigMap(150, 8);
    const total = m.categories.reduce((n, c) => n + c.companies.length, 0);
    const { boxes } = layoutPoster(m.categories);
    expect(boxes.reduce((n, b) => n + b.chips.length, 0)).toBe(total);
  });
  it("hides overflow behind +N more when far too many", () => {
    const { boxes } = layoutPoster(bigMap(1200, 4).categories);
    expect(boxes.some((b) => b.hidden > 0 && b.more)).toBe(true);
  });
  it("escapes names in SVG", () => {
    const m = bigMap(4, 1);
    m.categories[0].companies[0].name = `<script>&"x"`;
    const svg = renderSvg(m);
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt;");
  });
});

describe("reports", () => {
  it("CSV quotes and neutralises formulas", () => {
    const m: MarketMap = {
      title: "t", query: "t", generatedAt: "2026-01-01", theme: "light",
      categories: [{ name: "A, B", description: "", companies: [company("X", { description: { value: '=HYPERLINK("x")', source: "https://x.com" } })] }],
    };
    const csv = toCsv(m);
    expect(csv.split("\n")[0]).toMatch(/^name,url,description,category/);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(`"A, B"`);
  });
  it("gaps report flags crowded and empty categories", () => {
    const m: MarketMap = {
      title: "t", query: "t", generatedAt: "2026-01-01", theme: "light",
      categories: [
        { name: "Big", description: "", companies: Array.from({ length: 20 }, (_, i) => company(`B${i}`, { pricing: { value: "contact-sales", source: "" } })) },
        { name: "Mid", description: "", companies: Array.from({ length: 6 }, (_, i) => company(`M${i}`)) },
        { name: "Empty", description: "", companies: [] },
      ],
    };
    const md = gapsReport(m);
    expect(md).toMatch(/## Crowded categories\n\n- \*\*Big\*\*/);
    expect(md).toContain("**Empty** — no companies found");
    expect(md).toContain("No open-source option in **Big**");
    expect(md).toContain("mostly sales-led");
  });
});

describe("map.yaml", () => {
  it("round-trips and accepts hand-edited minimal companies", () => {
    const file = path.join(tmp, "rt.yaml");
    fs.writeFileSync(
      file,
      `title: T\nquery: q\ngenerated_at: "2026-12-11"\ncategories:\n  - name: Hand\n    companies:\n      - name: Acme\n        domain: acme.com\n        pricing: weird-value\n  - name: Empty\n    companies:\n`,
    );
    const m = readMapFile(file);
    expect(m.categories[0].companies[0]).toMatchObject({ name: "Acme", url: "https://acme.com", pricing: { value: "unknown" } });
    expect(m.categories[1].companies).toEqual([]);
    fs.writeFileSync(file, mapToYaml(m));
    expect(readMapFile(file)).toEqual(m);
  });
  it("gives a clear error for a broken file", () => {
    const file = path.join(tmp, "bad.yaml");
    fs.writeFileSync(file, "title: T\ncategories: nope\n");
    expect(() => readMapFile(file)).toThrow(/map.yaml is not valid/);
  });
});

describe("config", () => {
  it("validates flags with zod", () => {
    expect(() => loadConfig({ query: "x" }, tmp)).toThrow(/query/);
    expect(() => loadConfig({ query: "abc", max: 500 }, tmp)).toThrow(/max/);
    expect(loadConfig({ query: "abc" }, tmp)).toMatchObject({ max: 100, categories: "auto", theme: "light", logos: false });
  });
  it("reads open-market-map.config.yaml, flags win", () => {
    const dir = fs.mkdtempSync(path.join(tmp, "cfg-"));
    fs.writeFileSync(path.join(dir, "open-market-map.config.yaml"), "max: 40\ntheme: dark\ncategories: [A, B]\n");
    expect(loadConfig({ query: "abc", max: 60 }, dir)).toMatchObject({ max: 60, theme: "dark", categories: ["A", "B"] });
  });
});

describe("generate → render → refresh (fake Olostep + LLM)", () => {
  it("produces every output file and re-renders from YAML without web calls", async () => {
    const outDir = path.join(tmp, "maps");
    const cfg = loadConfig({ query: "AI web scraping", max: 30, fake: true, outDir }, tmp);
    const web = new FakeWebClient({ unreadable: [] });
    const events: string[] = [];
    const res = await generate(cfg, { web, llm: new FakeLlmProvider() }, (e) => events.push(e.step));
    const dir = path.join(outDir, "ai-web-scraping");
    for (const f of ["map.svg", "map.png", "companies.csv", "map.yaml", "gaps.md", "run.json"]) expect(fs.existsSync(path.join(dir, f)), f).toBe(true);
    expect(res.map.categories.reduce((n, c) => n + c.companies.length, 0)).toBe(30);
    expect(events).toEqual(expect.arrayContaining(["discover", "filter", "read", "extract", "cluster", "render", "done"]));
    const run = JSON.parse(fs.readFileSync(path.join(dir, "run.json"), "utf8"));
    expect(run.olostep.credits).toBeGreaterThan(0);
    expect(run.olostep.batches.length).toBeGreaterThan(0);
    for (const c of res.map.categories.flatMap((x) => x.companies)) expect(c.pricing.source).toMatch(/^https:\/\//);
    // Pricing pages came from homepage links, with no Map calls.
    expect(web.calls.map).toBe(0);
    expect(res.map.categories.flatMap((x) => x.companies).some((c) => c.sources.some((u) => u.endsWith("/pricing")))).toBe(true);

    // Edit: move a company, rename a category, then render.
    const yamlFile = path.join(dir, "map.yaml");
    const m = readMapFile(yamlFile);
    const moved = m.categories[0].companies.shift()!;
    m.categories[1].companies.push(moved);
    m.categories[1].name = "Renamed Category";
    fs.writeFileSync(yamlFile, mapToYaml(m));
    const calls = { ...web.calls };
    const r2 = renderFromYaml(yamlFile);
    expect(web.calls).toEqual(calls);
    expect(fs.readFileSync(path.join(dir, "map.svg"), "utf8")).toContain("Renamed Category");
    expect(fs.readFileSync(path.join(dir, "companies.csv"), "utf8")).toContain(`${moved.name},`);
    expect(r2.files).not.toContain("run.json");

    // Refresh: one site disappears.
    const gone = m.categories[0].companies[0].domain;
    const r3 = await refresh(dir, cfg, { web: new FakeWebClient({ unreadable: [gone] }), llm: new FakeLlmProvider() });
    expect(r3.run.counts.missing).toBe(1);
    const after = readMapFile(yamlFile).categories.flatMap((c) => c.companies);
    expect(after.find((c) => c.domain === gone)?.status).toBe("missing");
    expect(after.filter((c) => c.status === "new").length).toBe(r3.run.counts.added);
  }, 60_000);
});

describe("share", () => {
  const sample = (names: string[]): MarketMap => ({
    title: "AI agents market map",
    query: "AI agents",
    generatedAt: "2026-12-11T00:00:00Z",
    theme: "light",
    categories: names.map((n, i) => ({ name: n, description: "", companies: Array.from({ length: 9 - i }, (_, j) => company(`${n.replace(/\W/g, "")}${j}`)) })),
  });

  it("writes posts that always say Powered by Olostep and fit on X", () => {
    const map = sample(["Very Long Category Name For Agent Frameworks", "Another Quite Long Category Name", "Third Category With Long Name", "Fourth"]);
    for (const url of [undefined, "https://example.org/maps/ai-agents/"]) {
      const p = sharePosts(map, url);
      expect(p.x).toContain("Powered by Olostep");
      expect(p.linkedin).toContain("Powered by Olostep");
      expect(xLength(p.x)).toBeLessThanOrEqual(280);
      if (url) expect(p.x).toContain(url);
    }
    expect(sharePosts(map).x).toMatch(/^I mapped the AI agents market: 30 companies across 4 categories/);
    expect(ensurePoweredBy("my own words")).toBe("my own words\n\nPowered by Olostep");
    expect(ensurePoweredBy("x — powered by Olostep")).toBe("x — powered by Olostep");
  });

  it("builds a self-contained page that scraped text cannot break out of", () => {
    const map = sample(["Frameworks"]);
    const evil = map.categories[0].companies[0];
    evil.description = { value: "</script><script>alert(1)</script>", source: "javascript:alert(1)" };
    map.query = "Q </title><b>x";
    const html = renderSharePage(map, { url: "https://example.org/maps/q/index.html" });
    expect(html.match(/<script/g)).toHaveLength(2);
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    expect(html).not.toContain("</title><b>");
    expect(html).toContain('content="https://example.org/maps/q/preview.png"');
    expect(html).toContain("Powered by Olostep");
    const data = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)![1]);
    expect(data.categories[0].companies[0].description).toBe("</script><script>alert(1)</script>");
    expect(renderShareCard(map)).toContain("Powered by Olostep");
  });

  it("accepts only http(s) public links", () => {
    expect(normalizePublicUrl(" https://you.github.io/map#top ")).toBe("https://you.github.io/map");
    expect(() => normalizePublicUrl("javascript:alert(1)")).toThrow(/https/);
    expect(() => normalizePublicUrl("my site")).toThrow(/full URL/);
  });

  it("serves the share bundle and saves the public link", async () => {
    const outDir = path.join(tmp, "share-maps");
    const cfg = loadConfig({ query: "Feature flags", max: 12, fake: true, outDir }, tmp);
    const res = await generate(cfg, { web: new FakeWebClient({ unreadable: [] }), llm: new FakeLlmProvider() });
    expect(res.files).toEqual(expect.arrayContaining(["share/index.html", "share/preview.png", "share/post.md"]));
    const srv = await startServer({ port: 0, outDir, fake: true });
    try {
      // The About page reads the version from here.
      const about = await fetch(`${srv.url}/api/info`).then((r) => r.json());
      expect(about).toMatchObject({ fake: true, version: VERSION });
      const base = `${srv.url}/api/maps/feature-flags/share`;
      const info = await fetch(base).then((r) => r.json());
      expect(info.posts.x).toContain("Powered by Olostep");
      expect(info.url).toBeUndefined();
      expect((await fetch(base, { method: "PUT", body: JSON.stringify({ url: "javascript:alert(1)" }) })).status).toBe(400);
      const saved = await fetch(base, { method: "PUT", body: JSON.stringify({ url: "https://example.org/ff/" }) }).then((r) => r.json());
      expect(saved.url).toBe("https://example.org/ff/");
      expect(saved.posts.linkedin).toContain("https://example.org/ff/");
      const page = await fetch(`${base}/index.html`);
      expect(page.headers.get("content-type")).toMatch(/text\/html/);
      expect(await page.text()).toContain('og:url" content="https://example.org/ff/"');
      expect((await fetch(`${base}/preview.png`)).headers.get("content-type")).toBe("image/png");
      expect((await fetch(`${base}/..%2Fmap.yaml`)).status).toBe(405);
    } finally {
      await srv.close();
    }
  });
});

describe("how it was built", () => {
  it("records the API calls of each step and turns them into a guide with runnable code", async () => {
    const outDir = path.join(tmp, "build-maps");
    const cfg = loadConfig({ query: "Feature flags", max: 15, queries: 6, fake: true, outDir }, tmp);
    const res = await generate(cfg, { web: new FakeWebClient({ unreadable: [] }), llm: new FakeLlmProvider() });
    const trace = res.run.trace!;
    expect(trace.config).toMatchObject({ query: "Feature flags", max: 15, queries: discoveryQueries("Feature flags", 6) });
    const step = (k: string) => trace.steps.find((s) => s.key === k)!;
    expect(step("discover").calls).toContainEqual({ service: "olostep", endpoint: "POST /v1/searches", count: 6 });
    expect(step("screen").calls).toEqual([{ service: "claude", endpoint: "POST /v1/messages", count: 1 }]);
    expect(step("read").calls[0].count).toBeGreaterThan(15);
    expect(step("cluster").calls).toEqual([{ service: "claude", endpoint: "POST /v1/messages", count: 1 }]);
    expect(step("discover").credits + step("read").credits).toBe(res.run.olostep.credits);
    expect(trace.examples.searchQuery).toBe("best Feature flags tools");

    const g = buildGuide(res.map, res.run);
    expect(g.traced).toBe(true);
    expect(g.summary.searches).toBe(6);
    expect(g.steps.map((s) => s.key)).toEqual(["discover", "screen", "read", "extract", "cluster", "render"]);
    for (const s of g.steps.filter((x) => x.key !== "render")) {
      expect(s.code, s.key).toBeDefined();
      expect(s.code!.node).toContain(s.key === "discover" || s.key === "read" ? "api.olostep.com" : "@anthropic-ai/sdk");
    }
    const screen = g.steps.find((s) => s.key === "screen")!.code!;
    expect(screen.curl).toContain("anthropic-version: 2026-10-21");
    expect(screen.curl).toContain('"type": "json_schema"');
    expect(screen.python).toContain('"additionalProperties": False');
    expect(screen.node).toContain("market map of \\\"Feature flags");
    expect(g.steps.find((s) => s.key === "discover")!.code!.curl).toContain('"query": "best Feature flags tools"');

    // The export script: this map's settings, valid JavaScript, credit included.
    const script = fs.readFileSync(path.join(outDir, "feature-flags", "rebuild.mjs"), "utf8");
    expect(script).toContain('"query":"Feature flags"');
    expect(script).toContain('"model":"claude-haiku-5-5"');
    expect(script).toContain("Powered by Olostep");
    const { spawnSync } = await import("node:child_process");
    expect(spawnSync(process.execPath, ["--check", path.join(outDir, "feature-flags", "rebuild.mjs")]).status).toBe(0);

    const srv = await startServer({ port: 0, outDir, fake: true });
    try {
      const guide = await fetch(`${srv.url}/api/maps/feature-flags/build`).then((r) => r.json());
      expect(guide.steps).toHaveLength(6);
      const dl = await fetch(`${srv.url}/api/maps/feature-flags/rebuild.mjs?download`);
      expect(dl.headers.get("content-type")).toMatch(/javascript/);
      expect(dl.headers.get("content-disposition")).toContain("feature-flags-rebuild.mjs");
    } finally {
      await srv.close();
    }
  }, 60_000);

  it("explains maps made before calls were recorded, and keeps odd queries safe", () => {
    const map: MarketMap = {
      title: "t",
      query: "Pay $& \"split\" tools",
      generatedAt: "2026-12-11",
      theme: "light",
      categories: [{ name: "A", description: "", companies: [company("Acme")] }],
    };
    const g = buildGuide(map, null);
    expect(g.traced).toBe(false);
    expect(g.steps).toHaveLength(6);
    expect(g.summary.model).toBe("claude-haiku-5-5");
    const script = rebuildScript(map, null);
    expect(script).toContain(JSON.stringify(map.query));
  });
});

describe("screening", () => {
  it("never reads the sites the screen drops, and keeps everything if the screen fails", async () => {
    const dropped: string[] = [];
    class Screening extends FakeLlmProvider {
      async screen(_q: string, c: ScreenInput[]) {
        dropped.push(...c.filter((_, i) => i % 3 === 0).map((x) => x.domain));
        return c.filter((_, i) => i % 3 !== 0).map((x) => x.domain);
      }
    }
    const cfg = loadConfig({ query: "Feature flags", max: 20, fake: true, outDir: path.join(tmp, "screen-maps") }, tmp);
    const web = new FakeWebClient({ unreadable: [] });
    const scraped: string[] = [];
    const batch = web.batchScrape.bind(web);
    web.batchScrape = (items, o) => (scraped.push(...items.map((i) => i.url)), batch(items, o));
    const res = await generate(cfg, { web, llm: new Screening() });
    expect(dropped.length).toBeGreaterThan(0);
    for (const d of dropped) expect(scraped.some((u) => u.includes(d))).toBe(false);
    expect(res.run.counts.screenedOut).toBe(dropped.length);

    class Broken extends FakeLlmProvider {
      async screen(): Promise<string[]> {
        throw new Error("timeout");
      }
    }
    const res2 = await generate({ ...cfg, outDir: path.join(tmp, "screen-maps-2") }, { web: new FakeWebClient({ unreadable: [] }), llm: new Broken() });
    expect(res2.run.counts.screenedOut).toBe(0);
    expect(res2.map.categories.reduce((n, c) => n + c.companies.length, 0)).toBe(20);
  });
});

describe("Olostep client", () => {
  it("stops starting scrapes at the deadline and marks the rest too slow", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 60));
        return new Response(JSON.stringify({ result: { markdown_content: "# Page" } }), { status: 200 });
      }),
    );
    try {
      const c = new OlostepClient({ apiKey: "k" });
      const items = Array.from({ length: 200 }, (_, i) => ({ id: String(i), url: `https://s${i}.io` }));
      const { pages } = await c.batchScrape(items, { deadlineMs: 100 });
      const slow = [...pages.values()].filter((p) => p.error?.includes("too slow")).length;
      expect(pages.size).toBe(200);
      expect(slow).toBeGreaterThan(0);
      expect([...pages.values()].filter((p) => p.markdown).length).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("retries 429 then succeeds, sums credits, sends bearer auth", async () => {
    const calls: { url: string; auth: string | null }[] = [];
    const fetchMock = vi.fn(async (url: URL, init: RequestInit) => {
      calls.push({ url: String(url), auth: new Headers(init.headers).get("authorization") });
      if (calls.length === 1) return new Response("{}", { status: 429, headers: { "retry-after": "0" } });
      return new Response(JSON.stringify({ id: "search_1", credits_consumed: 3, result: { links: [{ url: "https://a.io", title: "A" }] } }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const c = new OlostepClient({ apiKey: "test-key", maxRetries: 2 });
      const res = await c.search("x");
      expect(res.links[0].url).toBe("https://a.io");
      expect(c.credits).toBe(3);
      expect(calls).toHaveLength(2);
      expect(calls[0].url).toBe("https://api.olostep.com/v1/searches");
      expect(calls[0].auth).toBe("Bearer test-key");
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("does not retry 401 and explains it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ detail: "bad key" }), { status: 401 })));
    try {
      const c = new OlostepClient({ apiKey: "nope" });
      await expect(c.search("x")).rejects.toThrow(/401 bad key \(check OLOSTEP_API_KEY\)/);
      await expect(c.search("x")).rejects.toBeInstanceOf(OlostepError);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("requires a key", () => {
    const prev = process.env.OLOSTEP_API_KEY;
    delete process.env.OLOSTEP_API_KEY;
    expect(() => new OlostepClient()).toThrow(/OLOSTEP_API_KEY/);
    if (prev) process.env.OLOSTEP_API_KEY = prev;
  });
});

describe("UI server", () => {
  it("generates via a job, streams events, saves edits", async () => {
    const outDir = path.join(tmp, "ui-maps");
    const srv = await startServer({ port: 0, outDir, fake: true });
    try {
      const html = await fetch(srv.url).then((r) => r.text());
      expect(html).toContain("Open Market Map");
      const job = await fetch(`${srv.url}/api/jobs`, { method: "POST", body: JSON.stringify({ query: "vector databases", max: 20 }) }).then((r) => r.json());
      expect(job.slug).toBe("vector-databases");
      const sse = await fetch(`${srv.url}/api/jobs/${job.jobId}/events`).then((r) => r.text());
      expect(sse).toContain('"step":"done"');
      const list = await fetch(`${srv.url}/api/maps`).then((r) => r.json());
      expect(list[0]).toMatchObject({ slug: "vector-databases", companies: 20 });
      expect(list[0].sizes).toHaveLength(list[0].categories);
      expect(list[0].sizes.reduce((n: number, c: { count: number }) => n + c.count, 0)).toBe(20);
      const detail = await fetch(`${srv.url}/api/maps/vector-databases`).then((r) => r.json());
      detail.map.categories[0].name = "Edited";
      const put = await fetch(`${srv.url}/api/maps/vector-databases`, { method: "PUT", body: JSON.stringify({ map: detail.map }) });
      expect(put.status).toBe(200);
      const svg = await fetch(`${srv.url}/api/maps/vector-databases/map.svg`).then((r) => r.text());
      expect(svg).toContain("Edited");
      expect((await fetch(`${srv.url}/api/maps/..%2F..%2Fetc/map.yaml`)).status).toBe(404);
      expect((await fetch(`${srv.url}/ui/..%2Fpackage.json`)).status).toBe(404);
    } finally {
      await srv.close();
    }
  }, 60_000);

  it("lists jobs so a reloaded page can reattach, and deletes maps", async () => {
    const outDir = path.join(tmp, "ui-maps-2");
    const srv = await startServer({ port: 0, outDir, fake: true });
    try {
      const job = await fetch(`${srv.url}/api/jobs`, { method: "POST", body: JSON.stringify({ query: "feature flags", max: 10 }) }).then((r) => r.json());
      await fetch(`${srv.url}/api/jobs/${job.jobId}/events`).then((r) => r.text());
      const jobs = await fetch(`${srv.url}/api/jobs`).then((r) => r.json());
      expect(jobs[0]).toMatchObject({ id: job.jobId, slug: "feature-flags", status: "done", last: { step: "done" } });
      expect(typeof jobs[0].startedAt).toBe("string");

      const ui = await fetch(`${srv.url}/ui/app.js`);
      expect(ui.headers.get("cache-control")).toBe("no-cache");

      expect((await fetch(`${srv.url}/api/maps/feature-flags`, { method: "DELETE" })).status).toBe(200);
      expect((await fetch(`${srv.url}/api/maps/feature-flags`)).status).toBe(404);
      expect(fs.existsSync(path.join(outDir, "feature-flags"))).toBe(false);
      expect((await fetch(`${srv.url}/api/maps/..%2F..%2Fetc`, { method: "DELETE" })).status).toBe(404);
    } finally {
      await srv.close();
    }
  }, 60_000);
});

describe("where do I fit", () => {
  let map: MarketMap;
  let dir: string;
  beforeAll(async () => {
    const outDir = path.join(tmp, "fit-maps");
    const cfg = loadConfig({ query: "Feature flags", max: 30, fake: true, outDir }, tmp);
    const res = await generate(cfg, { web: new FakeWebClient({ unreadable: [] }), llm: new FakeLlmProvider() });
    map = res.map;
    dir = res.dir;
  }, 60_000);
  const deps = () => ({ web: new FakeWebClient({ invent: true }), llm: new FakeLlmProvider() });

  it("normalises what people paste, and refuses what is not a public site", () => {
    expect(normalizeCompanyUrl(" Acme.com ")).toEqual({ url: "https://acme.com/", domain: "acme.com" });
    expect(normalizeCompanyUrl("https://www.Acme.co.uk/pricing?x=1")).toEqual({ url: "https://www.acme.co.uk/", domain: "acme.co.uk" });
    for (const bad of ["", "javascript:alert(1)", "localhost", "http://127.0.0.1/", "not a url"]) {
      expect(() => normalizeCompanyUrl(bad), bad).toThrow(FitError);
    }
  });

  it("places a company: a real category, five competitors from the map, posts with the credit", async () => {
    const r = await placeCompany(map, "newco.io", deps());
    const names = new Set(map.categories.map((c) => c.name));
    const onMap = new Set(map.categories.flatMap((c) => c.companies.map((x) => x.domain)));
    expect(names.has(r.category.name)).toBe(true);
    expect(r.competitors).toHaveLength(5);
    expect(r.competitors.every((c) => onMap.has(c.domain) && c.domain !== "newco.io")).toBe(true);
    expect(new Set(r.competitors.map((c) => c.domain)).size).toBe(5);
    expect(r.onMap).toBeNull();
    expect(r.posts.x).toContain("Powered by Olostep");
    expect(r.posts.linkedin).toContain("Powered by Olostep");
    expect(xLength(r.posts.x)).toBeLessThanOrEqual(280);
    expect(r.cost.pagesRead).toBeGreaterThanOrEqual(1);
    expect(r.cost.claudeCalls).toBe(2);
    expect(r.company.description.source).toMatch(/^https:\/\/newco\.io\//);
  });

  it("keeps only real answers from the model: no invented category, no invented or self competitors", async () => {
    const self = "newco.io";
    const real = map.categories.flatMap((c) => c.companies)[0].domain;
    class Wild extends FakeLlmProvider {
      async place() {
        this.usage.calls++;
        return { category: "Made Up", confidence: 3, reason: "", competitors: [{ domain: "invented.ai", why: "x" }, { domain: self, why: "me" }, { domain: `www.${real}`, why: "real one" }] };
      }
    }
    const r = await placeCompany(map, self, { web: new FakeWebClient({ invent: true }), llm: new Wild() });
    expect(map.categories.some((c) => c.name === r.category.name)).toBe(true);
    expect(r.category.reason).not.toBe("");
    expect(r.competitors[0]).toMatchObject({ domain: real, why: "real one" });
    expect(r.competitors.map((c) => c.domain)).not.toContain("invented.ai");
    expect(r.competitors.map((c) => c.domain)).not.toContain(self);
    expect(r.competitors).toHaveLength(5);

    class Down extends FakeLlmProvider {
      async place(): Promise<never> {
        throw new Error("overloaded");
      }
    }
    const r2 = await placeCompany(map, self, { web: new FakeWebClient({ invent: true }), llm: new Down() });
    expect(r2.competitors).toHaveLength(5);
    expect(r2.category.reason).toContain("closest matches");
  });

  it("says plainly when a site cannot be read", async () => {
    await expect(placeCompany(map, "blocked-site.io", { web: new FakeWebClient(), llm: new FakeLlmProvider() })).rejects.toThrow(/couldn't read blocked-site\.io/);
  });

  it("flags a company that is already on the map", async () => {
    const first = map.categories.find((c) => c.companies.length)!;
    const r = await placeCompany(map, first.companies[0].domain, deps());
    expect(r.onMap).toBe(first.name);
    expect(r.competitors.map((c) => c.domain)).not.toContain(first.companies[0].domain);
  });

  it("works out what stands out from the facts alone", () => {
    const peers = [
      company("Alpha", { pricing: { value: "paid", source: "" }, audience: { value: "AI agent builders", source: "" } }),
      company("Beta", { pricing: { value: "contact-sales", source: "" }, audience: { value: "enterprises", source: "" } }),
    ];
    const m: MarketMap = { title: "t", query: "q", generatedAt: "", theme: "light", categories: [{ name: "APIs", description: "", companies: peers }] };
    const s = findStandouts({ pricing: "free", audience: "AI agents, engineering teams", openSource: "yes" }, "APIs", peers, m);
    expect(s).toContain("The only open-source option in APIs");
    expect(s).toContain("The only one in APIs you can start using for free");
    // "AI agent builders" shares the audience, so it is not called unique.
    expect(s).toContain("Built for AI agents and engineering teams, like 1 other in APIs");
    expect(findStandouts({ pricing: "paid", audience: "unknown", openSource: "no" }, "APIs", [], m)).toEqual(["No other company on this map is in APIs"]);
  });

  it("draws a card with the credit and escapes what the site said", async () => {
    const r = await placeCompany(map, "newco.io", deps());
    const svg = renderFitCard({ ...r, company: { ...r.company, name: "<b>Evil</b> & Co" } });
    expect(svg).toContain("Powered by Olostep");
    expect(svg).toContain("&lt;b&gt;Evil&lt;/b&gt; &amp; Co");
    expect(svg).not.toContain("<b>");
  });

  it("serves checks over the API: check, list, card, remove", async () => {
    const srv = await startServer({ port: 0, outDir: path.dirname(dir), fake: true });
    const base = `${srv.url}/api/maps/${path.basename(dir)}/fit`;
    try {
      const bad = await fetch(base, { method: "POST", body: JSON.stringify({ url: "javascript:alert(1)" }) });
      expect(bad.status).toBe(422);
      expect((await bad.json()).error).toMatch(/not a website address/);
      const r = await fetch(base, { method: "POST", body: JSON.stringify({ url: "https://www.newco.io/about" }) }).then((x) => x.json());
      expect(r.domain).toBe("newco.io");
      expect(r.posts.x).toContain("Powered by Olostep");
      expect((await fetch(base).then((x) => x.json())).map((x: { domain: string }) => x.domain)).toContain("newco.io");
      const png = await fetch(`${base}/newco.io.png?download`);
      expect(png.status).toBe(200);
      expect(png.headers.get("content-type")).toBe("image/png");
      expect(png.headers.get("content-disposition")).toContain("where-newco.io-fits.png");
      expect((await fetch(`${base}/..%2Fmap.yaml.png`)).status).not.toBe(200);
      expect((await fetch(`${base}/newco.io`, { method: "DELETE" })).status).toBe(200);
      expect(fs.existsSync(path.join(dir, "fit", "newco.io.png"))).toBe(false);
      expect((await fetch(`${base}/newco.io`, { method: "DELETE" })).status).toBe(404);
    } finally {
      await srv.close();
    }
  }, 60_000);
});

describe("check my company", () => {
  const deps = () => ({ web: new FakeWebClient({ invent: true }), llm: new FakeLlmProvider() });

  it("picks the pages that say most: pricing, features and AI for competitors, more of your own site", () => {
    const urls = ["https://acme.com/", "https://acme.com/about", "https://acme.com/pricing", "https://acme.com/product", "https://acme.com/ai", "https://other.com/pricing"];
    expect(pickCheckPages(urls, "acme.com")).toEqual(["https://acme.com/pricing", "https://acme.com/product", "https://acme.com/ai"]);

    const mine = [
      "https://acme.com/",
      "https://acme.com/features",
      "https://acme.com/features/ai-agents",
      "https://acme.com/blog/ai-news",
      "https://acme.com/de/features",
      "https://acme.com/privacy",
      "https://acme.com/logo.png",
      "https://acme.com/team",
      "https://acme.com/pricing",
      "https://elsewhere.com/features",
    ];
    const picked = pickYourPages(mine, "acme.com", new Set(["https://acme.com/pricing"]));
    expect(picked).toContain("https://acme.com/features");
    expect(picked).toContain("https://acme.com/features/ai-agents");
    for (const skip of ["blog", "/de/", "privacy", "logo", "team", "elsewhere", "pricing"]) expect(picked.join(" ")).not.toContain(skip);
    expect(pickYourPages(mine, "acme.com", new Set(), 1)).toHaveLength(1);
  });

  it("checks a site end to end: competitors read, every claim cited, AI gaps first, the credit in the report", async () => {
    const steps: string[] = [];
    const r = await runCheck("https://www.acme-flags.io/pricing", deps(), { competitors: 5, onProgress: (e) => steps.push(e.step) });
    expect(r.domain).toBe("acme-flags.io");
    expect(r.url).toBe("https://www.acme-flags.io/");
    expect(r.competitors.length).toBeGreaterThanOrEqual(2);
    expect(r.competitors.length).toBeLessThanOrEqual(5);
    expect(r.competitors.map((c) => c.domain)).not.toContain("acme-flags.io");
    expect(new Set(steps)).toEqual(new Set(["site", "competitors", "read", "extract", "compare"]));
    // More of your own site is read than the homepage alone.
    expect(r.you.pages.length).toBeGreaterThan(1);

    const pages = new Map([r.you, ...r.competitors].map((c) => [c.domain, new Set(c.pages)]));
    for (const c of r.capabilities) {
      for (const x of c.competitors) expect(pages.get(x.domain)?.has(x.source), `${c.name} / ${x.domain}`).toBe(true);
      if (c.you.has) expect(pages.get(r.domain)?.has(c.you.source!)).toBe(true);
    }
    expect(r.behind.length).toBeGreaterThan(0);
    const firstOther = r.behind.findIndex((g) => !g.ai);
    if (firstOther >= 0) expect(r.behind.slice(firstOther).every((g) => !g.ai)).toBe(true);
    expect(r.behind.every((g) => g.total === r.competitors.length && g.count === g.competitors.length)).toBe(true);
    expect(r.improvements.length).toBeGreaterThan(0);
    expect(r.cost.olostepCredits).toBeGreaterThan(0);

    const md = checkMarkdown(r);
    expect(md).toContain("Powered by Olostep");
    expect(md).toContain(r.behind[0].capability);
  }, 60_000);

  it("refuses what is not a public site, and says plainly when a site cannot be read", async () => {
    await expect(runCheck("javascript:alert(1)", deps())).rejects.toThrow(/not a website address/);
    await expect(runCheck("blocked-site.io", { web: new FakeWebClient(), llm: new FakeLlmProvider() })).rejects.toThrow(CheckError);
  });

  it("keeps only cited claims, and adds a pricing gap from the facts", () => {
    const co = (domain: string, pricing: string) => ({
      cp: { domain, url: `https://${domain}/`, pages: [{ url: `https://${domain}/`, markdown: "x" }, { url: `https://${domain}/ai`, markdown: "x" }] } as CompanyPages,
      co: {
        name: domain.split(".")[0],
        domain,
        url: `https://${domain}/`,
        description: { value: "", source: "" },
        productType: { value: "", source: "" },
        pricing: { value: pricing, source: `https://${domain}/` },
        audience: { value: "", source: "" },
        openSource: { value: "unknown", source: "" },
        pages: [],
      } as never,
    });
    const you = co("me.io", "paid");
    const rivals = [co("a.io", "free"), co("b.io", "freemium"), co("c.io", "paid"), co("d.io", "paid")];
    const r = assemble({
      domain: "me.io",
      url: "https://me.io/",
      market: "flags",
      summary: "s",
      you: you.cp,
      rivals: rivals.map((x) => x.cp),
      youCo: you.co,
      rivalCos: rivals.map((x) => x.co),
      cmp: {
        capabilities: [
          {
            name: "AI copilot",
            ai: true,
            you: { has: false, source: "" },
            competitors: [
              { domain: "a.io", source: "https://a.io/ai/" }, // trailing slash still matches a page read
              { domain: "www.b.io", source: "https://b.io/" },
              { domain: "c.io", source: "https://c.io/never-read" }, // not a page we read
              { domain: "ghost.io", source: "https://ghost.io/" }, // not a competitor we read
            ],
          },
          { name: "Invented", ai: false, you: { has: false, source: "" }, competitors: [{ domain: "a.io", source: "https://made.up/" }] },
          { name: "Webhooks", ai: false, you: { has: true, source: "https://me.io/nowhere" }, competitors: [] },
        ],
        improvements: [
          { capability: "AI copilot", title: "Ship a copilot", why: "w", steps: ["one", " "], impact: "high", effort: "large" },
          { capability: "Not a capability", title: "Ignore me", why: "w", steps: [], impact: "low", effort: "small" },
        ],
      },
    });
    const copilot = r.capabilities.find((c) => c.name === "AI copilot")!;
    expect(copilot.competitors.map((c) => c.domain)).toEqual(["a.io", "b.io"]);
    expect(copilot.competitors[0].source).toBe("https://a.io/ai");
    expect(r.capabilities.map((c) => c.name)).not.toContain("Invented");
    // Your "yes" stands even with a loose citation, pointing at your homepage.
    expect(r.capabilities.find((c) => c.name === "Webhooks")!.you).toEqual({ has: true, source: "https://me.io/" });
    expect(r.behind[0]).toMatchObject({ capability: "AI copilot", ai: true, count: 2, total: 4 });
    expect(r.behind[1]).toMatchObject({ capability: "Free plan or free tier", count: 2 });
    expect(r.leads.map((l) => l.capability)).toEqual(["Webhooks"]);
    expect(r.improvements).toEqual([{ capability: "AI copilot", ai: true, title: "Ship a copilot", why: "w", steps: ["one"], impact: "high", effort: "large" }]);
    expect(plainSummary(r)).toContain("AI copilot");
  });

  it("double-checks a gap on your own site before reporting it", async () => {
    const cap = "Webhook alerts";
    class Web extends FakeWebClient {
      async search(query: string, opts: { limit?: number; scrape?: boolean } = {}) {
        if (query.endsWith(cap)) return { id: "s", links: [{ url: "https://acme-flags.io/docs/webhooks", title: "Webhooks" }] };
        return super.search(query, opts);
      }
      async batchScrape(items: { id: string; url: string }[], opts = {}) {
        const res = await super.batchScrape(items, opts);
        for (const it of items) {
          if (it.url.endsWith("/docs/webhooks")) res.pages.set(it.id, { url: it.url, markdown: "# Webhooks\n\nGet webhook alerts on every flag change." });
        }
        return res;
      }
    }
    class Llm extends FakeLlmProvider {
      async compare(market: string, you: CompanyPages, rivals: CompanyPages[]): Promise<CompareResult> {
        const r = await super.compare(market, you, rivals);
        r.capabilities.unshift({ name: cap, ai: false, you: { has: false, source: "" }, competitors: [{ domain: rivals[0].domain, source: rivals[0].pages[0].url }] });
        r.improvements.unshift({ capability: cap, title: "Add webhook alerts", why: "w", steps: [], impact: "high", effort: "small" });
        return r;
      }
    }
    const r = await runCheck("acme-flags.io", { web: new Web({ invent: true }), llm: new Llm() }, { competitors: 4 });
    expect(r.verified.find((v) => v.capability === cap)).toMatchObject({ found: true, source: "https://acme-flags.io/docs/webhooks" });
    expect(r.behind.map((g) => g.capability)).not.toContain(cap);
    expect(r.improvements.map((i) => i.capability)).not.toContain(cap);
    expect(r.capabilities.find((c) => c.name === cap)!.you).toEqual({ has: true, source: "https://acme-flags.io/docs/webhooks" });
    expect(r.you.pages).toContain("https://acme-flags.io/docs/webhooks");
    expect(r.summary).toMatch(/^Compared with/);
    expect(checkMarkdown(r)).toContain("Double-checked on your site");
  }, 60_000);

  it("serves checks over the API: start, list, read, report, remove", async () => {
    const outDir = path.join(tmp, "check-maps");
    const srv = await startServer({ port: 0, outDir, fake: true });
    const api = (p: string, init?: RequestInit) => fetch(`${srv.url}${p}`, init);
    const post = (body: object) => api("/api/jobs", { method: "POST", body: JSON.stringify({ kind: "check", ...body }) });
    try {
      const bad = await post({ url: "javascript:alert(1)" });
      expect(bad.status).toBe(422);
      const { jobId, slug } = await post({ url: "https://www.acme-flags.io/", competitors: 4 }).then((x) => x.json());
      expect(slug).toBe("acme-flags.io");
      // A second check of the same site while the first runs is refused and points at the running one.
      const dup = await post({ url: "acme-flags.io" });
      if (dup.status === 409) expect((await dup.json()).jobId).toBe(jobId);
      for (let i = 0; i < 300; i++) {
        const j = (await api("/api/jobs").then((x) => x.json())).find((x: { id: string }) => x.id === jobId);
        if (j.status !== "running") {
          expect(j.status).toBe("done");
          break;
        }
        await new Promise((ok) => setTimeout(ok, 100));
      }
      const list = await api("/api/checks").then((x) => x.json());
      expect(list[0]).toMatchObject({ domain: "acme-flags.io" });
      expect(list[0].competitors).toBeGreaterThan(0);
      const r = await api("/api/checks/acme-flags.io").then((x) => x.json());
      expect(r.behind.length).toBeGreaterThan(0);
      const md = await api("/api/checks/acme-flags.io/report.md?download");
      expect(md.status).toBe(200);
      expect(md.headers.get("content-disposition")).toContain("attachment");
      expect(await md.text()).toContain("Powered by Olostep");
      expect((await api("/api/checks/..%2Fmap.yaml")).status).not.toBe(200);
      expect((await api("/api/checks/nope.io")).status).toBe(404);
      expect((await api("/api/checks/acme-flags.io", { method: "DELETE" })).status).toBe(200);
      expect(await api("/api/checks").then((x) => x.json())).toEqual([]);
      expect((await api("/api/checks/acme-flags.io", { method: "DELETE" })).status).toBe(404);
    } finally {
      await srv.close();
    }
  }, 60_000);
});

describe("fake demo data", () => {
  it("covers the markets the demo asked for", async () => {
    const { fakeCompanies } = await import("../src/fake/data.js");
    const themes = new Set(fakeCompanies("data tools").map((c) => c.theme));
    expect(themes).toContain("Vector databases");
    expect(themes).toContain("AI voice agents");
    expect(themes).toContain("Headless ecommerce");
  });

  it("keeps every demo company complete and unique", async () => {
    const { fakeCompanies } = await import("../src/fake/data.js");
    const list = fakeCompanies("data tools");
    expect(new Set(list.map((c) => c.name)).size).toBe(list.length);
    for (const c of list) {
      expect(c.name.length).toBeGreaterThan(0);
      expect(c.tagline.length).toBeGreaterThan(0);
      expect(c.pricing.length).toBeGreaterThan(0);
      expect(c.audience.length).toBeGreaterThan(0);
    }
  });
});
