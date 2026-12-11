/**
 * Share bundle: a self-contained interactive page, a social preview card and ready-to-post text.
 * Everything here is rendered from map.yaml, so it stays in step with edits. No web calls.
 */
import fs from "node:fs";
import path from "node:path";
import { svgToPng } from "../render/png.js";
import { esc, fitText, fmtDate, FONT, THEMES } from "../render/svg.js";
import type { MarketMap } from "../types.js";

export const POWERED_BY = "Powered by Olostep";
export const OLOSTEP_URL = "https://www.olostep.com/?utm_source=open-market-map&utm_medium=share";
export const SHARE_FILES = ["index.html", "preview.png", "post.md"] as const;

export interface ShareSettings {
  /** Where the share page is hosted, e.g. https://you.github.io/maps/ai-agents/ */
  url?: string;
}

export interface ShareInfo {
  url?: string;
  posts: { x: string; linkedin: string };
  embed: string;
  files: string[];
}

/* ------------------------------------------------------------------ settings */

export function readShareSettings(dir: string): ShareSettings {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir, "share.json"), "utf8")) as ShareSettings;
    return s.url ? { url: normalizePublicUrl(s.url) } : {};
  } catch {
    return {};
  }
}

export function writeShareSettings(dir: string, s: ShareSettings) {
  const clean = s.url ? { url: normalizePublicUrl(s.url) } : {};
  fs.writeFileSync(path.join(dir, "share.json"), JSON.stringify(clean, null, 2) + "\n");
  return clean;
}

/** Accepts only absolute http(s) URLs; returns the normalised href. */
export function normalizePublicUrl(input: string): string {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    throw new Error(`"${input}" is not a full URL; use one like https://you.github.io/market-map/`);
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("The public link must start with https://");
  u.hash = "";
  return u.href;
}

/** Folder URL of the hosted page, so preview.png resolves next to index.html. */
function baseOf(url: string) {
  const u = new URL(url);
  u.search = "";
  if (!u.pathname.endsWith("/")) u.pathname = u.pathname.replace(/[^/]*$/, "");
  return u.href;
}

/* ------------------------------------------------------------------ text */

function stats(map: MarketMap) {
  const companies = map.categories.reduce((n, c) => n + c.companies.length, 0);
  const biggest = [...map.categories].filter((c) => c.companies.length).sort((a, b) => b.companies.length - a.companies.length);
  return { companies, categories: map.categories.length, biggest };
}

/** "Feature flags" -> "feature flags", but "AI agents" stays "AI agents". */
export function inSentence(q: string) {
  const t = q.trim();
  return /^[A-Z][a-z]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t;
}

/** Every post mentions Olostep; text a user edited is fixed up rather than rejected. */
export function ensurePoweredBy(text: string): string {
  return /powered by olostep/i.test(text) ? text : `${text.trimEnd()}\n\n${POWERED_BY}`;
}

/** X counts every link as 23 characters. */
export function xLength(text: string): number {
  return text.replace(/https?:\/\/\S+/g, "x".repeat(23)).length;
}

export function sharePosts(map: MarketMap, url?: string): { x: string; linkedin: string } {
  const s = stats(map);
  const q = inSentence(map.query);
  const head = `I mapped the ${q} market: ${s.companies} companies across ${s.categories} categories, every fact linked to its source.`;
  const tail = `${POWERED_BY}${url ? `\n${url}` : ""}`;

  // X: as many of the biggest categories as fit in 280 characters.
  let x = `${head}\n\n${tail}`;
  for (let n = Math.min(4, s.biggest.length); n >= 1; n--) {
    const list = s.biggest.slice(0, n).map((c) => `${c.name} (${c.companies.length})`).join(", ");
    const candidate = `${head}\n\nBiggest: ${list}\n\n${tail}`;
    if (xLength(candidate) <= 280) {
      x = candidate;
      break;
    }
  }
  if (xLength(x) > 280) x = `Market map of ${q}: ${s.companies} companies, ${s.categories} categories.\n\n${tail}`;

  const lines = s.biggest.slice(0, 6).map((c) => {
    const names = c.companies.slice(0, 3).map((co) => co.name).join(", ");
    const more = c.companies.length > 3 ? ", …" : "";
    return `• ${c.name} (${c.companies.length}): ${names}${more}`;
  });
  const linkedin = [
    `I mapped the ${q} market from the live web: ${s.companies} companies across ${s.categories} categories.`,
    lines.join("\n"),
    `How it was built: Olostep searched the web and read every company's website, then Claude pulled out the facts and grouped the companies. Every fact on the map links back to the page it came from.`,
    url ? `Explore the interactive map: ${url}` : "",
    POWERED_BY,
  ]
    .filter(Boolean)
    .join("\n\n");

  return { x: ensurePoweredBy(x), linkedin: ensurePoweredBy(linkedin) };
}

