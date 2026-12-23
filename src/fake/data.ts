/**
 * Deterministic fake companies used by `--fake` runs and tests. Names are made up;
 * the generic themes fit almost any software category the user types.
 */
export interface FakeCompany {
  name: string;
  domain: string;
  theme: string;
  tagline: string;
  pricing: string;
  audience: string;
  openSource: boolean;
}

const THEMES: { theme: string; words: string[]; tagline: (q: string) => string }[] = [
  { theme: "APIs & SDKs", words: ["Apex", "Bolt", "Core", "Delta", "Echo", "Flux", "Grid", "Hive"], tagline: (q) => `A developer API for ${q}, with SDKs for Python and Node.` },
  { theme: "No-code tools", words: ["Iris", "Jade", "Kite", "Lumen", "Mosaic", "Nova"], tagline: (q) => `No-code ${q} for business teams: point, click and export.` },
  { theme: "Open-source frameworks", words: ["Orbit", "Pine", "Quill", "Raven", "Sable", "Tidal", "Umber"], tagline: (q) => `An open-source framework for ${q}, self-hosted and extensible.` },
  { theme: "Enterprise platforms", words: ["Vector", "Warden", "Xenon", "Yonder", "Zenith", "Atlas", "Beacon"], tagline: (q) => `The enterprise platform for ${q} at scale, with SSO and audit logs.` },
  { theme: "AI agents", words: ["Cipher", "Drift", "Ember", "Fable", "Glint", "Halo", "Ion", "Jolt"], tagline: (q) => `AI agents that automate ${q} end to end.` },
  { theme: "Data infrastructure", words: ["Keel", "Ledger", "Mantle", "Nimbus", "Onyx", "Prism"], tagline: (q) => `Data infrastructure for ${q}: pipelines, storage and monitoring.` },
  { theme: "Browser extensions", words: ["Quartz", "Ridge", "Summit", "Torch"], tagline: (q) => `A browser extension that makes ${q} a one-click job.` },
  { theme: "Vector databases", words: ["Anchor", "Brine", "Cobalt", "Dune", "Epoch"], tagline: (q) => `A vector database tuned for ${q}: fast similarity search with one index.` },
  { theme: "AI voice agents", words: ["Ferry", "Grove", "Harbor", "Ivory", "Juniper"], tagline: (q) => `AI voice agents that answer ${q} calls and hand off to a person.` },
  { theme: "Headless ecommerce", words: ["Kiln", "Lattice", "Meridian", "Nectar", "Ore"], tagline: (q) => `Headless commerce for ${q}: a storefront API with a hosted checkout.` },
];

const SUFFIXES = [".io", ".ai", ".dev", ".com", ".so"];
const PRICING = ["freemium", "usage-based", "contact-sales", "paid", "free"];
const AUDIENCE = ["developers", "data teams", "enterprises", "startups", "marketers", "researchers"];

export function fakeCompanies(query: string): FakeCompany[] {
  const word = query.split(/\s+/).filter((w) => w.length > 2).pop()?.toLowerCase().replace(/[^a-z]/g, "") || "data";
  const out: FakeCompany[] = [];
  let n = 0;
  for (const t of THEMES) {
    for (const w of t.words) {
      const name = `${w}${cap(word).slice(0, 6)}`;
      const os = t.theme === "Open-source frameworks" || n % 9 === 0;
      out.push({
        name,
        domain: `${name.toLowerCase()}${SUFFIXES[n % SUFFIXES.length]}`,
        theme: t.theme,
        tagline: t.tagline(query),
        pricing: os ? "open-source" : PRICING[n % PRICING.length],
        audience: AUDIENCE[n % AUDIENCE.length],
        openSource: os,
      });
      n++;
    }
  }
  return out;
}

/** A made-up company for any domain, so "Where do I fit?" works in demo mode on a pasted URL. */
export function inventFakeCompany(domain: string): FakeCompany {
  let h = 0;
  for (const ch of domain) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const t = THEMES[h % THEMES.length];
  const name = cap(domain.split(".")[0].replace(/[^a-z0-9]/gi, "")) || "Acme";
  const os = t.theme === "Open-source frameworks";
  return {
    name,
    domain,
    theme: t.theme,
    tagline: t.tagline("your market"),
    pricing: os ? "open-source" : PRICING[h % PRICING.length],
    audience: AUDIENCE[(h >>> 3) % AUDIENCE.length],
    openSource: os,
  };
}

export function fakeHomepage(c: FakeCompany): string {
  return [
    `# ${c.name}`,
    ``,
    `${c.tagline}`,
    ``,
    `Built for ${c.audience}. Pricing: ${c.pricing}.`,
    c.openSource ? `Star us on GitHub — ${c.name} is open source under the MIT license.` : `Book a demo with our team.`,
    ``,
    `[Pricing](https://${c.domain}/pricing) · [About](https://${c.domain}/about)`,
    `<!-- fake-theme: ${c.theme} -->`,
  ].join("\n");
}

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
