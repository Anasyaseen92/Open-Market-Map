/**
 * The prompts sent to Claude. Kept apart from the client so the "How it was built" guide
 * shows developers exactly the text the pipeline sends.
 */
import type { ClusterInput, CompanyPages, PlaceInput, ScreenInput } from "./provider.js";

/** Per-page character budget for the competitor comparison, where up to 13 sites share one prompt. */
export const COMPARE_CHARS = { home: 4000, other: 2000 };
/** Your own pages get more room: a gap is only reported when they do not show something. */
export const COMPARE_YOU_CHARS = { home: 5000, other: 3000 };

/** Per-page character budget sent to the model; homepages are long, the top carries the pitch. */
export const PAGE_CHARS = { home: 5000, other: 2500 };

export interface Prompt {
  system: string;
  user: string;
}

export function screenPrompt(query: string, candidates: ScreenInput[]): Prompt {
  const system =
    `You screen web domains for a market map of "${query}". Keep a domain if it is probably a company or product ` +
    `that itself offers something in this market (including big companies with a relevant product). ` +
    `Drop blogs, personal sites, media and news, directories and "best tools" list sites, review and comparison sites, ` +
    `research publishers, market-research reports, agencies and consultancies, job boards, and unrelated businesses. ` +
    `When unsure, keep it.`;
  const list = candidates.map((c) => `- ${c.domain}${c.hint ? ` | ${c.hint.slice(0, 90)}` : ""}`).join("\n");
  return { system, user: `Domains (domain | title seen on the web):\n${list}\n\nReturn the domains to keep, copied exactly.` };
}

export function extractPrompt(query: string, companies: CompanyPages[]): Prompt {
  const system =
    `You classify company websites for a market map of "${query}". ` +
    `Use only the page text you are given; never invent facts. ` +
    `For each fact, "source" must be one of the URLs given for that company. ` +
    `If a fact is not stated, use "unknown" (or a short best reading of the page) and cite the homepage.`;
  const blocks = companies.map((c) => {
    const pages = c.pages
      .map((p, i) => `<page url="${p.url}">\n${p.markdown.slice(0, i === 0 ? PAGE_CHARS.home : PAGE_CHARS.other)}\n</page>`)
      .join("\n");
    return `<company domain="${c.domain}" homepage="${c.url}">\n${pages}\n</company>`;
  });
  const user =
    `Extract facts for each of these ${companies.length} companies. Return one entry per company, ` +
    `with "domain" copied exactly.\n\n${blocks.join("\n\n")}`;
  return { system, user };
}

export function clusterPrompt(query: string, companies: ClusterInput[], fixed?: { name: string; description: string }[]): Prompt {
  const list = companies.map((c) => `- ${c.domain} | ${c.name} | ${c.productType} | ${c.description}`).join("\n");
  const categoryRule = fixed?.length
    ? `Use exactly these categories (names copied exactly):\n${fixed.map((c) => `- ${c.name}: ${c.description}`).join("\n")}`
    : `Propose 5 to 10 categories that split this market the way an analyst would: mutually exclusive, ` +
      `named in 1-4 words, each with a one-sentence description. Avoid a catch-all "Other" unless unavoidable.`;
  const system = `You are a market analyst building a market map of "${query}".`;
  const user =
    `${categoryRule}\n\nThen assign every company below to exactly one category, with a confidence from 0 to 1 ` +
    `(below 0.6 means it could fit elsewhere). Copy each domain exactly.\n\nCompanies (domain | name | type | description):\n${list}`;
  return { system, user };
}

export function placePrompt(query: string, input: PlaceInput): Prompt {
  const c = input.company;
  const system =
    `You are a market analyst. You place one company on an existing market map of "${query}". ` +
    `Use only the facts given; never invent facts about any company.`;
  const cats = input.categories.map((k) => `- ${k.name}: ${k.description}`).join("\n");
  const list = input.companies.map((k) => `- ${k.domain} | ${k.name} | ${k.category} | ${k.productType} | ${k.audience} | ${k.description}`).join("\n");
  const facts = [
    `- domain: ${c.domain}`,
    `- name: ${c.name}`,
    `- what it does: ${c.description}`,
    `- type: ${c.productType}`,
    `- pricing: ${c.pricing}`,
    `- audience: ${c.audience}`,
    `- open source: ${c.openSource}`,
  ].join("\n");
  const user =
    `Categories on the map:\n${cats}\n\n` +
    `Companies on the map (domain | name | category | type | audience | description):\n${list}\n\n` +
    `The company to place:\n${facts}\n\n` +
    `Pick the one category it fits best (name copied exactly), with a confidence from 0 to 1 and a one-sentence reason. ` +
    `Then pick up to 5 companies from the map that compete with it most directly, closest first, each with a short reason ` +
    `naming what they share. Copy domains exactly and never pick ${c.domain} itself.`;
  return { system, user };
}

function siteBlock(c: CompanyPages, role: string, chars: { home: number; other: number }): string {
  const pages = c.pages.map((p, i) => `<page url="${p.url}">\n${p.markdown.slice(0, i === 0 ? chars.home : chars.other)}\n</page>`).join("\n");
  return `<company role="${role}" domain="${c.domain}" homepage="${c.url}">\n${pages}\n</company>`;
}

export function profilePrompt(company: CompanyPages): Prompt {
  const system = `You read a company's website and say what it is. Use only the page text given; never invent facts.`;
  const user =
    `${siteBlock(company, "company", PAGE_CHARS)}\n\n` +
    `Give the company's name, one sentence on what it does, and its market as 2-5 words a buyer would type into a search ` +
    `to find companies like it (for example "AI web scraping" or "feature flag platforms"). Name the market, not the company.`;
  return { system, user };
}

export function comparePrompt(market: string, you: CompanyPages, competitors: CompanyPages[]): Prompt {
  const system =
    `You write a competitive review for one company in the "${market}" market, comparing it with its competitors. ` +
    `Use only the page text given. A capability counts for a company only if that company's own pages show it, ` +
    `and you must cite the URL of that page. Never invent capabilities, numbers, customers or prices.`;
  const blocks = [siteBlock(you, "you", COMPARE_YOU_CHARS), ...competitors.map((c) => siteBlock(c, "competitor", COMPARE_CHARS))];
  const user =
    `${blocks.join("\n\n")}\n\n` +
    `List 8 to 14 capabilities buyers in this market compare on. Include every AI capability (anything using AI, LLMs, ` +
    `machine learning or AI agents) that any of these companies shows. For each capability, say whether the company with ` +
    `role "you" shows it (with the URL of its page) and list every competitor that shows it (domain copied exactly, with the ` +
    `URL of its page).\n\n` +
    `Then write 3 to 6 improvements for "you", most valuable first, on capabilities where competitors are ahead, AI first. ` +
    `Each has 2-3 concrete first steps. Write plainly and address the company as "you". ` +
    `Something missing from its pages may still exist, so say "your site does not mention" rather than "you do not have".`;
  return { system, user };
}

export function verifyPrompt(company: string, items: { capability: string; url: string; markdown: string }[]): Prompt {
  const system = `You check whether pages from ${company}'s own website show that ${company} offers a capability. Answer only from the page text.`;
  const checks = items.map((i) => `<check capability="${i.capability}">\n<page url="${i.url}">\n${i.markdown.slice(0, 6000)}\n</page>\n</check>`).join("\n\n");
  const user =
    `${checks}\n\nFor each check, say whether the page shows that ${company} offers that capability, ` +
    `with up to 20 words copied from the page as evidence (empty when it does not). Copy each capability exactly.`;
  return { system, user };
}