export function embedSnippet(map: MarketMap, url?: string): string {
  const src = url ? `${url}${url.includes("?") ? "&" : "?"}embed=1` : "https://YOUR-SITE/market-map/?embed=1";
  return `<iframe src="${esc(src)}" title="${esc(map.query)} market map (Powered by Olostep)" width="100%" height="760" style="border:0;border-radius:12px" loading="lazy"></iframe>`;
}

function postMarkdown(map: MarketMap, info: Omit<ShareInfo, "files">) {
  return [
    `# Share: ${map.query} market map`,
    info.url ? `Public link: ${info.url}` : "Host `index.html` and `preview.png` together (GitHub Pages, Netlify, Vercel...), then add the link with `open-market-map share <dir> --url <link>` so posts and previews use it.",
    "## Post on X",
    "```text\n" + info.posts.x + "\n```",
    "## Post on LinkedIn",
    "```text\n" + info.posts.linkedin + "\n```",
    "## Embed",
    "```html\n" + info.embed + "\n```",
    "",
  ].join("\n\n");
}

/* ------------------------------------------------------------------ preview card */

/** 1200 x 630 social card: what X, LinkedIn and Slack show for the link. */
export function renderShareCard(map: MarketMap): string {
  const t = THEMES[map.theme];
  const W = 1200;
  const H = 630;
  const P = 64;
  const s = stats(map);
  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${esc(FONT)}">`);
  out.push(`<rect width="${W}" height="${H}" fill="${t.bg}"/>`);
  out.push(`<rect x="0" y="0" width="${W}" height="6" fill="${t.accent}"/>`);
  out.push(`<text x="${P}" y="${P + 22}" font-size="16" font-weight="700" letter-spacing="2.4" fill="${t.accent}">MARKET MAP</text>`);
  out.push(`<text x="${P}" y="${P + 84}" font-size="56" font-weight="700" fill="${t.text}">${esc(fitText(map.query, 56, W - 2 * P, true))}</text>`);
  out.push(
    `<text x="${P}" y="${P + 128}" font-size="24" fill="${t.muted}">${s.companies} companies · ${s.categories} categories · ${esc(fmtDate(map.refreshedAt ?? map.generatedAt))}</text>`,
  );

  // Up to four of the biggest categories, each with its first few companies.
  const cols = s.biggest.slice(0, 3);
  const gap = 20;
  const colW = cols.length ? (W - 2 * P - gap * (cols.length - 1)) / cols.length : 0;
  const top = 228;
  const cardH = 300;
  cols.forEach((c, i) => {
    const x = P + i * (colW + gap);
    out.push(`<rect x="${x}" y="${top}" width="${colW}" height="${cardH}" rx="14" fill="${t.card}" stroke="${t.border}"/>`);
    out.push(`<path d="M${x} ${top + 14}a14 14 0 0 1 14-14h${colW - 28}a14 14 0 0 1 14 14v38h-${colW}z" fill="${t.cardHead}"/>`);
    out.push(`<line x1="${x}" y1="${top + 52}" x2="${x + colW}" y2="${top + 52}" stroke="${t.border}"/>`);
    const count = String(c.companies.length);
    out.push(`<text x="${x + colW - 18}" y="${top + 33}" font-size="16" font-weight="600" fill="${t.muted}" text-anchor="end">${count}</text>`);
    out.push(`<text x="${x + 18}" y="${top + 33}" font-size="18" font-weight="700" fill="${t.text}">${esc(fitText(c.name, 18, colW - 64, true))}</text>`);
    const shown = c.companies.slice(0, 5);
    shown.forEach((co, j) => {
      const y = top + 86 + j * 38;
      out.push(`<circle cx="${x + 24}" cy="${y - 6}" r="4" fill="${t.accent}"/>`);
      out.push(`<text x="${x + 38}" y="${y}" font-size="19" fill="${t.text}">${esc(fitText(co.name, 19, colW - 56))}</text>`);
    });
    if (c.companies.length > shown.length) {
      out.push(`<text x="${x + 38}" y="${top + 84 + shown.length * 38}" font-size="16" fill="${t.faint}">+${c.companies.length - shown.length} more</text>`);
    }
  });

  const fy = H - 44;
  const more = s.categories - cols.length;
  out.push(
    `<text x="${P}" y="${fy}" font-size="18" fill="${t.muted}">${more > 0 ? `+${more} more categories · ` : ""}Every fact linked to its source</text>`,
  );
  out.push(poweredByPill(t, W - P, fy));
  out.push(`</svg>`);
  return out.join("\n");
}

