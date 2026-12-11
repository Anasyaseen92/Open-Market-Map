/**
 * "Where do I fit?": place one company on a finished map.
 * Olostep reads the company's site, the same extraction as every company on the map pulls out its facts,
 * and one more model call picks its category and closest competitors. What stands out is worked out here
 * from those facts against the map, so it is never invented.
 */
import fs from "node:fs";
import path from "node:path";
import type { PlaceResult } from "../llm/provider.js";
import { extractFacts } from "../pipeline/extract.js";
import { registrableDomain } from "../pipeline/filter.js";
import type { Deps } from "../pipeline/generate.js";
import { readCompanies } from "../pipeline/read.js";
import { svgToPng } from "../render/png.js";
import { esc, fitText, FONT, textWidth, THEMES } from "../render/svg.js";
import { ensurePoweredBy, inSentence, POWERED_BY, poweredByPill, xLength } from "../share/share.js";
import type { Category, Company, Fact, MarketMap, OpenSource, PricingModel, Theme } from "../types.js";

/** A problem the person can fix (bad address, unreadable site): shown as is. */
export class FitError extends Error {}

export interface FitCompetitor {
  name: string;
  domain: string;
  url: string;
  category: string;
  why: string;
  description: string;
  productType: string;
  pricing: PricingModel;
  audience: string;
  openSource: OpenSource;
}

export interface FitResult {
  url: string;
  domain: string;
  market: string;
  checkedAt: string;
  company: {
    name: string;
    url: string;
    description: Fact;
    productType: Fact;
    pricing: Fact<PricingModel>;
    audience: Fact;
    openSource: Fact<OpenSource>;
    sources: string[];
  };
  /** The category the company already sits in, when it is on the map. */
  onMap: string | null;
  category: { name: string; description: string; others: number; confidence: number; reason: string };
  competitors: FitCompetitor[];
  standouts: string[];
  posts: { x: string; linkedin: string };
  cost: { olostepCredits: number; pagesRead: number; claudeCalls: number };
}

export const FIT_DIR = "fit";
/** Result files are named by domain; anything else in a request path is refused. */
export const FIT_NAME = /^[a-z0-9][a-z0-9.-]{0,252}$/;

/* ------------------------------------------------------------------ input */

/** "acme.com" or "https://www.acme.com/pricing" -> the homepage and its domain. */
export function normalizeCompanyUrl(input: string): { url: string; domain: string } {
  const raw = input.trim();
  if (!raw) throw new FitError("Enter your company's website, like acme.com.");
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new FitError(`"${raw}" is not a website address. Try something like acme.com.`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new FitError("Only http and https websites can be read.");
  const domain = registrableDomain(u.hostname);
  if (!domain) throw new FitError(`"${raw}" is not a public website address. Try something like acme.com.`);
  return { url: `${u.protocol}//${u.hostname}/`, domain };
}

/* ------------------------------------------------------------------ placing */

interface Placed {
  c: Company;
  category: string;
}

interface Me {
  domain: string;
  name: string;
  description: string;
  productType: string;
  pricing: PricingModel;
  audience: string;
  openSource: OpenSource;
}

const isUnknown = (v: string) => !v || /^(unknown|not stated|n\/a|none)$/i.test(v.trim());
const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));

/** How alike two companies look from their facts alone; used when the model's answer is missing or partial. */
function similarity(me: Me, b: Company): number {
  let s = 0;
  const mine = words(`${me.productType} ${me.description}`);
  for (const w of words(`${b.productType.value} ${b.description.value}`)) if (mine.has(w)) s += 1;
  if (!isUnknown(me.audience) && me.audience.toLowerCase() === b.audience.value.toLowerCase()) s += 1;
  if (me.pricing !== "unknown" && me.pricing === b.pricing.value) s += 0.5;
  if (me.openSource === "yes" && b.openSource.value === "yes") s += 0.5;
  return s;
}

