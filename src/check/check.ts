/**
 * "Check my company": paste your site, get your competitors and where you are behind.
 * Olostep reads your site, searches for who you compete with and reads their sites; the model lists the
 * capabilities buyers compare on, citing the page that shows each one. Claims are kept only when they point at
 * a page that was really read. Gaps, AI gaps and leads are then counted here from those claims.
 */
import fs from "node:fs";
import path from "node:path";
import { FitError, normalizeCompanyUrl } from "../fit/fit.js";
import type { CompanyPages, Extracted } from "../llm/provider.js";
import { discover } from "../pipeline/discover.js";
import { extractFacts } from "../pipeline/extract.js";
import { dedupeAndFilter, registrableDomain } from "../pipeline/filter.js";
import { pMap } from "../util.js";
import type { Deps } from "../pipeline/generate.js";
import { pageLinks, readCompanies } from "../pipeline/read.js";
import { OLOSTEP_URL, POWERED_BY } from "../share/share.js";
import type { Fact, OpenSource, PricingModel, ProgressEvent, ProgressFn } from "../types.js";

/** Something the person can fix or retry; shown as is. */
export class CheckError extends FitError {}

export const CHECKS_DIR = ".checks";
export const CHECK_NAME = /^[a-z0-9][a-z0-9.-]{0,252}$/;

export interface CheckCompany {
  name: string;
  domain: string;
  url: string;
  description: Fact;
  productType: Fact;
  pricing: Fact<PricingModel>;
  audience: Fact;
  openSource: Fact<OpenSource>;
  /** Every page read for this company. */
  pages: string[];
}

export interface CheckCapability {
  name: string;
  ai: boolean;
  you: { has: boolean; source?: string };
  competitors: { domain: string; source: string }[];
}

export interface CheckGap {
  capability: string;
  ai: boolean;
  count: number;
  total: number;
  competitors: { domain: string; name: string; source: string }[];
}

export interface CheckLead {
  capability: string;
  ai: boolean;
  source: string;
  others: number;
}

export interface CheckImprovement {
  capability: string;
  ai: boolean;
  title: string;
  why: string;
  steps: string[];
  impact: "high" | "medium" | "low";
  effort: "small" | "medium" | "large";
}

export interface CheckResult {
  domain: string;
  url: string;
  checkedAt: string;
  market: string;
  you: CheckCompany;
  competitors: CheckCompany[];
  summary: string;
  capabilities: CheckCapability[];
  /** Capabilities competitors show that your pages do not mention, AI first, then by how many competitors. */
  behind: CheckGap[];
  /** Capabilities you show that few or no competitors do. */
  leads: CheckLead[];
  improvements: CheckImprovement[];
  /** Each possible gap was searched for on your own site before it was reported. */
  verified: { capability: string; found: boolean; source?: string; quote?: string }[];
  cost: { olostepCredits: number; searches: number; pagesRead: number; claudeCalls: number; ms: number };
}

/* ------------------------------------------------------------------ pages */

/** For a comparison the pricing, features and AI pages say most; about pages say little. */
export function pickCheckPages(urls: string[], domain: string): string[] {
  const same: { u: string; p: string }[] = [];
  for (const u of urls) {
    if (registrableDomain(u) !== domain) continue;
    try {
      const p = new URL(u).pathname.toLowerCase();
      if (p !== "/" && p !== "") same.push({ u, p });
    } catch {
      /* not a URL */
    }
  }
  const find = (exact: RegExp, loose: RegExp) => (same.find((x) => exact.test(x.p)) ?? same.find((x) => loose.test(x.p)))?.u;
  const picks = [
    find(/^\/(pricing|plans)\/?$/, /\/(pricing|plans)(\/|$)/),
    find(/^\/(features|product|products|platform|solutions)\/?$/, /\/(features|product|platform)(\/|$)/),
    find(/^\/(ai|ai-[\w-]+|[\w-]+-ai|copilot|assistant|agents?)\/?$/, /\/(ai|ai-[\w-]+|[\w-]+-ai|artificial-intelligence|copilot|assistant|agents?)(\/|$)/),
  ];
  return [...new Set(picks.filter((u): u is string => !!u))].slice(0, 3);
}

