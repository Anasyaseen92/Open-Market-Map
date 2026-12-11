/** Domain normalisation and the blocklist of non-company sites. */

/** Second-level suffixes where the registrable domain has three labels. */
const MULTI_SUFFIX = new Set([
  "co.uk", "org.uk", "ac.uk", "com.au", "net.au", "org.au", "co.in", "net.in", "org.in", "co.jp", "com.br", "co.nz", "com.sg",
  "co.za", "com.mx", "com.tr", "co.il", "com.pk", "com.cn", "com.hk", "co.kr", "com.ar", "com.co", "co.id", "com.my", "com.ph",
  "com.vn", "com.ua", "com.eg", "com.sa", "co.th", "com.tw", "com.ng", "co.ke",
]);

/** Directories, media, marketplaces, social networks, big platforms. */
const BLOCKED = new Set([
  // review sites and directories
  "g2.com", "capterra.com", "getapp.com", "softwareadvice.com", "trustradius.com", "alternativeto.net", "saasworthy.com",
  "stackshare.io", "producthunt.com", "crunchbase.com", "cbinsights.com", "tracxn.com", "pitchbook.com", "f6s.com",
  "gartner.com", "forrester.com", "theresanaiforthat.com", "futuretools.io", "toolify.ai", "aitoolsdirectory.com",
  "saashub.com", "slashdot.org", "sourceforge.net", "softwaresuggest.com", "wellfound.com", "angel.co", "ycombinator.com",
  "similarweb.com", "builtwith.com", "zoominfo.com", "owler.com", "clutch.co", "goodfirms.co", "awesomeopensource.com",
  // media and blogs
  "medium.com", "substack.com", "dev.to", "hashnode.dev", "techcrunch.com", "forbes.com", "venturebeat.com", "wired.com",
  "theverge.com", "zdnet.com", "techradar.com", "pcmag.com", "businessinsider.com", "bloomberg.com", "reuters.com",
  "nytimes.com", "wsj.com", "cnbc.com", "fastcompany.com", "inc.com", "entrepreneur.com", "hackernoon.com", "towardsdatascience.com",
  "analyticsvidhya.com", "geeksforgeeks.org", "freecodecamp.org", "kdnuggets.com", "infoq.com", "thenewstack.io", "sifted.eu",
  "wikipedia.org", "wikimedia.org", "quora.com", "reddit.com", "stackoverflow.com", "stackexchange.com",
  // social and video
  "linkedin.com", "twitter.com", "x.com", "facebook.com", "instagram.com", "youtube.com", "youtu.be", "tiktok.com",
  "discord.com", "discord.gg", "t.me", "threads.net", "bsky.app",
  // code hosting, package registries, app stores, marketplaces
  "github.com", "github.io", "gitlab.com", "bitbucket.org", "npmjs.com", "pypi.org", "huggingface.co", "docker.com",
  "apify.com", "rapidapi.com", "zapier.com", "make.com", "chromewebstore.google.com", "apps.apple.com", "play.google.com",
  "aws.amazon.com", "amazon.com", "azuremarketplace.microsoft.com", "marketplace.atlassian.com", "upwork.com", "fiverr.com",
  // giant platforms that are rarely the "company" in a niche map
  "google.com", "microsoft.com", "apple.com", "bing.com", "yahoo.com", "duckduckgo.com", "archive.org", "notion.site",
  "wordpress.com", "blogspot.com", "wixsite.com", "webflow.io", "vercel.app", "netlify.app", "herokuapp.com", "pages.dev",
  "example.com", "example-media.com",
  // CDNs and asset hosts: list pages link to their images, which is not a mention of a company
  "cloudfront.net", "imgix.net", "licdn.com", "website-files.com", "yimg.com", "cloudinary.com", "googleusercontent.com",
  "gstatic.com", "googleapis.com", "akamaihd.net", "akamaized.net", "fbcdn.net", "twimg.com", "ytimg.com", "wp.com",
  "gravatar.com", "jsdelivr.net", "unpkg.com", "hubspotusercontent.com", "hubspotusercontent-na1.net", "hs-sites.com",
  "ctfassets.net", "sanity.io", "storyblok.com", "prismic.io", "contentful.com", "imagekit.io", "b-cdn.net", "fastly.net",
  "azureedge.net", "amazonaws.com", "squarespace-cdn.com", "wixstatic.com", "shopifycdn.com", "framerusercontent.com",
  "bit.ly", "lnkd.in", "goo.gl", "t.co", "linktr.ee", "calendly.com", "typeform.com", "eventbrite.com",
  // consumer reviews, local listings, delivery apps, job boards
  "yelp.com", "tripadvisor.com", "trustpilot.com", "glassdoor.com", "indeed.com", "bbb.org", "yellowpages.com",
  // research publishers, PR wires, market-research reports, peer review sites
  "springer.com", "acm.org", "ieee.org", "arxiv.org", "researchgate.net", "sciencedirect.com", "nature.com", "ssrn.com",
  "einpresswire.com", "prnewswire.com", "businesswire.com", "globenewswire.com", "accesswire.com", "openpr.com",
  "marketsandmarkets.com", "grandviewresearch.com", "mordorintelligence.com", "futuremarketinsights.com", "360quadrants.com",
  "fortunebusinessinsights.com", "precedenceresearch.com", "alliedmarketresearch.com", "peerspot.com", "featuredcustomers.com",
  "doordash.com", "ubereats.com", "grubhub.com", "deliveroo.co.uk", "foursquare.com", "mapquest.com", "pinterest.com",
]);