export async function placeCompany(
  map: MarketMap,
  input: string,
  deps: Deps,
  opts: { cacheDir?: string; region?: string; onProgress?: (msg: string) => void } = {},
): Promise<FitResult> {
  const { url, domain } = normalizeCompanyUrl(input);
  const all: Placed[] = map.categories.flatMap((k) => k.companies.map((c) => ({ c, category: k.name })));
  if (!all.length) throw new FitError("This map has no companies yet, so there is nothing to compare with.");
  const credits0 = deps.web.credits;
  const calls0 = deps.llm.usage.calls;

  opts.onProgress?.(`Reading ${domain}`);
  const read = await readCompanies(deps.web, [{ domain, url }], { keyPages: true, region: opts.region, cacheDir: opts.cacheDir });
  const pages = read.companies[0];
  if (!pages) {
    const why = read.unreadable[0]?.error ?? "empty page";
    throw new FitError(`Olostep couldn't read ${domain} (${why}). Check the address, or try again in a minute.`);
  }

  opts.onProgress?.("Extracting the facts");
  const { facts } = await extractFacts(deps.llm, map.query, [pages]);
  const e = facts[0];
  if (!e) throw new FitError(`Couldn't pull the facts from ${domain}. Try again in a minute.`);
  const me: Me = {
    domain,
    name: e.name?.trim() || domain,
    description: e.description.value,
    productType: e.productType.value,
    pricing: e.pricing.value,
    audience: e.audience.value,
    openSource: e.openSource.value,
  };
  const onMap = all.find((p) => p.c.domain === domain)?.category ?? null;
  const others = all.filter((p) => p.c.domain !== domain);

  opts.onProgress?.("Placing it on the map");
  let placed: PlaceResult | null = null;
  try {
    placed = await deps.llm.place(map.query, {
      categories: map.categories.map((k) => ({ name: k.name, description: k.description })),
      companies: others.map((p) => ({
        domain: p.c.domain,
        name: p.c.name,
        category: p.category,
        productType: p.c.productType.value,
        audience: p.c.audience.value,
        description: p.c.description.value,
      })),
      company: me,
    });
  } catch {
    placed = null; // placed locally below
  }

  const ranked = others.map((p) => ({ p, score: similarity(me, p.c) })).sort((a, b) => b.score - a.score);
  const byName = new Map(map.categories.map((k) => [k.name.toLowerCase(), k]));
  let category: Category | undefined = placed ? byName.get(placed.category.trim().toLowerCase()) : undefined;
  const modelPlaced = !!category;
  if (!category) {
    // The most similar companies vote for the category.
    const votes = new Map<string, number>();
    for (const r of ranked.slice(0, 7)) votes.set(r.p.category, (votes.get(r.p.category) ?? 0) + 1 + r.score);
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    category = map.categories.find((k) => k.name === best) ?? map.categories.find((k) => k.companies.length) ?? map.categories[0];
  }
  const cat = category;

  // Competitors: the model's picks that are really on the map, topped up from the same category, then the rest.
  const byDomain = new Map(others.map((p) => [p.c.domain, p]));
  const picked: { p: Placed; why: string }[] = [];
  for (const c of placed?.competitors ?? []) {
    const p = byDomain.get(c.domain.trim().toLowerCase().replace(/^www\./, ""));
    if (p && !picked.some((x) => x.p === p)) picked.push({ p, why: c.why.trim() || `Also in ${p.category}` });
    if (picked.length === 5) break;
  }
  const fill = [...ranked.filter((r) => r.p.category === cat.name), ...ranked.filter((r) => r.p.category !== cat.name)];
  for (const r of fill) {
    if (picked.length >= 5) break;
    if (!picked.some((x) => x.p === r.p)) picked.push({ p: r.p, why: `Also in ${r.p.category}` });
  }

  const peers = cat.companies.filter((c) => c.domain !== domain);
  const result: Omit<FitResult, "posts"> = {
    url,
    domain,
    market: map.query,
    checkedAt: new Date().toISOString(),
    company: {
      name: me.name,
      url,
      description: e.description,
      productType: e.productType,
      pricing: e.pricing,
      audience: e.audience,
      openSource: e.openSource,
      sources: pages.pages.map((p) => p.url),
    },
    onMap,
    category: {
      name: cat.name,
      description: cat.description,
      others: peers.length,
      confidence: modelPlaced ? Math.max(0, Math.min(1, placed!.confidence)) : 0.5,
      reason: modelPlaced && placed!.reason.trim() ? placed!.reason.trim() : `Its closest matches on the map are in ${cat.name}.`,
    },
    competitors: picked.map(({ p, why }) => ({
      name: p.c.name,
      domain: p.c.domain,
      url: p.c.url,
      category: p.category,
      why,
      description: p.c.description.value,
      productType: p.c.productType.value,
      pricing: p.c.pricing.value,
      audience: p.c.audience.value,
      openSource: p.c.openSource.value,
    })),
    standouts: findStandouts(me, cat.name, peers, map),
    cost: { olostepCredits: deps.web.credits - credits0, pagesRead: pages.pages.length, claudeCalls: deps.llm.usage.calls - calls0 },
  };
  return { ...result, posts: fitPosts(result, map) };
}

