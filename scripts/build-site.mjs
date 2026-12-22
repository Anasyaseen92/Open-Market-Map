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
import { hue, letter } from "../ui/atlas.js";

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
// Same card as "My maps" in the app: the three biggest categories, then the rest as one.
const cards = examples
  .map((e) => {
    const sizes = e.map.categories.map((c) => ({ name: c.name, count: c.companies.length })).filter((c) => c.count).sort((a, b) => b.count - a.count);
    const rest = sizes.slice(3);
    const parts = sizes.slice(0, 3);
    if (rest.length) parts.push({ name: `${rest.length} more ${rest.length === 1 ? "category" : "categories"}`, count: rest.reduce((n, c) => n + c.count, 0) });
    return `<a class="ex-card" href="/#/map/${e.slug}">
          <h3>${esc(e.title)}</h3>
          <p>${nf.format(e.companies)} companies</p>
          <div class="share-bar" aria-hidden="true">${parts.map((c) => `<i style="flex-grow:${c.count}"></i>`).join("")}</div>
          <ul class="share-list">${parts.map((c) => `<li><span>${esc(c.name)}</span><b>${nf.format(c.count)}</b></li>`).join("")}</ul>
        </a>`;
  })
  .join("\n        ");
const total = examples.reduce((n, e) => n + e.companies, 0);
const hero = examples.find((e) => e.slug === "vector-databases") ?? examples[0];

const shown = hero?.map.categories ?? [];
// The landing page draws the same moving atlas as the app, from this data.
const ordered = hero ? [hero, ...examples.filter((e) => e !== hero)] : [];
const atlasData = JSON.stringify(
  ordered.map((e) => ({ slug: e.slug, title: e.title, companies: e.companies, categories: e.map.categories.map((c) => ({ name: c.name, companies: c.companies.map((co) => ({ name: co.name, domain: co.domain, pricing: co.pricing.value, audience: co.audience.value, open_source: co.openSource.value })) })) })),
).replaceAll("<", "\\u003c");

/** One company with every fact stated, as it appears in the map. */
function factCard() {
  const known = (f) => f.value && !/^(unknown|not stated)$/i.test(f.value);
  for (const [i, cat] of shown.entries()) {
    const co = cat.companies.find((c) => known(c.pricing) && known(c.audience) && known(c.description) && new Set([c.pricing.source, c.description.source]).size > 1);
    if (!co) continue;
    const row = (k, f) => `<div><dt>${k}</dt><dd>${esc(f.value[0].toUpperCase() + f.value.slice(1))}<a href="${esc(f.source)}" target="_blank" rel="noopener nofollow">${esc(f.source.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""))}</a></dd></div>`;
    return `<figure class="card" style="--hue:${hue(i)}">
          <div class="fact-head"><b aria-hidden="true">${esc(letter(co.name))}</b><div><h3>${esc(co.name)}</h3><span>${esc(cat.name)}</span></div></div>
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
  .replace("{{ATLAS_TABS}}", () => ordered.map((e, i) => `<button type="button" data-i="${i}" aria-pressed="${i === 0}">${esc(e.title)}</button>`).join(""))
  .replace("{{ATLAS_DATA}}", () => atlasData)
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
