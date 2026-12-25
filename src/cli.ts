#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { Command, InvalidArgumentError } from "commander";
import { loadConfig, VERSION, type ConfigInput } from "./config.js";
import { makeDeps } from "./deps.js";
import { generate, refresh, renderFromYaml } from "./pipeline/generate.js";
import { startServer } from "./server/server.js";
import type { ProgressEvent } from "./types.js";

// Load keys from ./.env if present (Node 20.12+). Real environment variables win.
if (fs.existsSync(".env") && typeof process.loadEnvFile === "function") {
  const before = { ...process.env };
  process.loadEnvFile(".env");
  for (const [k, v] of Object.entries(before)) if (v) process.env[k] = v;
}

const int = (v: string) => {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) throw new InvalidArgumentError("must be a number");
  return n;
};

const isTTY = process.stderr.isTTY;
let lastStep = "";
let lastBucket = -1;
function progress(e: ProgressEvent) {
  const pct = e.progress !== undefined ? `${String(Math.round(e.progress * 100)).padStart(3)}% ` : "";
  const line = `${pct}[${e.step}] ${e.message}`;
  if (isTTY && e.step !== "done" && e.step !== "error") {
    process.stderr.write(`\r\x1b[2K${line.slice(0, (process.stderr.columns ?? 100) - 1)}`);
    return;
  }
  // Not a terminal (CI, logs): one line per step change or per 10% of progress.
  const bucket = Math.floor((e.progress ?? 0) * 10);
  if (!isTTY && e.step === lastStep && bucket === lastBucket) return;
  lastStep = e.step;
  lastBucket = bucket;
  process.stderr.write(`${isTTY ? "\r\x1b[2K" : ""}${line}\n`);
}

function summary(dir: string, files: string[], warnings: string[], extra: string) {
  const rel = path.relative(process.cwd(), dir) || ".";
  console.log(`\n${extra}\nOutput: ${rel}${path.sep}`);
  for (const f of files) console.log(`  ${f}`);
  for (const w of warnings) console.warn(`warning: ${w}`);
}

function generateFlags(opts: Record<string, unknown>): Partial<ConfigInput> {
  return {
    max: opts.max as number | undefined,
    queries: opts.queries as number | undefined,
    categories: typeof opts.categories === "string" && opts.categories !== "auto"
      ? (opts.categories as string).split(",").map((s) => s.trim()).filter(Boolean)
      : (opts.categories as "auto" | undefined),
    region: opts.region as string | undefined,
    theme: opts.theme as "light" | "dark" | undefined,
    logos: opts.logos as boolean | undefined,
    keyPages: opts.keyPages === false ? false : undefined,
    outDir: opts.out as string | undefined,
    model: opts.model as string | undefined,
    fake: opts.fake as boolean | undefined,
  };
}

/** Demo mode counts simulated credits; say plainly that none were really spent. */
const credits = (n: number, fake?: boolean) => (fake ? "no real Olostep credits (demo mode)" : `${n} Olostep credits`);

const program = new Command();
program
  .name("open-market-map")
  .description("Turn one phrase into a sourced market map, built from the live web with Olostep.")
  .version(VERSION);

const withGenerateOptions = (cmd: Command) =>
  cmd
    .option("-m, --max <n>", "maximum companies on the map (5-150)", int)
    .option("-q, --queries <n>", "number of discovery searches (1-20)", int)
    .option("-c, --categories <list>", 'comma-separated fixed categories, or "auto"')
    .option("-r, --region <cc>", "two-letter country code for searches and scraping")
    .option("-t, --theme <theme>", "light or dark")
    .option("--logos", "show logos (not yet supported; names are shown)")
    .option("--no-key-pages", "read homepages only (skips the pricing and about pages)")
    .option("-o, --out <dir>", "output folder", undefined)
    .option("--model <id>", "AI model to ask first (Gemini, Groq or Claude)")
    .option("--fake", "use built-in fake web + LLM data: no API keys, no network");

withGenerateOptions(
  program
    .command("generate", { isDefault: true })
    .argument("<phrase...>", 'the market, e.g. "AI web scraping"')
    .description("discover, read, classify and render a market map"),
).action(async (phrase: string[], opts) => {
  const cfg = loadConfig({ ...generateFlags(opts), query: phrase.join(" ") });
  if (cfg.logos) console.warn("note: --logos is not supported yet; the poster shows company names.");
  const res = await generate(cfg, makeDeps(cfg), progress);
  const r = res.run;
  summary(
    res.dir,
    res.files,
    res.warnings,
    `${res.map.categories.reduce((n, c) => n + c.companies.length, 0)} companies · ${res.map.categories.length} categories · ` +
      `${(r.timingsMs.total / 1000).toFixed(1)}s · ${credits(r.olostep.credits, cfg.fake)} · ${r.llm.inputTokens + r.llm.outputTokens} LLM tokens`,
  );
  console.log(`\nEdit categories in map.yaml, then: open-market-map render ${path.relative(process.cwd(), path.join(res.dir, "map.yaml"))}`);
});