/** Hostname patterns that are almost never a company homepage. */
const BLOCKED_PATTERNS = [
  /^docs\./, /^blog\./, /^news\./, /^help\./, /^support\./, /\.gov(\.|$)/, /\.edu(\.|$)/,
  /^(cdn|static|assets|img|images|media|files|uploads)\d*\./,
];

export function registrableDomain(input: string): string | null {
  let host: string;
  try {
    host = new URL(input.includes("://") ? input : `https://${input}`).hostname.toLowerCase();
  } catch {
    return null;
  }
  host = host.replace(/^www\d?\./, "").replace(/\.$/, "");
  if (!host.includes(".") || /^\d+\.\d+\.\d+\.\d+$/.test(host)) return null;
  const labels = host.split(".");
  const lastTwo = labels.slice(-2).join(".");
  const keep = MULTI_SUFFIX.has(lastTwo) ? 3 : 2;
  return labels.slice(-keep).join(".");
}

export function isBlocked(url: string): boolean {
  let host: string;
  try {
    host = new URL(url.includes("://") ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return true;
  }
  const reg = registrableDomain(host);
  if (!reg) return true;
  if (BLOCKED.has(reg) || BLOCKED.has(host)) return true;
  return BLOCKED_PATTERNS.some((p) => p.test(host));
}

export interface Candidate {
  domain: string;
  url: string;
  /** How many search results / list pages mentioned the domain. */
  mentions: number;
  /** Found as a direct search result (not only inside a list page). */
  direct: boolean;
  /** A title seen for it (search result title or list anchor text). */
  hint?: string;
}

/** Dedupes raw URLs by registrable domain, drops blocked sites, ranks by mentions. */
export function dedupeAndFilter(raw: { url: string; direct: boolean; title?: string }[], exclude: Set<string> = new Set()): Candidate[] {
  const byDomain = new Map<string, Candidate>();
  for (const r of raw) {
    if (isBlocked(r.url)) continue;
    const domain = registrableDomain(r.url);
    if (!domain || exclude.has(domain)) continue;
    const existing = byDomain.get(domain);
    if (existing) {
      existing.mentions++;
      existing.direct ||= r.direct;
      if (!existing.hint && r.title) existing.hint = r.title;
    } else {
      byDomain.set(domain, { domain, url: `https://${domain}`, mentions: 1, direct: r.direct, ...(r.title ? { hint: r.title } : {}) });
    }
  }
  return [...byDomain.values()].sort((a, b) => b.mentions - a.mentions || Number(b.direct) - Number(a.direct) || a.domain.localeCompare(b.domain));
}