const SKIP_PATH = /\/(blog|news|press|careers|jobs|legal|privacy|terms|cookies?|login|log-in|signin|sign-in|signup|sign-up|auth|dashboard|account|cdn-cgi|wp-content|static|assets|tag|tags|author|category)(\/|$)|\.(png|jpe?g|gif|svg|webp|pdf|zip|xml|json|css|js)$/;
/** Translated copies of pages say nothing new: /it/..., /pt-br/... */
const LOCALE = /^\/(de|fr|es|it|pt|pt-br|ja|zh|zh-cn|zh-tw|ko|nl|ru|tr|pl|sv|da|fi|nb|no|cs|id|vi|th|ar|he|uk|ro|hu|el|bg)(\/|$)/;
const YOUR_WORDS = /(feature|product|platform|pricing|plans|\bai\b|ai-|-ai|agent|mcp|integration|extract|\bapi\b|sdk|solution|use-case|capabilit|security|enterprise|automation|workflow|search|crawl|scrape|monitor)/g;

/**
 * More of your own site than of any competitor's: a gap is only reported when your pages do not show it,
 * so reading too little of your site would invent gaps. Picks up to `n` pages about features, AI, integrations,
 * pricing and the API, shortest paths first.
 */
export function pickYourPages(urls: string[], domain: string, already: Set<string>, n = 8): string[] {
  const scored = new Map<string, number>();
  for (const u of urls) {
    if (registrableDomain(u) !== domain) continue;
    let parsed: URL;
    try {
      parsed = new URL(u);
    } catch {
      continue;
    }
    const p = parsed.pathname.toLowerCase();
    const key = normUrl(`${parsed.origin}${parsed.pathname}`);
    if (p === "/" || SKIP_PATH.test(p) || LOCALE.test(p) || already.has(key) || scored.has(key)) continue;
    const hits = new Set(`${parsed.hostname} ${p}`.match(YOUR_WORDS) ?? []).size;
    if (!hits) continue;
    const depth = p.split("/").filter(Boolean).length;
    scored.set(key, hits * 3 - depth);
  }
  return [...scored].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).slice(0, n).map(([u]) => u);
}

/* ------------------------------------------------------------------ run */