/* ------------------------------------------------------------------ what stands out */

const FREE_START = new Set<string>(["free", "freemium", "open-source"]);
const GENERIC = new Set(["team", "teams", "company", "companies", "business", "businesses", "user", "users", "people", "and", "the", "for", "all", "size", "sizes"]);
/** Meaningful audience words, plural folded: "AI agents, engineering teams" -> {agent, engineering}. */
function audienceWords(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2 && !GENERIC.has(w))
      .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w)),
  );
}

/** Plain comparisons against the other companies in the same category. Every line can be checked on the map. */
export function findStandouts(me: Pick<Me, "pricing" | "audience" | "openSource">, catName: string, peers: Company[], map: MarketMap): string[] {
  const out: string[] = [];
  const n = peers.length;
  if (n === 0) return [`No other company on this map is in ${catName}`];

  if (me.openSource === "yes") {
    const k = peers.filter((p) => p.openSource.value === "yes").length;
    if (k === 0) out.push(`The only open-source option in ${catName}`);
    else if (k <= 2) out.push(`One of ${k + 1} open-source options in ${catName}`);
  }
  if (FREE_START.has(me.pricing)) {
    const k = peers.filter((p) => FREE_START.has(p.pricing.value)).length;
    if (k === 0) out.push(`The only one in ${catName} you can start using for free`);
    else if (k < n / 2) out.push(`One of ${k + 1} in ${catName} you can start using for free`);
  } else if (me.pricing !== "unknown") {
    const k = peers.filter((p) => p.pricing.value === me.pricing).length;
    if (k === 0) out.push(`The only ${me.pricing} pricing in ${catName}`);
  }
  if (!isUnknown(me.audience)) {
    // "AI agents, engineering teams" and "AI agent builders" share an audience: compare meaningful words, not exact text.
    const mine = audienceWords(me.audience);
    const k = peers.filter((p) => [...audienceWords(p.audience.value)].some((w) => mine.has(w))).length;
    const who = me.audience.trim().replace(/,\s*([^,]+)$/, " and $1");
    if (mine.size) out.push(k === 0 ? `The only one in ${catName} built for ${who}` : `Built for ${who}, like ${k} other${k === 1 ? "" : "s"} in ${catName}`);
  }
  const sizes = map.categories.map((k) => k.companies.length);
  const avg = sizes.reduce((a, b) => a + b, 0) / Math.max(sizes.length, 1);
  if (n >= Math.max(6, avg * 1.5)) out.push(`${catName} is crowded: ${n} other companies, against about ${Math.round(avg)} per category on this map`);
  else if (n <= Math.max(2, avg * 0.5)) out.push(`${catName} is thin: only ${n} other ${n === 1 ? "company" : "companies"}, so there is room to stand out`);
  return out.slice(0, 4);
}

/* ------------------------------------------------------------------ posts */

const joinNames = (ns: string[]) => (ns.length <= 1 ? ns.join("") : `${ns.slice(0, -1).join(", ")} and ${ns[ns.length - 1]}`);
const companyCount = (map: MarketMap) => map.categories.reduce((n, k) => n + k.companies.length, 0);