program
  .command("render")
  .argument("<map.yaml>", "an edited map.yaml")
  .option("-t, --theme <theme>", "light or dark (saved to map.yaml)")
  .description("re-render poster, CSV and gaps from map.yaml (no web calls)")
  .action((file: string, opts: { theme?: "light" | "dark" }) => {
    if (!fs.existsSync(file)) throw new Error(`File not found: ${file}`);
    if (opts.theme && opts.theme !== "light" && opts.theme !== "dark") throw new Error("--theme must be light or dark");
    const res = renderFromYaml(file, { theme: opts.theme });
    summary(res.dir, res.files, res.warnings, `Re-rendered ${res.map.categories.reduce((n, c) => n + c.companies.length, 0)} companies.`);
  });

withGenerateOptions(
  program
    .command("refresh")
    .argument("<dir>", "a map folder, e.g. ./maps/ai-web-scraping")
    .description("find new companies and flag ones whose sites disappeared"),
).action(async (dir: string, opts) => {
  const yamlFile = path.join(dir, "map.yaml");
  if (!fs.existsSync(yamlFile)) throw new Error(`No map.yaml in ${dir}`);
  const query = (await import("./io/mapfile.js")).readMapFile(yamlFile).query;
  const cfg = loadConfig({ ...generateFlags(opts), query });
  const res = await refresh(path.resolve(dir), cfg, makeDeps(cfg), progress);
  summary(res.dir, res.files, res.warnings, `Added ${res.run.counts.added}, flagged ${res.run.counts.missing} missing.`);
});

program
  .command("share")
  .argument("<dir>", "a map folder, e.g. ./maps/ai-web-scraping")
  .option("-u, --url <url>", "where you host the share page, so posts and link previews use it")
  .description("write the share page, preview image, posts and embed code (Powered by Olostep)")
  .action(async (dir: string, opts: { url?: string }) => {
    const yamlFile = path.join(dir, "map.yaml");
    if (!fs.existsSync(yamlFile)) throw new Error(`No map.yaml in ${dir}`);
    const { readMapFile } = await import("./io/mapfile.js");
    const share = await import("./share/share.js");
    if (opts.url !== undefined) share.writeShareSettings(dir, { url: opts.url || undefined });
    const res = share.writeShare(dir, readMapFile(yamlFile));
    const rel = (f: string) => path.relative(process.cwd(), path.join(dir, f));
    console.log(`Share page: ${rel("share/index.html")}\nPreview:    ${rel("share/preview.png")}\nPosts:      ${rel("share/post.md")}`);
    if (!res.info.url) console.log("\nHost the share/ folder (GitHub Pages, Netlify, Vercel...), then run again with --url <link>.");
    console.log(`\n--- Post on X ---\n${res.info.posts.x}\n\n--- Post on LinkedIn ---\n${res.info.posts.linkedin}\n\n--- Embed ---\n${res.info.embed}`);
    for (const w of res.warnings) console.warn(`warning: ${w}`);
  });

program
  .command("fit")
  .argument("<dir>", "a map folder, e.g. ./maps/ai-web-scraping")
  .argument("<url>", "your company's website, e.g. acme.com")
  .option("--fake", "use built-in fake data (no API keys)")
  .description("where does your company fit? Category, closest competitors and a shareable card (Powered by Olostep)")
  .action(async (dir: string, site: string, opts: { fake?: boolean }) => {
    const yamlFile = path.join(dir, "map.yaml");
    if (!fs.existsSync(yamlFile)) throw new Error(`No map.yaml in ${dir}`);
    const { readMapFile } = await import("./io/mapfile.js");
    const fit = await import("./fit/fit.js");
    const map = readMapFile(yamlFile);
    const cfg = loadConfig({ query: map.query, fake: !!opts.fake });
    const r = await fit.placeCompany(map, site, makeDeps(cfg, { inventSites: true }), {
      region: cfg.region,
      cacheDir: path.resolve(cfg.outDir, ".cache", "pages"),
      onProgress: (m) => console.error(`${m}...`),
    });
    const files = fit.writeFit(dir, map, r);
    const rel = (f: string) => path.relative(process.cwd(), path.join(dir, f));
    console.log(`\n${r.company.name} in the ${map.query} market`);
    console.log(`Category: ${r.category.name}${r.onMap ? ` (already on the map in ${r.onMap})` : ""}\n  ${r.category.reason}`);
    console.log(`\nClosest competitors:\n${r.competitors.map((c) => `  ${c.name.padEnd(24)} ${c.why}`).join("\n")}`);
    if (r.standouts.length) console.log(`\nWhat stands out:\n${r.standouts.map((s) => `  - ${s}`).join("\n")}`);
    console.log(`\nCard:   ${rel(files[1])}\nResult: ${rel(files[0])}`);
    console.log(`\n--- Post on X ---\n${r.posts.x}\n\n--- Post on LinkedIn ---\n${r.posts.linkedin}`);
    console.log(`\nUsed ${credits(r.cost.olostepCredits, cfg.fake)} (${r.cost.pagesRead} pages read).`);
  });