const FREE_START = new Set<string>(["free", "freemium", "open-source"]);
const normDomain = (d: string) =>
  d
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#].*$/, "");
const normUrl = (u: string) => u.trim().replace(/#.*$/, "").replace(/\/+$/, "");

function toCompany(c: CompanyPages, e: Extracted | undefined, fallbackName: string): CheckCompany {
  const home = c.pages[0]?.url ?? c.url;
  const unknown = <T extends string>(v: T) => ({ value: v, source: home });
  return {
    name: e?.name?.trim() || fallbackName,
    domain: c.domain,
    url: c.url,
    description: e?.description ?? unknown(""),
    productType: e?.productType ?? unknown("unknown"),
    pricing: e?.pricing ?? unknown<PricingModel>("unknown"),
    audience: e?.audience ?? unknown("unknown"),
    openSource: e?.openSource ?? unknown<OpenSource>("unknown"),
    pages: c.pages.map((p) => p.url),
  };
}

export async function runCheck(
  input: string,
  deps: Deps,
  opts: { competitors?: number; market?: string; region?: string; cacheDir?: string; onProgress?: ProgressFn } = {},
): Promise<CheckResult> {
  const t0 = Date.now();
  const { url, domain } = normalizeCompanyUrl(input);
  const credits0 = deps.web.credits;
  const calls0 = deps.llm.usage.calls;
  const want = Math.max(3, Math.min(12, Math.round(opts.competitors ?? 8)));
  const say = (step: ProgressEvent["step"], message: string, progress: number) => opts.onProgress?.({ step, message, progress });
  const read = { region: opts.region, cacheDir: opts.cacheDir, keyPages: true, pickPages: pickCheckPages };

  // 1. Your site.
  say("site", `Reading ${domain}`, 0.02);
  const mine = await readCompanies(deps.web, [{ domain, url }], read);
  const you = mine.companies[0];
  if (!you) {
    throw new CheckError(`Olostep couldn't read ${domain} (${mine.unreadable[0]?.error ?? "empty page"}). Check the address, or try again in a minute.`);
  }
  // Olostep's site map lists the rest of your site; it runs while competitors are searched and read.
  const siteMap = deps.web.map(url, { topN: 200 }).catch(() => [] as string[]);
  say("site", "Working out your market", 0.1);
  const prof = await deps.llm.profile(you);
  const name = prof.name.trim() || domain;
  const market = (opts.market?.trim() || prof.market.trim() || name).slice(0, 80);

  // 2. Who you compete with.
  const queries = [`${name} alternatives`, `${name} competitors`, `best ${market} tools`, `${market} companies`];
  say("competitors", `Searching for companies like ${name} in ${market}`, 0.14);
  const found = await discover(deps.web, market, {
    queries: queries.length,
    queryList: queries,
    region: opts.region,
    maxListPages: 4,
    onProgress: (m, f) => say("competitors", m, 0.14 + 0.2 * f),
  });
  const pool = dedupeAndFilter(found.raw, new Set([domain])).slice(0, 40);
  let kept = pool;
  if (pool.length > want) {
    say("competitors", `Screening ${pool.length} sites for real competitors`, 0.35);
    try {
      const keep = new Set((await deps.llm.screen(market, pool.map((c) => ({ domain: c.domain, hint: c.hint })))).map(normDomain));
      const k = pool.filter((c) => keep.has(c.domain));
      if (k.length >= Math.min(3, pool.length)) kept = k;
    } catch {
      /* keep the unscreened pool */
    }
  }
  if (!kept.length) throw new CheckError(`Couldn't find companies that compete with ${name} in "${market}". Try again, or type the market yourself.`);

  // 3. Their sites (a few spares, since some sites block readers).
  const targets = kept.slice(0, want + 3).map((c) => ({ domain: c.domain, url: c.url }));
  say("read", `Reading ${targets.length} competitor sites`, 0.4);
  const theirs = await readCompanies(deps.web, targets, { ...read, onProgress: (m, f) => say("read", m, 0.4 + 0.25 * f) });
  const rivals = theirs.companies.slice(0, want);
  if (rivals.length < 2) {
    throw new CheckError(`Only ${rivals.length} competitor site could be read, which is not enough to compare. Try again in a minute.`);
  }

  // More of your own pages, so a gap means "not on your site" rather than "not on the two pages we read".
  const seenYours = new Set(you.pages.map((p) => normUrl(p.url)));
  const extra = pickYourPages([...(await siteMap), ...pageLinks(you.pages[0].markdown, you.url)], domain, seenYours);
  if (extra.length) {
    say("read", `Reading ${extra.length} more pages of your site`, 0.65);
    try {
      const more = await deps.web.batchScrape(
        extra.map((u, i) => ({ id: `you${i}`, url: u })),
        { country: opts.region, deadlineMs: 45_000 },
      );
      for (const p of more.pages.values()) {
        if (p.markdown && p.markdown.trim().length >= 40 && !seenYours.has(normUrl(p.url))) {
          seenYours.add(normUrl(p.url));
          you.pages.push({ url: p.url, markdown: p.markdown });
        }
      }
    } catch {
      /* compare with the pages we have */
    }
  }

  // 4. Facts for everyone, then the comparison.
  say("extract", `Extracting facts from ${rivals.length + 1} sites`, 0.67);
  const { facts } = await extractFacts(deps.llm, market, [you, ...rivals]);
  const byDomain = new Map(facts.map((f) => [f.domain, f]));
  say("compare", `Comparing you with ${rivals.length} competitors`, 0.78);
  const cmp = await deps.llm.compare(market, you, rivals);

  // 5. Before calling anything a gap, look for it on your own site once more.
  const verified = await verifyGaps(deps, { name, domain, region: opts.region, you, cmp, say });
  const foundOnSite = new Set(verified.filter((v) => v.found).map((v) => v.capability.toLowerCase()));
  cmp.improvements = cmp.improvements.filter((i) => !foundOnSite.has(i.capability.trim().toLowerCase()));

  const youCo = toCompany(you, byDomain.get(domain), name);
  const rivalCos = rivals.map((r) => toCompany(r, byDomain.get(r.domain), r.domain));
  const result = assemble({ domain, url, market, summary: cmp.summary, you, rivals, youCo, rivalCos, cmp });
  result.verified = verified;
  // The model wrote its summary before the double-check; if a gap turned out to be on your site, rewrite it from the checked results.
  if (verified.some((v) => v.found)) result.summary = plainSummary(result);
  result.cost = {
    olostepCredits: deps.web.credits - credits0,
    searches: found.queries.length,
    pagesRead: you.pages.length + rivals.reduce((n, r) => n + r.pages.length, 0) + found.listPages,
    claudeCalls: deps.llm.usage.calls - calls0,
    ms: Date.now() - t0,
  };
  return result;
}

/** Turns the model's answer into a report, keeping only claims that cite a page that was really read. */
export function assemble(a: {
  domain: string;
  url: string;
  market: string;
  summary: string;
  you: CompanyPages;
  rivals: CompanyPages[];
  youCo: CheckCompany;
  rivalCos: CheckCompany[];
  cmp: { capabilities: { name: string; ai: boolean; you: { has: boolean; source: string }; competitors: { domain: string; source: string }[] }[]; improvements: Omit<CheckImprovement, "ai">[] };
}): CheckResult {
  const pagesOf = new Map([a.you, ...a.rivals].map((c) => [c.domain, new Map(c.pages.map((p) => [normUrl(p.url), p.url]))]));
  const cited = (d: string, s: string) => pagesOf.get(d)?.get(normUrl(s ?? ""));
  const youHome = a.you.pages[0]?.url ?? a.url;
  const rivalSet = new Set(a.rivals.map((r) => r.domain));
  const nameOf = new Map(a.rivalCos.map((r) => [r.domain, r.name]));
  const total = a.rivals.length;

  const capabilities: CheckCapability[] = [];
  const seen = new Set<string>();
  for (const c of a.cmp.capabilities) {
    const nm = c.name.trim();
    if (!nm || seen.has(nm.toLowerCase())) continue;
    seen.add(nm.toLowerCase());
    // A competitor counts only with a page we read; an uncited claim is dropped rather than guessed.
    const comps = new Map<string, string>();
    for (const x of c.competitors) {
      const d = normDomain(x.domain);
      const src = rivalSet.has(d) ? cited(d, x.source) : undefined;
      if (src && !comps.has(d)) comps.set(d, src);
    }
    // For you, the model's "yes" is kept even with a loose citation: a false gap is worse than a missed one.
    const you = c.you.has ? { has: true, source: cited(a.domain, c.you.source) ?? youHome } : { has: false };
    if (!you.has && !comps.size) continue;
    capabilities.push({ name: nm, ai: !!c.ai, you, competitors: [...comps].map(([domain, source]) => ({ domain, source })) });
  }

  const behind: CheckGap[] = capabilities
    .filter((c) => !c.you.has && c.competitors.length)
    .map((c) => ({ capability: c.name, ai: c.ai, count: c.competitors.length, total, competitors: c.competitors.map((x) => ({ ...x, name: nameOf.get(x.domain) ?? x.domain })) }));

  // Pricing from the extracted facts: most competitors let people start free, you do not.
  const free = a.rivalCos.filter((r) => FREE_START.has(r.pricing.value));
  const youPrice = a.youCo.pricing.value;
  const coveredFree = capabilities.some((c) => /free (plan|tier|trial)/i.test(c.name));
  if (!coveredFree && youPrice !== "unknown" && !FREE_START.has(youPrice) && free.length >= Math.ceil(total / 2)) {
    behind.push({
      capability: "Free plan or free tier",
      ai: false,
      count: free.length,
      total,
      competitors: free.map((r) => ({ domain: r.domain, name: r.name, source: r.pricing.source })),
    });
  }
  behind.sort((x, y) => Number(y.ai) - Number(x.ai) || y.count - x.count);

  const leads: CheckLead[] = capabilities
    .filter((c) => c.you.has && c.competitors.length <= Math.floor(total / 4))
    .map((c) => ({ capability: c.name, ai: c.ai, source: c.you.source!, others: c.competitors.length }))
    .sort((x, y) => x.others - y.others || Number(y.ai) - Number(x.ai));

  const capByName = new Map([...capabilities.map((c) => [c.name.toLowerCase(), c.ai] as const), ...behind.map((g) => [g.capability.toLowerCase(), g.ai] as const)]);
  let improvements: CheckImprovement[] = a.cmp.improvements
    .filter((i) => capByName.has(i.capability.trim().toLowerCase()) && i.title.trim())
    .slice(0, 6)
    .map((i) => ({
      capability: i.capability.trim(),
      ai: capByName.get(i.capability.trim().toLowerCase())!,
      title: i.title.trim(),
      why: i.why.trim(),
      steps: i.steps.map((s) => s.trim()).filter(Boolean).slice(0, 4),
      impact: i.impact,
      effort: i.effort,
    }));
  if (!improvements.length) {
    improvements = behind.slice(0, 3).map((g, i) => ({
      capability: g.capability,
      ai: g.ai,
      title: `Close the gap on ${inText(g.capability)}`,
      why: `${g.count} of ${g.total} competitors show ${inText(g.capability)} on their sites; yours does not mention it.`,
      steps: [`Check whether you already offer it; if you do, say so clearly on your site.`, `If not, scope a first version and test it with a few customers.`],
      impact: i === 0 ? "high" : "medium",
      effort: "medium",
    }));
  }

  return {
    domain: a.domain,
    url: a.url,
    checkedAt: new Date().toISOString(),
    market: a.market,
    you: a.youCo,
    competitors: a.rivalCos,
    summary: a.summary.trim(),
    capabilities,
    behind,
    leads,
    improvements,
    verified: [],
    cost: { olostepCredits: 0, searches: 0, pagesRead: 0, claudeCalls: 0, ms: 0 },
  };
}

/** Lower-cases a leading word for use mid-sentence, leaving acronyms like AI, API and SSO alone. */
const inText = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const listOf = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** A summary built only from the checked results. */
export function plainSummary(r: Pick<CheckResult, "market" | "competitors" | "capabilities" | "behind" | "leads">): string {
  const shown = r.capabilities.filter((c) => c.you.has).length;
  const out = [`Compared with ${r.competitors.length} competitors in ${r.market}, your site shows ${shown} of the ${r.capabilities.length} capabilities buyers compare on.`];
  const ai = r.behind.filter((g) => g.ai).map((g) => inText(g.capability));
  const other = r.behind.filter((g) => !g.ai).map((g) => inText(g.capability));
  if (ai.length) out.push(`Competitors show AI capabilities your site does not mention: ${listOf(ai.slice(0, 3))}.`);
  if (other.length) out.push(`You are also behind on ${listOf(other.slice(0, 3))}.`);
  if (!ai.length && !other.length) out.push("We found nothing competitors show that your site does not.");
  if (r.leads.length) out.push(`You lead on ${listOf(r.leads.slice(0, 3).map((l) => inText(l.capability)))}.`);
  return out.join(" ");
}

type Say = (step: ProgressEvent["step"], message: string, progress: number) => void;
const pathOf = (u: string) => {
  try {
    return new URL(u).pathname.toLowerCase();
  } catch {
    return "/";
  }
};

/**
 * Searches the web for "<you> <capability>" for each possible gap; a hit on your own domain is read and checked.
 * When the page shows the capability after all, it stops being a gap and its advice is dropped.
 */
async function verifyGaps(
  deps: Deps,
  a: { name: string; domain: string; region?: string; you: CompanyPages; cmp: { capabilities: { name: string; you: { has: boolean; source: string }; competitors: unknown[] }[] }; say: Say },
): Promise<CheckResult["verified"]> {
  const gaps = a.cmp.capabilities.filter((c) => !c.you.has && c.competitors.length).slice(0, 6);
  if (!gaps.length) return [];
  a.say("compare", `Double-checking ${gaps.length} possible gaps on your own site`, 0.9);
  const have = new Set(a.you.pages.map((p) => normUrl(p.url)));
  const hits = await pMap(gaps, 6, async (g) => {
    try {
      const res = await deps.web.search(`${a.name} ${g.name}`, { limit: 8, country: a.region });
      const hit = res.links.find((l) => registrableDomain(l.url) === a.domain && !have.has(normUrl(l.url)) && !SKIP_PATH.test(pathOf(l.url)));
      return hit ? { capability: g.name, url: hit.url } : null;
    } catch {
      return null;
    }
  });
  const found = hits.filter((h): h is { capability: string; url: string } => !!h);
  const shown = new Map<string, { source: string; quote: string }>();
  if (found.length) {
    const urls = [...new Set(found.map((f) => f.url))];
    try {
      const read = await deps.web.batchScrape(
        urls.map((u, i) => ({ id: `v${i}`, url: u })),
        { country: a.region, deadlineMs: 40_000 },
      );
      const text = new Map<string, { url: string; markdown: string }>();
      urls.forEach((u, i) => {
        const p = read.pages.get(`v${i}`);
        if (p?.markdown && p.markdown.trim().length >= 40) text.set(u, { url: p.url, markdown: p.markdown });
      });
      const items = found.filter((f) => text.has(f.url)).map((f) => ({ capability: f.capability, ...text.get(f.url)! }));
      if (items.length) {
        const v = await deps.llm.verify(a.name, items);
        for (const r of v.results) {
          const item = items.find((i) => i.capability.toLowerCase() === r.capability.trim().toLowerCase());
          if (!r.shown || !item) continue;
          shown.set(item.capability.toLowerCase(), { source: item.url, quote: r.quote.trim() });
          const cap = a.cmp.capabilities.find((c) => c.name.toLowerCase() === item.capability.toLowerCase());
          if (cap) cap.you = { has: true, source: item.url };
          if (!have.has(normUrl(item.url))) {
            have.add(normUrl(item.url));
            a.you.pages.push({ url: item.url, markdown: item.markdown });
          }
        }
      }
    } catch {
      /* keep the gaps as they are */
    }
  }
  return gaps.map((g) => {
    const s = shown.get(g.name.toLowerCase());
    return s ? { capability: g.name, found: true, source: s.source, quote: s.quote } : { capability: g.name, found: false };
  });
}

/* ------------------------------------------------------------------ report */

const PRICE: Record<string, string> = {
  free: "Free",
  freemium: "Freemium",
  paid: "Paid",
  "usage-based": "Usage-based",
  "contact-sales": "Contact sales",
  "open-source": "Open source",
  unknown: "Not stated",
};
const cell = (s: string) => s.replace(/\|/g, "/").replace(/\s+/g, " ").trim();
const shown = (v: string) => (!v || /^(unknown|not stated)$/i.test(v) ? "Not stated" : v);

/** A Markdown copy of the report, to keep or share with the team. */
export function checkMarkdown(r: CheckResult): string {
  const date = r.checkedAt.slice(0, 10);
  const gaps = (list: CheckGap[]) =>
    list.length
      ? list.map((g) => `- **${g.capability}**: ${g.count} of ${g.total} competitors (${g.competitors.map((c) => `[${c.name}](${c.source})`).join(", ")})`).join("\n")
      : "- None found.";
  const ai = r.behind.filter((g) => g.ai);
  const other = r.behind.filter((g) => !g.ai);
  const lines = [
    `# ${r.you.name} vs. competitors in ${r.market}`,
    `Checked ${date} · ${r.competitors.length} competitors · ${r.cost.pagesRead} pages read with Olostep`,
    `## Summary\n\n${r.summary}`,
    `## AI your competitors show that your site does not mention\n\n${gaps(ai)}`,
    `## Where you are behind\n\n${gaps(other)}`,
    `## What to improve first\n\n${r.improvements
      .map((i, n) => `${n + 1}. **${i.title}** (impact: ${i.impact}, effort: ${i.effort}${i.ai ? ", AI" : ""})\n   ${i.why}\n${i.steps.map((s) => `   - ${s}`).join("\n")}`)
      .join("\n")}`,
    `## Double-checked on your site\n\n${
      r.verified.length
        ? r.verified.map((v) => `- ${v.capability}: ${v.found ? `found on [your site](${v.source})${v.quote ? `, "${v.quote}"` : ""}` : "not found"}`).join("\n")
        : "- Nothing to double-check."
    }`,
    `## Where you lead\n\n${r.leads.length ? r.leads.map((l) => `- **${l.capability}**: ${l.others === 0 ? "no competitor shows this" : `only ${l.others} competitor${l.others === 1 ? "" : "s"} show this`} ([source](${l.source}))`).join("\n") : "- Nothing only you show."}`,
    `## Capability comparison\n\n| Capability | You | ${r.competitors.map((c) => cell(c.name)).join(" | ")} |\n|---|---|${r.competitors.map(() => "---").join("|")}|\n${r.capabilities
      .map((c) => {
        const has = new Set(c.competitors.map((x) => x.domain));
        return `| ${cell(c.name)}${c.ai ? " (AI)" : ""} | ${c.you.has ? "Yes" : "-"} | ${r.competitors.map((x) => (has.has(x.domain) ? "Yes" : "-")).join(" | ")} |`;
      })
      .join("\n")}`,
    `## Competitors\n\n| Company | What it does | Pricing | Audience |\n|---|---|---|---|\n${r.competitors
      .map((c) => `| [${cell(c.name)}](${c.url}) | ${cell(shown(c.description.value))} | ${PRICE[c.pricing.value] ?? c.pricing.value} | ${cell(shown(c.audience.value))} |`)
      .join("\n")}`,
    `---\n\n"Not mentioned" means the pages we read do not show it, not that you do not offer it. Check before acting.\n\n${POWERED_BY}: ${OLOSTEP_URL.replace("medium=share", "medium=check")}`,
    "",
  ];
  return lines.join("\n\n");
}

/* ------------------------------------------------------------------ files */

const fileOf = (outDir: string, domain: string) => path.join(outDir, CHECKS_DIR, `${domain}.json`);

export function writeCheck(outDir: string, r: CheckResult): string {
  fs.mkdirSync(path.join(outDir, CHECKS_DIR), { recursive: true });
  const f = fileOf(outDir, r.domain);
  fs.writeFileSync(f, JSON.stringify(r, null, 2));
  return f;
}

export function readCheck(outDir: string, domain: string): CheckResult | null {
  if (!CHECK_NAME.test(domain)) return null;
  try {
    const r: CheckResult = JSON.parse(fs.readFileSync(fileOf(outDir, domain), "utf8"));
    // Checks saved before the summary was rebuilt after the double-check could still name gaps found on your site.
    if (r.verified?.some((v) => v.found) && !r.summary.startsWith("Compared with")) r.summary = plainSummary(r);
    return r;
  } catch {
    return null;
  }
}

export interface CheckSummary {
  domain: string;
  name: string;
  market: string;
  checkedAt: string;
  competitors: number;
  behind: number;
  aiGaps: number;
}

/** Earlier checks, newest first. */
export function listChecks(outDir: string): CheckSummary[] {
  const d = path.join(outDir, CHECKS_DIR);
  if (!fs.existsSync(d)) return [];
  const out: CheckSummary[] = [];
  for (const f of fs.readdirSync(d)) {
    if (!f.endsWith(".json")) continue;
    try {
      const r: CheckResult = JSON.parse(fs.readFileSync(path.join(d, f), "utf8"));
      out.push({
        domain: r.domain,
        name: r.you.name,
        market: r.market,
        checkedAt: r.checkedAt,
        competitors: r.competitors.length,
        behind: r.behind.length,
        aiGaps: r.behind.filter((g) => g.ai).length,
      });
    } catch {
      /* skip a damaged file */
    }
  }
  return out.sort((a, b) => b.checkedAt.localeCompare(a.checkedAt));
}

export function deleteCheck(outDir: string, domain: string): boolean {
  if (!CHECK_NAME.test(domain)) return false;
  const f = fileOf(outDir, domain);
  if (!fs.existsSync(f)) return false;
  fs.rmSync(f);
  return true;
}