/** Ready-to-post text; both always end with "Powered by Olostep". */
export function fitPosts(r: Omit<FitResult, "posts">, map: MarketMap): { x: string; linkedin: string } {
  const q = inSentence(map.query);
  const n = companyCount(map);
  const name = r.company.name;
  const head = `Where does ${name} fit in the ${q} market?`;
  const names = r.competitors.map((c) => c.name);

  // X: as many competitors and as much detail as fit in 280 characters.
  let x = `${head}\n\n${name} sits in ${r.category.name}.\n\n${POWERED_BY}`;
  search: for (let k = Math.min(3, names.length); k >= 0; k--) {
    for (const standout of [r.standouts[0], undefined]) {
      const body = `I mapped ${n} companies from the live web. ${name} sits in ${r.category.name}${k ? `, next to ${joinNames(names.slice(0, k))}` : ""}.`;
      const candidate = [head, body, standout ? `${standout}.` : "", POWERED_BY].filter(Boolean).join("\n\n");
      if (xLength(candidate) <= 280) {
        x = candidate;
        break search;
      }
    }
  }

  const linkedin = [
    head,
    `I mapped ${n} companies across ${map.categories.length} categories from the live web, then placed ${name} on the map.`,
    `Category: ${r.category.name}. ${r.category.reason}`,
    r.competitors.length ? `Closest competitors:\n${r.competitors.map((c) => `• ${c.name}: ${c.why}`).join("\n")}` : "",
    r.standouts.length ? `What stands out:\n${r.standouts.map((s) => `• ${s}`).join("\n")}` : "",
    `Olostep searched the web and read every company's website. Every fact links back to the page it came from.`,
    POWERED_BY,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { x: ensurePoweredBy(x), linkedin: ensurePoweredBy(linkedin) };
}

/* ------------------------------------------------------------------ card */

function wrap(text: string, size: number, maxW: number, maxLines: number, bold = false): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const test = cur ? `${cur} ${w}` : w;
    if (cur && textWidth(test, size, bold) > maxW) {
      lines.push(cur);
      cur = w;
    } else cur = test;
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const rest = lines.slice(maxLines - 1).join(" ");
    lines.length = maxLines - 1;
    lines.push(fitText(`${rest}`, size, maxW, bold).replace(/…?$/, "…"));
  }
  return lines.map((l) => fitText(l, size, maxW, bold));
}