program
  .command("check")
  .argument("<url>", "your company's website, e.g. acme.com")
  .option("-c, --competitors <n>", "how many competitors to compare with (3-12)", int, 8)
  .option("-m, --market <phrase>", "your market, if you would rather not have it read from your site")
  .option("-o, --out <dir>", "maps folder (the report is saved in <dir>/.checks)", "maps")
  .option("--fake", "use built-in fake data (no API keys)")
  .description("check your company: find competitors, where you are behind (AI first) and what to improve (Powered by Olostep)")
  .action(async (site: string, opts: { competitors: number; market?: string; out: string; fake?: boolean }) => {
    const check = await import("./check/check.js");
    const cfg = loadConfig({ query: opts.market || "company check", fake: !!opts.fake, outDir: opts.out });
    const r = await check.runCheck(site, makeDeps(cfg, { inventSites: true }), {
      competitors: opts.competitors,
      market: opts.market,
      region: cfg.region,
      cacheDir: path.resolve(cfg.outDir, ".cache", "pages"),
      onProgress: progress,
    });
    const file = check.writeCheck(cfg.outDir, r);
    const md = file.replace(/\.json$/, ".md");
    fs.writeFileSync(md, check.checkMarkdown(r));
    console.log(`\n${r.you.name} vs. ${r.competitors.length} competitors in ${r.market}\n\n${r.summary}`);
    const list = (title: string, gaps: typeof r.behind) =>
      console.log(`\n${title}\n${gaps.length ? gaps.map((g) => `  - ${g.capability}: ${g.count} of ${g.total} competitors`).join("\n") : "  None found."}`);
    list("AI your competitors show that your site does not mention:", r.behind.filter((g) => g.ai));
    list("Where you are behind:", r.behind.filter((g) => !g.ai));
    console.log(`\nWhat to improve first:\n${r.improvements.map((i, n) => `  ${n + 1}. ${i.title} (impact ${i.impact}, effort ${i.effort})`).join("\n")}`);
    if (r.leads.length) console.log(`\nWhere you lead:\n${r.leads.map((l) => `  - ${l.capability}`).join("\n")}`);
    console.log(`\nReport: ${path.relative(process.cwd(), md)}\nUsed ${credits(r.cost.olostepCredits, cfg.fake)}, ${r.cost.pagesRead} pages read. Powered by Olostep.`);
  });

program
  .command("ui")
  .option("-p, --port <port>", "port", int, 4317)
  .option("-o, --out <dir>", "maps folder", "maps")
  .option("--host <host>", "address to listen on (use 0.0.0.0 inside a container)", "127.0.0.1")
  .option("--fake", "use built-in fake data (no API keys)")
  .option("--open", "open the browser")
  .description("start the local web UI")
  .action(async (opts: { port: number; host: string; out: string; fake?: boolean; open?: boolean }) => {
    const { url } = await startServer({ port: opts.port, host: opts.host, outDir: opts.out, fake: !!opts.fake });
    console.log(`Open Market Map UI running at ${url}${opts.fake ? " (fake mode)" : ""}\nMaps folder: ${path.resolve(opts.out)}\nPress Ctrl+C to stop.`);
    if (opts.open) {
      const { exec } = await import("node:child_process");
      const cmd = process.platform === "win32" ? `start "" "${url}"` : process.platform === "darwin" ? `open "${url}"` : `xdg-open "${url}"`;
      exec(cmd);
    }
  });

program.parseAsync(process.argv).catch((err: Error) => {
  process.stderr.write(`${isTTY ? "\r\x1b[2K" : ""}error: ${err.message}\n`);
  process.exit(1);
});
