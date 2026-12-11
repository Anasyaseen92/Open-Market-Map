import type { ClusterInput, ClusterResult, CompanyPages, CompareResult, Extracted, LlmProvider, PlaceInput, PlaceResult, Profile, ScreenInput, VerifyResult } from "./provider.js";

/** "Public API and SDKs" reads as "public API and SDKs" mid-sentence; acronyms like "AI" stay. */
const inText = (s: string) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** Offline stand-in for Claude: reads the fake homepage format with regexes. */
export class FakeLlmProvider implements LlmProvider {
  readonly model = "fake";
  usage = { inputTokens: 0, outputTokens: 0, calls: 0 };

  async screen(_query: string, candidates: ScreenInput[]): Promise<string[]> {
    this.usage.calls++;
    return candidates.map((c) => c.domain);
  }

  async extract(_query: string, companies: CompanyPages[]): Promise<Extracted[]> {
    this.usage.calls++;
    return companies.map((c) => {
      const home = c.pages[0]?.markdown ?? "";
      const pricingPage = c.pages.find((p) => p.url.includes("/pricing"));
      const name = /^#\s+(.+)$/m.exec(home)?.[1]?.trim() ?? c.domain;
      const tagline = home.split("\n").find((l) => l.trim() && !l.startsWith("#"))?.trim() ?? "";
      const pricing = (/Pricing: ([\w-]+)/.exec(home)?.[1] ?? "unknown") as Extracted["pricing"]["value"];
      const audience = /Built for ([\w ]+)\./.exec(home)?.[1] ?? "unknown";
      const theme = /fake-theme: (.+?) -->/.exec(home)?.[1] ?? "Other";
      const os = /open source/i.test(home);
      this.usage.inputTokens += home.length / 4;
      return {
        domain: c.domain,
        name,
        relevant: !!home,
        description: { value: tagline, source: c.url },
        productType: { value: theme, source: c.url },
        pricing: { value: pricing, source: pricingPage?.url ?? c.url },
        audience: { value: audience, source: c.url },
        openSource: { value: os ? "yes" : "no", source: c.url },
      };
    });
  }

  async cluster(_query: string, companies: ClusterInput[], fixed?: { name: string; description: string }[]): Promise<ClusterResult> {
    this.usage.calls++;
    const names = fixed?.length ? fixed.map((f) => f.name) : [...new Set(companies.map((c) => titleCase(c.productType)))];
    const categories = fixed?.length ? fixed : names.map((n) => ({ name: n, description: `Companies offering ${n.toLowerCase()}.` }));
    const assignments = companies.map((c, i) => {
      const own = titleCase(c.productType);
      const category = names.includes(own) ? own : names[i % names.length];
      return { domain: c.domain, category, confidence: category === own ? 0.9 - (i % 4) * 0.1 : 0.4 };
    });
    return { categories, assignments };
  }

  /** Category by product type (the fake theme), competitors from the same category, same audience first. */
  async place(_query: string, input: PlaceInput): Promise<PlaceResult> {
    this.usage.calls++;
    const own = titleCase(input.company.productType).toLowerCase();
    const category = input.categories.find((k) => k.name.toLowerCase() === own)?.name ?? input.categories[0]?.name ?? "Other";
    const peers = input.companies
      .filter((k) => k.category === category && k.domain !== input.company.domain)
      .sort((a, b) => Number(b.audience === input.company.audience) - Number(a.audience === input.company.audience));
    return {
      category,
      confidence: category.toLowerCase() === own ? 0.85 : 0.4,
      reason: `It offers ${input.company.productType.toLowerCase()}, like the other companies in ${category}.`,
      competitors: peers.slice(0, 5).map((k) => ({
        domain: k.domain,
        why: k.audience === input.company.audience ? `Same category, also built for ${k.audience}` : `Also in ${category}`,
      })),
    };
  }

  async profile(company: CompanyPages): Promise<Profile> {
    this.usage.calls++;
    const home = company.pages[0]?.markdown ?? "";
    return {
      name: /^#\s+(.+)$/m.exec(home)?.[1]?.trim() ?? company.domain,
      description: home.split("\n").find((l) => l.trim() && !l.startsWith("#"))?.trim() ?? "",
      market: (/fake-theme: (.+?) -->/.exec(home)?.[1] ?? "software").toLowerCase(),
    };
  }

  /** A fixed set of capabilities; who "has" each one is decided by a hash, so results are stable. */
  async compare(_market: string, you: CompanyPages, competitors: CompanyPages[]): Promise<CompareResult> {
    this.usage.calls++;
    const caps: [string, boolean][] = [
      ["AI assistant in the product", true],
      ["AI data extraction", true],
      ["AI agents and automations", true],
      ["Public API and SDKs", false],
      ["Free plan", false],
      ["SSO and audit logs", false],
      ["Integrations marketplace", false],
      ["Self-hosting option", false],
    ];
    const has = (domain: string, cap: string) => hash(`${domain}|${cap}`) % 5 < 2;
    const capabilities = caps.map(([name, ai]) => ({
      name,
      ai,
      you: has(you.domain, name) ? { has: true, source: you.url } : { has: false, source: "" },
      competitors: competitors.filter((c) => has(c.domain, name) || (ai && hash(c.domain) % 2 === 0)).map((c) => ({ domain: c.domain, source: c.url })),
    }));
    const gaps = capabilities.filter((c) => !c.you.has && c.competitors.length).sort((a, b) => Number(b.ai) - Number(a.ai) || b.competitors.length - a.competitors.length);
    return {
      summary: `You compete with ${competitors.length} companies here. ${gaps.length ? `Several of them show capabilities your site does not mention, led by ${inText(gaps[0].name)}.` : "Your site covers what they show."}`,
      capabilities,
      improvements: gaps.slice(0, 4).map((g, i) => ({
        capability: g.name,
        title: `Add ${inText(g.name)}`,
        why: `${g.competitors.length} of ${competitors.length} competitors show ${inText(g.name)} on their sites; yours does not mention it.`,
        steps: [`Check whether you already offer ${inText(g.name)}; if so, say so on your site.`, `If not, scope a first version with your team.`],
        impact: i === 0 ? "high" : "medium",
        effort: g.ai ? "medium" : "small",
      })),
    };
  }

  /** Shown when every word of the capability appears on the page. */
  async verify(_company: string, items: { capability: string; url: string; markdown: string }[]): Promise<VerifyResult> {
    this.usage.calls++;
    return {
      results: items.map((i) => {
        const text = i.markdown.toLowerCase();
        const shown = i.capability.toLowerCase().split(/\s+/).every((w) => text.includes(w));
        return { capability: i.capability, shown, quote: shown ? i.capability : "" };
      }),
    };
  }
}

function hash(s: string) {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

function titleCase(s: string) {
  return s.replace(/\b\w/g, (m) => m.toUpperCase()).replace(/&/g, "&");
}