/** The "Powered by Olostep" pill on every card, right-aligned at `right`, text baseline near `baseline`. */
export function poweredByPill(t: (typeof THEMES)[keyof typeof THEMES], right: number, baseline: number): string {
  const lw = 18 * 0.6 * POWERED_BY.length + 40;
  return [
    `<rect x="${right - lw}" y="${baseline - 27}" width="${lw}" height="38" rx="19" fill="${t.accentSoft}"/>`,
    `<circle cx="${right - lw + 20}" cy="${baseline - 8}" r="5" fill="${t.accent}"/>`,
    `<text x="${right - lw + 34}" y="${baseline - 2}" font-size="18" font-weight="700" fill="${t.accent}">${POWERED_BY}</text>`,
  ].join("\n");
}

/* ------------------------------------------------------------------ page */

function pageData(map: MarketMap) {
  return {
    title: map.title,
    query: map.query,
    date: fmtDate(map.refreshedAt ?? map.generatedAt),
    categories: map.categories.map((c) => ({
      name: c.name,
      description: c.description,
      companies: c.companies.map((co) => ({
        name: co.name,
        domain: co.domain,
        url: co.url,
        description: co.description.value,
        productType: co.productType.value,
        pricing: co.pricing.value,
        audience: co.audience.value,
        openSource: co.openSource.value,
        src: {
          description: co.description.source,
          productType: co.productType.source,
          pricing: co.pricing.source,
          audience: co.audience.source,
          openSource: co.openSource.source,
        },
        pages: co.sources,
        low: co.confidence < 0.6,
        unreadable: !!co.unreadable,
      })),
    })),
  };
}

/** JSON that is safe inside a <script> element. */
function scriptJson(v: unknown) {
  const ls = new RegExp(String.fromCharCode(0x2028), "g");
  const ps = new RegExp(String.fromCharCode(0x2029), "g");
  const bs = String.fromCharCode(92);
  return JSON.stringify(v).replace(/</g, `${bs}u003c`).replace(ls, `${bs}u2028`).replace(ps, `${bs}u2029`);
}

