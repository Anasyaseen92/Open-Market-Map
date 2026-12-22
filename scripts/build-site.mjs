// Builds the public website into public/: the app itself at /, the landing page in site/ at /welcome, and one live
// example per map in site/examples/. The app's API runs as a function (api/index.js).
// Each example is drawn from its map.yaml alone, so the build needs no API keys and makes no web calls.
// Run after `npm run build`:  npm run site
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderFromYaml } from "../dist/pipeline/generate.js";
import { writeShare, writeShareSettings } from "../dist/share/share.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SITE = path.join(root, "site");
const OUT = path.join(root, "public");
// Vercel sets VERCEL_PROJECT_PRODUCTION_URL; elsewhere set SITE_URL so link previews get absolute image URLs.
const host = process.env.SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
const siteUrl = host.replace(/\/+$/, "");

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const nf = new Intl.NumberFormat("en-US");

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// 1. Examples: poster, interactive share page, preview card and CSV for each map.
const examplesDir = path.join(SITE, "examples");
const slugs = fs.existsSync(examplesDir) ? fs.readdirSync(examplesDir).filter((d) => fs.existsSync(path.join(examplesDir, d, "map.yaml"))).sort() : [];
const examples = [];
for (const slug of slugs) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), `omm-site-${slug}-`));
  try {
    fs.copyFileSync(path.join(examplesDir, slug, "map.yaml"), path.join(work, "map.yaml"));
    const { map } = renderFromYaml(path.join(work, "map.yaml"));
    if (siteUrl) writeShareSettings(work, { url: `${siteUrl}/examples/${slug}/` });
    const share = writeShare(work, map);
    for (const w of share.warnings) console.warn(`warning (${slug}): ${w}`);

    const dest = path.join(OUT, "examples", slug);
    fs.mkdirSync(dest, { recursive: true });
    for (const f of fs.readdirSync(path.join(work, "share"))) fs.copyFileSync(path.join(work, "share", f), path.join(dest, f));
    for (const f of ["map.png", "map.svg", "companies.csv"]) {
      if (fs.existsSync(path.join(work, f))) fs.copyFileSync(path.join(work, f), path.join(dest, f));
    }
    const companies = map.categories.reduce((n, c) => n + c.companies.length, 0);
    examples.push({ slug, title: map.query, companies, categories: map.categories.length, map });
    console.log(`example: ${slug} (${companies} companies, ${map.categories.length} categories)`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// 2. The landing page, with the example cards, a piece of a real map and one real company filled in.
// The same category colours as the app.
const HUES = ["#2f5bd8", "#c2410c", "#0f7b4f", "#8b2fb8", "#0b7285", "#be185d", "#8a6100", "#5b4be0", "#4d6b1a", "#a8322a", "#1d6a96", "#74508f"];
const cards = examples
  .map(
    (e) => `<a class="ex-card" href="/#/map/${e.slug}">
          <span class="mini" aria-hidden="true">${e.map.categories
            .map((c, i) => `<span style="--hue:${HUES[i % HUES.length]};--n:${Math.max(c.companies.length, 2)}"><b>${esc(c.name)}</b><span>${"<i></i>".repeat(c.companies.length)}</span></span>`)
            .join("")}</span>
          <h3>${esc(e.title)}</h3>
          <p>${nf.format(e.companies)} companies in ${e.categories} categories</p>
        </a>`,
  )
  .join("\n        ");
const total = examples.reduce((n, e) => n + e.companies, 0);
const hero = examples.find((e) => e.slug === "vector-databases") ?? examples[0];

const initials = (n) => n.replace(/[^\p{L}\p{N} ]/gu, "").slice(0, 2).toUpperCase();
const shown = (hero?.map.categories ?? []).slice(0, 4);
const board = shown
  .map((c, i) => {
    const tiles = c.companies.slice(0, 9).map((co) => `<span class="tile"><b aria-hidden="true">${esc(initials(co.name))}</b><span>${esc(co.name)}</span></span>`);
    return `<span class="block" style="--hue:${HUES[i % HUES.length]};--n:${Math.max(4, c.companies.length)}"><span class="block-head"><span>${esc(c.name)}</span><span>${c.companies.length}</span></span><span class="tiles">${tiles.join("")}</span></span>`;
  })
  .join("");

/** One company with every fact stated, as it appears in the map. */
function factCard() {
  const known = (f) => f.value && !/^(unknown|not stated)$/i.test(f.value);
  for (const [i, cat] of shown.entries()) {
    const co = cat.companies.find((c) => known(c.pricing) && known(c.audience) && known(c.description) && new Set([c.pricing.source, c.description.source]).size > 1);
    if (!co) continue;
    const row = (k, f) => `<div><dt>${k}</dt><dd>${esc(f.value[0].toUpperCase() + f.value.slice(1))}<a href="${esc(f.source)}" target="_blank" rel="noopener nofollow">${esc(f.source.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""))}</a></dd></div>`;
    return `<figure class="card" style="--hue:${HUES[i % HUES.length]}">
          <div class="fact-head"><b aria-hidden="true">${esc(initials(co.name))}</b><div><h3>${esc(co.name)}</h3><span>${esc(cat.name)}</span></div></div>
          <dl class="facts">${row("What it does", co.description)}${row("Pricing", co.pricing)}${row("Audience", co.audience)}</dl>
          <figcaption>From the real ${esc(hero.title.toLowerCase())} map</figcaption>
        </figure>`;
  }
  return "";
}

let html = fs.readFileSync(path.join(SITE, "index.html"), "utf8");
html = html
  .replace("<!-- EXAMPLES -->", cards || '<p class="muted">Example maps appear here once site/examples has a map.yaml.</p>')
  .replaceAll("{{EXAMPLE_COMPANIES}}", nf.format(total))
  .replaceAll("{{EXAMPLE_COUNT}}", String(examples.length))
  .replace("{{HERO_FACTS}}", hero ? `${hero.companies} companies in ${hero.categories} categories` : "")
  .replace("{{HERO_BOARD}}", () => `<span class="board">${board}</span>`)
  .replace("{{FACT_CARD}}", factCard)
  .replaceAll("{{SITE_URL}}", siteUrl);
if (!hero) html = html.replace(/<!-- HERO_SHOT -->[\s\S]*?<!-- \/HERO_SHOT -->/, "");
fs.writeFileSync(path.join(OUT, "welcome.html"), html);

// 3. The app: the same files the local server serves, plus a description and preview image for shared links.
const UI = path.join(root, "ui");
fs.cpSync(UI, path.join(OUT, "ui"), { recursive: true });
const meta = html.match(/^ *<meta (?:name="(?:description|twitter:card)"|property="og:[a-z]+").*$/gm) ?? [];
fs.writeFileSync(path.join(OUT, "index.html"), fs.readFileSync(path.join(UI, "index.html"), "utf8").replace("</head>", () => `${meta.join("\n")}\n</head>`));
for (const f of fs.readdirSync(SITE)) {
  if (f !== "index.html" && f !== "examples") fs.cpSync(path.join(SITE, f), path.join(OUT, f), { recursive: true });
}
console.log(`site: ${examples.length} examples, ${total} companies → ${path.relative(root, OUT)}/`);