/** 1200 x 630 card for the post: the category, the closest competitors and "Powered by Olostep". */
export function renderFitCard(r: FitResult, theme: Theme = "light"): string {
  const t = THEMES[theme] ?? THEMES.light;
  const W = 1200;
  const H = 630;
  const P = 64;
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${esc(FONT)}">`);
  out.push(`<rect width="${W}" height="${H}" fill="${t.bg}"/>`);
  out.push(`<rect x="0" y="0" width="${W}" height="6" fill="${t.accent}"/>`);
  out.push(`<text x="${P}" y="${P + 22}" font-size="16" font-weight="700" letter-spacing="2.4" fill="${t.accent}">WHERE IT FITS</text>`);
  out.push(`<text x="${P}" y="${P + 80}" font-size="52" font-weight="700" fill="${t.text}">${esc(fitText(r.company.name, 52, W - 2 * P, true))}</text>`);
  out.push(`<text x="${P}" y="${P + 122}" font-size="24" fill="${t.muted}">${esc(fitText(`in the ${inSentence(r.market)} market`, 24, W - 2 * P))}</text>`);

  const top = 226;
  const h = 300;
  // Left: the category, why, and what stands out.
  const lw = 500;
  out.push(`<rect x="${P}" y="${top}" width="${lw}" height="${h}" rx="14" fill="${t.card}" stroke="${t.border}"/>`);
  out.push(`<text x="${P + 24}" y="${top + 40}" font-size="14" font-weight="700" letter-spacing="1.6" fill="${t.faint}">CATEGORY</text>`);
  out.push(`<text x="${P + 24}" y="${top + 80}" font-size="30" font-weight="700" fill="${t.accent}">${esc(fitText(r.category.name, 30, lw - 48, true))}</text>`);
  const reason = wrap(r.category.reason, 18, lw - 48, 3);
  reason.forEach((line, i) => {
    out.push(`<text x="${P + 24}" y="${top + 118 + i * 26}" font-size="18" fill="${t.muted}">${esc(line)}</text>`);
  });
  // What stands out: each line may wrap once; draw only what fits in the panel.
  let y = top + 118 + reason.length * 26 + 30;
  for (const s of r.standouts.slice(0, 2)) {
    const lines = wrap(s, 17, lw - 72, 2, true);
    if (y + (lines.length - 1) * 24 > top + h - 22) break;
    out.push(`<circle cx="${P + 30}" cy="${y - 6}" r="4" fill="${t.accent}"/>`);
    lines.forEach((line, i) => {
      out.push(`<text x="${P + 44}" y="${y + i * 24}" font-size="17" font-weight="600" fill="${t.text}">${esc(line)}</text>`);
    });
    y += lines.length * 24 + 12;
  }

  // Right: closest competitors.
  const rx = P + lw + 20;
  const rw = W - P - rx;
  out.push(`<rect x="${rx}" y="${top}" width="${rw}" height="${h}" rx="14" fill="${t.card}" stroke="${t.border}"/>`);
  out.push(`<text x="${rx + 24}" y="${top + 40}" font-size="14" font-weight="700" letter-spacing="1.6" fill="${t.faint}">CLOSEST COMPETITORS</text>`);
  r.competitors.slice(0, 5).forEach((c, i) => {
    const y = top + 86 + i * 46;
    if (i) out.push(`<line x1="${rx + 24}" y1="${y - 30}" x2="${rx + rw - 24}" y2="${y - 30}" stroke="${t.border}"/>`);
    const meta = fitText(c.category, 15, 200);
    out.push(`<text x="${rx + rw - 24}" y="${y}" font-size="15" fill="${t.muted}" text-anchor="end">${esc(meta)}</text>`);
    out.push(`<text x="${rx + 24}" y="${y}" font-size="20" font-weight="600" fill="${t.text}">${esc(fitText(c.name, 20, rw - 48 - textWidth(meta, 15) - 16, true))}</text>`);
  });

  const fy = H - 44;
  out.push(`<text x="${P}" y="${fy}" font-size="18" fill="${t.muted}">Every fact linked to its source</text>`);
  out.push(poweredByPill(t, W - P, fy));
  out.push(`</svg>`);
  return out.join("\n");
}

/* ------------------------------------------------------------------ files */

/** Saves the result and its card next to the map: fit/<domain>.json and fit/<domain>.png. */
export function writeFit(dir: string, map: MarketMap, r: FitResult): string[] {
  const d = path.join(dir, FIT_DIR);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `${r.domain}.json`), JSON.stringify(r, null, 2));
  fs.writeFileSync(path.join(d, `${r.domain}.png`), svgToPng(renderFitCard(r, map.theme)));
  return [`${FIT_DIR}/${r.domain}.json`, `${FIT_DIR}/${r.domain}.png`];
}

/** Earlier checks for this map, newest first. */
export function listFits(dir: string): FitResult[] {
  const d = path.join(dir, FIT_DIR);
  if (!fs.existsSync(d)) return [];
  const out: FitResult[] = [];
  for (const f of fs.readdirSync(d)) {
    if (!f.endsWith(".json")) continue;
    try {
      out.push(JSON.parse(fs.readFileSync(path.join(d, f), "utf8")));
    } catch {
      /* skip a damaged file */
    }
  }
  return out.sort((a, b) => b.checkedAt.localeCompare(a.checkedAt));
}

export function deleteFit(dir: string, domain: string): boolean {
  if (!FIT_NAME.test(domain)) return false;
  let found = false;
  for (const ext of [".json", ".png"]) {
    const f = path.join(dir, FIT_DIR, `${domain}${ext}`);
    if (fs.existsSync(f)) {
      fs.rmSync(f);
      found = true;
    }
  }
  return found;
}
