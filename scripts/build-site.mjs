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
    examples.push({ slug, title: map.query, companies, categories: map.categories.length, top: map.categories.slice(0, 3).map((c) => c.name) });
    console.log(`example: ${slug} (${companies} companies, ${map.categories.length} categories)`);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// 2. The landing page, with the example cards filled in.
const cards = examples
  .map(
    (e) => `<article class="ex-card">
          <a class="ex-thumb" href="/examples/${e.slug}/" aria-label="Open the ${esc(e.title)} map"><img src="/examples/${e.slug}/map.png" alt="Market map of ${esc(e.title)}: ${e.companies} companies in ${e.categories} categories" loading="lazy" width="1600" height="900" /></a>
          <div class="ex-body">
            <h3>${esc(e.title)}</h3>
            <p class="ex-meta">${nf.format(e.companies)} companies · ${e.categories} categories</p>
            <p class="ex-cats">${e.top.map(esc).join(" · ")}${e.categories > 3 ? " · …" : ""}</p>
            <div class="ex-links">
              <a class="btn btn-primary btn-sm" href="/examples/${e.slug}/">Open interactive map</a>
              <a class="btn btn-sm" href="/examples/${e.slug}/companies.csv" download>CSV</a>
              <a class="btn btn-sm" href="/examples/${e.slug}/map.png" target="_blank" rel="noopener">Poster</a>
            </div>
          </div>
        </article>`,
  )
  .join("\n        ");
const total = examples.reduce((n, e) => n + e.companies, 0);
const hero = examples.length ? `/examples/${examples.find((e) => e.slug === "vector-databases")?.slug ?? examples[0].slug}/map.png` : "";

let html = fs.readFileSync(path.join(SITE, "index.html"), "utf8");
html = html
  .replace("<!-- EXAMPLES -->", cards || '<p class="muted">Example maps appear here once site/examples has a map.yaml.</p>')
  .replaceAll("{{EXAMPLE_COMPANIES}}", nf.format(total))
  .replaceAll("{{EXAMPLE_COUNT}}", String(examples.length))
  .replaceAll("{{HERO_IMAGE}}", hero)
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