export function renderSharePage(map: MarketMap, opts: { url?: string } = {}): string {
  const t = THEMES[map.theme];
  const s = stats(map);
  const title = `${map.query} market map`;
  const desc = `${s.companies} companies across ${s.categories} categories, every fact linked to its source. ${POWERED_BY}.`;
  const image = opts.url ? `${baseOf(opts.url)}preview.png` : "preview.png";
  const meta = [
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:image" content="${esc(image)}">`,
    `<meta property="og:image:width" content="1200">`,
    `<meta property="og:image:height" content="630">`,
    opts.url ? `<meta property="og:url" content="${esc(opts.url)}">` : "",
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(desc)}">`,
    `<meta name="twitter:image" content="${esc(image)}">`,
  ]
    .filter(Boolean)
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en" data-theme="${map.theme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="generator" content="Open Market Map">
${meta}
<style>
:root{--bg:${t.bg};--text:${t.text};--muted:${t.muted};--faint:${t.faint};--card:${t.card};--head:${t.cardHead};--border:${t.border};--tile:${t.tile};--mono:${t.mono};--mono-text:${t.monoText};--accent:${t.accent};--accent-soft:${t.accentSoft};--good:${t.good}}
*{box-sizing:border-box}
html,body{margin:0}
body{background:var(--bg);color:var(--text);font:15px/1.5 ${FONT};-webkit-font-smoothing:antialiased}
a{color:inherit}
button,input{font:inherit;color:inherit}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.wrap{max-width:1280px;margin:0 auto;padding:40px 32px 24px}
.eyebrow{font-size:12px;font-weight:700;letter-spacing:.14em;color:var(--accent);margin:0 0 8px}
h1{font-size:clamp(28px,4vw,40px);line-height:1.15;letter-spacing:-.02em;margin:0}
.sub{color:var(--muted);margin:10px 0 0}
.top{display:flex;gap:24px;align-items:flex-end;justify-content:space-between;flex-wrap:wrap;padding-bottom:24px;border-bottom:1px solid var(--border)}
.tools{display:flex;gap:8px;align-items:center}
.search{position:relative}
.search input{width:260px;height:38px;padding:0 12px 0 34px;border:1px solid var(--border);border-radius:10px;background:var(--card)}
.search svg{position:absolute;left:11px;top:11px;color:var(--faint)}
.btn{height:38px;padding:0 14px;border:1px solid var(--border);border-radius:10px;background:var(--card);cursor:pointer;font-weight:500;white-space:nowrap}
.btn:hover{border-color:var(--faint)}
.chips{display:flex;gap:6px;flex-wrap:wrap;margin:20px 0}
.chip{height:32px;padding:0 12px;border:1px solid var(--border);border-radius:999px;background:var(--card);cursor:pointer;font-size:13px;color:var(--muted)}
.chip b{font-weight:600;color:var(--faint);margin-left:4px}
.chip[aria-pressed=true]{background:var(--text);border-color:var(--text);color:var(--bg)}
.chip[aria-pressed=true] b{color:inherit;opacity:.7}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));grid-auto-flow:row dense;gap:16px;align-items:start}
.cat{background:var(--card);border:1px solid var(--border);border-radius:14px;overflow:hidden}
@media(min-width:760px){.cat.wide{grid-column:span 2}}
.cat-head{display:flex;gap:10px;align-items:center;padding:12px 14px;background:var(--head);border-bottom:1px solid var(--border)}
.num{font-size:11px;font-weight:700;color:var(--accent);background:var(--accent-soft);border-radius:6px;padding:2px 6px;font-variant-numeric:tabular-nums}
.cat-name{font-weight:650;flex:1;min-width:0;font-size:15px;margin:0}
.cat-count{color:var(--muted);font-variant-numeric:tabular-nums;font-size:13px}
.cat-desc{color:var(--muted);font-size:13px;margin:10px 14px 0}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;padding:12px 14px 14px}
.tile{display:flex;gap:10px;align-items:center;text-align:left;padding:8px 10px;border:1px solid var(--border);border-radius:10px;background:var(--tile);cursor:pointer;min-width:0;position:relative}
.tile:hover{border-color:var(--accent)}
.tile.low{border-style:dashed}
.tile.unreadable{opacity:.5}
.mono{flex:none;width:30px;height:30px;border-radius:8px;background:var(--mono);color:var(--mono-text);display:grid;place-items:center;font-size:11px;font-weight:700}
.tile-text{min-width:0}
.tile-name,.tile-domain{display:block}
.tile-name{font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tile-domain{color:var(--faint);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.os{position:absolute;top:7px;right:7px;width:7px;height:7px;border-radius:50%;background:var(--good)}
.empty{padding:48px 0;text-align:center;color:var(--muted)}
.legend{display:flex;gap:16px;flex-wrap:wrap;color:var(--muted);font-size:12px;margin-top:20px}
.legend span{display:inline-flex;gap:6px;align-items:center}
.lg{width:14px;height:10px;border:1px solid var(--faint);border-radius:3px}
.lg.dash{border-style:dashed}
.lg.dot{width:7px;height:7px;border:0;border-radius:50%;background:var(--good)}
footer{max-width:1280px;margin:0 auto;padding:20px 32px 40px;display:flex;gap:16px;align-items:center;justify-content:space-between;flex-wrap:wrap;color:var(--muted);font-size:13px}
.powered{display:inline-flex;align-items:center;gap:8px;padding:8px 14px;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-weight:700;text-decoration:none}
.powered i{width:8px;height:8px;border-radius:50%;background:var(--accent)}
.powered:hover{text-decoration:underline}
dialog{width:min(560px,calc(100vw - 32px));border:1px solid var(--border);border-radius:16px;padding:0;background:var(--card);color:var(--text);box-shadow:0 24px 64px rgb(0 0 0/.22)}
dialog::backdrop{background:rgb(10 12 16/.45)}
.d-head{display:flex;gap:12px;align-items:center;padding:18px 20px;border-bottom:1px solid var(--border)}
.d-head .mono{width:40px;height:40px;font-size:13px}
.d-title{flex:1;min-width:0}
.d-title h2{margin:0;font-size:18px}
.d-title a{color:var(--muted);font-size:13px}
.x{width:34px;height:34px;border:0;background:none;border-radius:8px;cursor:pointer;font-size:20px;color:var(--muted)}
.x:hover{background:var(--head)}
.d-body{padding:16px 20px 20px}
.d-desc{margin:0 0 14px;font-size:15px}
.facts{display:grid;grid-template-columns:130px 1fr;gap:8px 12px;margin:0;font-size:14px}
.facts dt{color:var(--muted)}
.facts dd{margin:0}
.src{margin-left:6px;font-size:12px;color:var(--accent)}
.pages{margin:16px 0 0;padding:12px 0 0;border-top:1px solid var(--border);font-size:13px;color:var(--muted)}
.pages a{display:block;color:var(--accent);word-break:break-all}
.visit{display:inline-flex;margin-top:16px;height:38px;align-items:center;padding:0 16px;border-radius:10px;background:var(--text);color:var(--bg);text-decoration:none;font-weight:600}
body.embed .wrap{padding:20px 20px 12px}
body.embed h1{font-size:24px}
body.embed .eyebrow,body.embed .legend{display:none}
body.embed .top{padding-bottom:14px}
body.embed .chips{margin:14px 0}
body.embed footer{position:sticky;bottom:0;z-index:2;padding:10px 20px;background:var(--bg);border-top:1px solid var(--border);max-width:none}
body.embed .powered{padding:6px 12px}
@media(max-width:640px){.chips{flex-wrap:nowrap;overflow-x:auto;margin-left:-16px;margin-right:-16px;padding:0 16px 4px;scrollbar-width:none}.chip{flex:none}.wrap{padding:24px 16px}.search input{width:100%}.tools{width:100%}.search{flex:1}.grid{grid-template-columns:1fr}footer{padding:16px}}
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <div>
      <p class="eyebrow">MARKET MAP</p>
      <h1>${esc(map.query)}</h1>
      <p class="sub" id="sub"></p>
    </div>
    <div class="tools">
      <label class="search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="q" type="search" placeholder="Search companies" aria-label="Search companies"></label>
      <button class="btn" id="csv" type="button">Download CSV</button>
    </div>
  </header>
  <nav class="chips" id="chips" aria-label="Filter by category"></nav>
  <main class="grid" id="grid"></main>
  <p class="empty" id="empty" hidden>No companies match your search.</p>
  <div class="legend"><span><i class="lg"></i>Confident placement</span><span><i class="lg dash"></i>Could fit another category</span><span><i class="lg dot"></i>Open source</span><span>Click a company for its facts and sources</span></div>
</div>
<footer>
  <span>Every fact links to the page it came from · Built with Open Market Map</span>
  <a class="powered" href="${esc(OLOSTEP_URL)}" target="_blank" rel="noopener"><i></i>${POWERED_BY}</a>
</footer>
<dialog id="dlg" aria-labelledby="dName"></dialog>
<script type="application/json" id="data">${scriptJson(pageData(map))}</script>
<script>
(function(){
  var D = JSON.parse(document.getElementById("data").textContent);
  var params = new URLSearchParams(location.search);
  if (params.get("embed") === "1") document.body.classList.add("embed");
  var state = { q: "", cat: -1 };
  var PRICING = { free: "Free", freemium: "Freemium", paid: "Paid", "usage-based": "Usage-based", "contact-sales": "Contact sales", "open-source": "Open source", unknown: "Not stated" };
  var OS = { yes: "Yes", partial: "Partly", no: "No", unknown: "Not stated" };
  var total = D.categories.reduce(function(n, c){ return n + c.companies.length; }, 0);
  document.getElementById("sub").textContent = total + " companies · " + D.categories.length + " categories · " + D.date;

  function el(tag, cls, text){ var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function safeUrl(u){ return /^https?:\\/\\//i.test(u || "") ? u : null; }
  function link(u, text, cls){ var s = safeUrl(u); if (!s) return el("span", cls, text); var a = el("a", cls, text); a.href = s; a.target = "_blank"; a.rel = "noopener nofollow"; return a; }
  function initials(n){ var w = n.replace(/[^\\p{L}\\p{N} ]/gu, " ").trim().split(/\\s+/).filter(Boolean); if (!w.length) return "?"; return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase(); }
  function matches(co){ if (!state.q) return true; var h = (co.name + " " + co.domain + " " + co.description + " " + co.productType).toLowerCase(); return h.indexOf(state.q) !== -1; }

  function chips(){
    var nav = document.getElementById("chips"); nav.textContent = "";
    var all = [{ name: "All", n: total, i: -1 }].concat(D.categories.map(function(c, i){ return { name: c.name, n: c.companies.length, i: i }; }));
    all.forEach(function(c){
      var b = el("button", "chip", c.name); b.type = "button"; b.setAttribute("aria-pressed", String(state.cat === c.i));
      b.appendChild(el("b", null, String(c.n)));
      b.onclick = function(){ state.cat = c.i; chips(); grid(); };
      nav.appendChild(b);
    });
  }

  function grid(){
    var g = document.getElementById("grid"); g.textContent = ""; var shown = 0;
    D.categories.forEach(function(c, i){
      if (state.cat !== -1 && state.cat !== i) return;
      var list = c.companies.filter(matches); if (!list.length) return;
      shown += list.length;
      var sec = el("section", "cat" + (list.length > 10 ? " wide" : ""));
      var head = el("div", "cat-head");
      head.appendChild(el("span", "num", String(i + 1).padStart(2, "0")));
      head.appendChild(el("h2", "cat-name", c.name));
      head.appendChild(el("span", "cat-count", state.q ? list.length + " of " + c.companies.length : String(c.companies.length)));
      sec.appendChild(head);
      if (c.description) sec.appendChild(el("p", "cat-desc", c.description));
      var tiles = el("div", "tiles");
      list.forEach(function(co){
        var t = el("button", "tile" + (co.low ? " low" : "") + (co.unreadable ? " unreadable" : "")); t.type = "button";
        t.title = co.description || co.name;
        t.appendChild(el("span", "mono", initials(co.name)));
        var tx = el("span", "tile-text"); tx.appendChild(el("span", "tile-name", co.name)); tx.appendChild(el("span", "tile-domain", co.domain));
        t.appendChild(tx);
        if (co.openSource === "yes" || co.openSource === "partial") { var d = el("span", "os"); d.title = "Open source"; t.appendChild(d); }
        t.onclick = function(){ open(co, c); };
        tiles.appendChild(t);
      });
      sec.appendChild(tiles); g.appendChild(sec);
    });
    document.getElementById("empty").hidden = shown > 0;
  }

  function fact(dl, label, value, src){
    dl.appendChild(el("dt", null, label));
    var known = value && !/^(unknown|not stated)$/i.test(value);
    var dd = el("dd", null, known ? value : "Not stated");
    if (known && safeUrl(src)) dd.appendChild(link(src, "source", "src"));
    dl.appendChild(dd);
  }

  function open(co, cat){
    var d = document.getElementById("dlg"); d.textContent = "";
    var head = el("div", "d-head"); head.appendChild(el("span", "mono", initials(co.name)));
    var tt = el("div", "d-title"); var h = el("h2", null, co.name); h.id = "dName"; tt.appendChild(h); tt.appendChild(link(co.url, co.domain)); head.appendChild(tt);
    var x = el("button", "x", "\\u00d7"); x.type = "button"; x.setAttribute("aria-label", "Close"); x.onclick = function(){ d.close(); }; head.appendChild(x);
    d.appendChild(head);
    var body = el("div", "d-body");
    var p = el("p", "d-desc", co.description || "No description found on the site."); if (safeUrl(co.src.description)) p.appendChild(link(co.src.description, "source", "src")); body.appendChild(p);
    var dl = el("dl", "facts");
    fact(dl, "Category", cat.name);
    fact(dl, "Product", co.productType, co.src.productType);
    fact(dl, "Pricing", PRICING[co.pricing] || co.pricing, co.src.pricing);
    fact(dl, "Built for", co.audience, co.src.audience);
    fact(dl, "Open source", OS[co.openSource] || co.openSource, co.src.openSource);
    body.appendChild(dl);
    var pages = (co.pages || []).filter(safeUrl);
    if (pages.length) { var pg = el("div", "pages", "Pages read"); pages.forEach(function(u){ pg.appendChild(link(u, u)); }); body.appendChild(pg); }
    var v = link(co.url, "Visit " + co.domain, "visit"); body.appendChild(v);
    d.appendChild(body);
    if (d.showModal) d.showModal(); else d.setAttribute("open", "");
  }
  document.getElementById("dlg").addEventListener("click", function(e){ if (e.target === this) this.close(); });

  function csvCell(v){ v = String(v == null ? "" : v); return /[",\\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  document.getElementById("csv").onclick = function(){
    var rows = [["name","domain","url","category","description","product_type","pricing","audience","open_source","description_source","pricing_source"]];
    D.categories.forEach(function(c){ c.companies.forEach(function(co){ rows.push([co.name, co.domain, co.url, c.name, co.description, co.productType, co.pricing, co.audience, co.openSource, co.src.description, co.src.pricing]); }); });
    var blob = new Blob([rows.map(function(r){ return r.map(csvCell).join(","); }).join("\\n") + "\\n"], { type: "text/csv" });
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = D.query.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-market-map.csv"; a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  };
  var q = document.getElementById("q");
  q.addEventListener("input", function(){ state.q = q.value.trim().toLowerCase(); grid(); });
  document.addEventListener("keydown", function(e){ if (e.key === "/" && document.activeElement !== q) { e.preventDefault(); q.focus(); } });
  chips(); grid();
})();
</script>
</body>
</html>
`;
}

/* ------------------------------------------------------------------ files */

export function shareInfo(map: MarketMap, settings: ShareSettings): Omit<ShareInfo, "files"> {
  return { url: settings.url, posts: sharePosts(map, settings.url), embed: embedSnippet(map, settings.url) };
}

/** Writes share/index.html, share/preview.png and share/post.md next to the map. */
export function writeShare(dir: string, map: MarketMap): { files: string[]; warnings: string[]; info: ShareInfo } {
  const settings = readShareSettings(dir);
  const out = path.join(dir, "share");
  fs.mkdirSync(out, { recursive: true });
  const files: string[] = [];
  const warnings: string[] = [];
  const info = shareInfo(map, settings);
  fs.writeFileSync(path.join(out, "index.html"), renderSharePage(map, { url: settings.url }));
  files.push("share/index.html");
  try {
    fs.writeFileSync(path.join(out, "preview.png"), svgToPng(renderShareCard(map)));
    files.push("share/preview.png");
  } catch (err) {
    warnings.push(`Share preview not written: ${(err as Error).message}`);
  }
  fs.writeFileSync(path.join(out, "post.md"), postMarkdown(map, info));
  files.push("share/post.md");
  return { files, warnings, info: { ...info, files } };
}
