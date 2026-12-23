import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, slugify, VERSION } from "../config.js";
import { makeDeps } from "../deps.js";
import { providersFromEnv } from "../llm/setup.js";
import { mapToYamlObject, parseMapObject, readMapFile } from "../io/mapfile.js";
import { writeOutputs } from "../output.js";
import { generate, refresh } from "../pipeline/generate.js";
import { buildGuide, readRun } from "../report/build.js";
import { gapsReport, gapStats } from "../report/gaps.js";
import { readShareSettings, SHARE_FILES, shareInfo, writeShare, writeShareSettings } from "../share/share.js";
import { deleteFit, FIT_DIR, FIT_NAME, FitError, listFits, normalizeCompanyUrl, placeCompany, writeFit } from "../fit/fit.js";
import { CHECK_NAME, checkMarkdown, deleteCheck, listChecks, readCheck, runCheck, writeCheck } from "../check/check.js";
import type { ProgressEvent } from "../types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
/** ui/ sits at the package root: ../../ui from src/server or dist/server. */
const UI_DIR = path.resolve(here, "..", "..", "ui");

export interface Job {
  id: string;
  kind: "generate" | "refresh" | "check";
  query: string;
  slug: string;
  events: ProgressEvent[];
  status: "running" | "done" | "error";
  startedAt: string;
  listeners: Set<http.ServerResponse>;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".csv": "text/csv; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".yaml": "text/yaml; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
};
const MAP_FILES = new Set(["map.svg", "map.png", "companies.csv", "map.yaml", "gaps.md", "run.json", "rebuild.mjs"]);

/** What the hosted version (hosted.ts) adds: it saves files and events outside this process. */
export interface ServerHooks {
  /** A JSON body that was already read and checked. */
  body?: unknown;
  /** Runs before each JSON reply, so changes are saved by the time the browser hears about them. */
  beforeReply?: (status: number) => Promise<void>;
  jobId?: () => string;
  onJob?: (job: Job, finished: Promise<void>) => Promise<void>;
  onEvent?: (job: Job, e: ProgressEvent) => void;
}

/** The app and its API as a plain (req, res) handler. */
export function createHandler(opts: { outDir: string; fake?: boolean; hooks?: ServerHooks }) {
  const hooks = opts.hooks ?? {};
  const outDir = path.resolve(opts.outDir);
  fs.mkdirSync(outDir, { recursive: true });
  const jobs = new Map<string, Job>();
  let jobSeq = 0;
  /** "Where do I fit?" checks in flight, by map and address, so a double click does not pay twice. */
  const fitsRunning = new Set<string>();

  const json = async (res: http.ServerResponse, status: number, body: unknown) => {
    await hooks.beforeReply?.(status);
    res.writeHead(status, { "Content-Type": MIME[".json"], "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
  const readBody = (req: http.IncomingMessage) =>
    new Promise<unknown>((resolve, reject) => {
      if (hooks.body !== undefined) return resolve(hooks.body);
      let data = "";
      req.on("data", (c) => {
        data += c;
        if (data.length > 5_000_000) reject(new Error("body too large"));
      });
      req.on("end", () => {
        try {
          resolve(data ? JSON.parse(data) : {});
        } catch {
          reject(new Error("invalid JSON"));
        }
      });
      req.on("error", reject);
    });

  const mapPath = (slug: string) => {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) return null;
    const dir = path.join(outDir, slug);
    return fs.existsSync(path.join(dir, "map.yaml")) ? dir : null;
  };

  const emit = (job: Job, e: ProgressEvent) => {
    job.events.push(e);
    hooks.onEvent?.(job, e);
    for (const l of job.listeners) l.write(`data: ${JSON.stringify(e)}\n\n`);
    if (e.step === "done" || e.step === "error") {
      for (const l of job.listeners) l.end();
      job.listeners.clear();
    }
  };

  const listMaps = () =>
    fs
      .readdirSync(outDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(outDir, d.name, "map.yaml")))
      .map((d) => {
        const f = path.join(outDir, d.name, "map.yaml");
        try {
          const m = readMapFile(f);
          return {
            slug: d.name,
            title: m.title,
            query: m.query,
            companies: m.categories.reduce((n, c) => n + c.companies.length, 0),
            categories: m.categories.length,
            sizes: m.categories.map((c) => ({ name: c.name, count: c.companies.length })), // for the small map on each card
            updatedAt: fs.statSync(f).mtime.toISOString(),
          };
        } catch (err) {
          return { slug: d.name, title: d.name, query: "", companies: 0, categories: 0, updatedAt: "", error: (err as Error).message };
        }
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const parts = url.pathname.split("/").filter(Boolean);
    try {
      // Static UI
      if (req.method === "GET" && (url.pathname === "/" || parts[0] === "ui")) {
        const rel = url.pathname === "/" ? "index.html" : parts.slice(1).join("/");
        const file = path.resolve(UI_DIR, rel);
        if (!file.startsWith(UI_DIR + path.sep) || !fs.existsSync(file)) return json(res, 404, { error: "not found" });
        // no-cache: the browser revalidates, so an updated UI is never served stale.
        res.writeHead(200, { "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache" });
        return void fs.createReadStream(file).pipe(res);
      }
      if (parts[0] !== "api") return json(res, 404, { error: "not found" });

      // GET /api/info
      if (req.method === "GET" && parts[1] === "info") {
        return json(res, 200, {
          fake: !!opts.fake,
          version: VERSION,
          outDir,
          keys: { olostep: !!process.env.OLOSTEP_API_KEY, anthropic: providersFromEnv().includes("anthropic") },
          ai: providersFromEnv(),
        });
      }

      // GET /api/maps
      if (req.method === "GET" && parts[1] === "maps" && parts.length === 2) return json(res, 200, listMaps());

      // /api/maps/:slug[/file]
      if (parts[1] === "maps" && parts[2]) {
        const dir = mapPath(parts[2]);
        if (!dir) return json(res, 404, { error: "map not found" });
        if (req.method === "GET" && parts.length === 3) {
          const m = readMapFile(path.join(dir, "map.yaml"));
          const runFile = path.join(dir, "run.json");
          const gapsFile = path.join(dir, "gaps.md");
          return json(res, 200, {
            slug: parts[2],
            map: mapToYamlObject(m),
            stats: gapStats(m),
            run: fs.existsSync(runFile) ? JSON.parse(fs.readFileSync(runFile, "utf8")) : null,
            gaps: fs.existsSync(gapsFile) ? fs.readFileSync(gapsFile, "utf8") : gapsReport(m),
          });
        }
        if (req.method === "PUT" && parts.length === 3) {
          // Save edits from the UI, then re-render (no web calls).
          const body = (await readBody(req)) as { map?: unknown };
          const m = parseMapObject(body.map);
          const written = writeOutputs(dir, m);
          return json(res, 200, { ok: true, files: written.files, warnings: written.warnings });
        }
        if (req.method === "DELETE" && parts.length === 3) {
          if ([...jobs.values()].some((j) => j.status === "running" && j.slug === parts[2])) {
            return json(res, 409, { error: "a job for this map is still running" });
          }
          fs.rmSync(dir, { recursive: true, force: true });
          return json(res, 200, { ok: true });
        }
        // How this map was built: steps, API calls and code samples.
        if (req.method === "GET" && parts.length === 4 && parts[3] === "build") {
          return json(res, 200, buildGuide(readMapFile(path.join(dir, "map.yaml")), readRun(dir)));
        }
        // rebuild.mjs is written with each render; maps made before it existed get it on first request.
        if (req.method === "GET" && parts[3] === "rebuild.mjs" && !fs.existsSync(path.join(dir, "rebuild.mjs"))) {
          writeOutputs(dir, readMapFile(path.join(dir, "map.yaml")), { writeYaml: false });
        }
        // Share bundle: GET info (writes the files for maps made before sharing existed), PUT the public link.
        if (parts[3] === "share" && parts.length === 4) {
          const m = readMapFile(path.join(dir, "map.yaml"));
          if (req.method === "PUT") {
            const body = (await readBody(req)) as { url?: unknown };
            const url = typeof body.url === "string" && body.url.trim() ? body.url : undefined;
            writeShareSettings(dir, { url });
            return json(res, 200, writeShare(dir, m).info);
          }
          if (req.method === "GET") {
            if (!SHARE_FILES.every((f) => fs.existsSync(path.join(dir, "share", f)))) return json(res, 200, writeShare(dir, m).info);
            return json(res, 200, { ...shareInfo(m, readShareSettings(dir)), files: SHARE_FILES.map((f) => `share/${f}`) });
          }
        }
        if (req.method === "GET" && parts.length === 5 && parts[3] === "share" && (SHARE_FILES as readonly string[]).includes(parts[4])) {
          const file = path.join(dir, "share", parts[4]);
          if (!fs.existsSync(file)) writeShare(dir, readMapFile(path.join(dir, "map.yaml")));
          const headers: Record<string, string> = { "Content-Type": MIME[path.extname(file)], "Cache-Control": "no-store" };
          if (url.searchParams.has("download")) headers["Content-Disposition"] = `attachment; filename="${parts[4] === "index.html" ? "index.html" : parts[4]}"`;
          res.writeHead(200, headers);
          return void fs.createReadStream(file).pipe(res);
        }
        // "Where do I fit?": GET earlier checks, POST {url} to check a company, GET <domain>.png, DELETE <domain>.
        if (parts[3] === "fit" && parts.length === 4) {
          if (req.method === "GET") return json(res, 200, listFits(dir));
          if (req.method === "POST") {
            const body = (await readBody(req)) as { url?: unknown };
            const m = readMapFile(path.join(dir, "map.yaml"));
            const key = `${parts[2]}|${String(body.url ?? "").trim().toLowerCase()}`;
            if (fitsRunning.has(key)) return json(res, 409, { error: "That site is already being checked." });
            fitsRunning.add(key);
            try {
              const cfg = loadConfig({ query: m.query, outDir, fake: !!opts.fake });
              const r = await placeCompany(m, String(body.url ?? ""), makeDeps(cfg, { inventSites: true }), {
                region: cfg.region,
                cacheDir: path.resolve(outDir, ".cache", "pages"),
              });
              writeFit(dir, m, r);
              return json(res, 200, r);
            } catch (err) {
              if (err instanceof FitError) return json(res, 422, { error: err.message });
              return json(res, 502, { error: `The check failed: ${(err as Error).message}` });
            } finally {
              fitsRunning.delete(key);
            }
          }
        }
        if (parts[3] === "fit" && parts.length === 5) {
          const png = /^(.+)\.png$/.exec(parts[4]);
          if (req.method === "GET" && png && FIT_NAME.test(png[1])) {
            const file = path.join(dir, FIT_DIR, parts[4]);
            if (!fs.existsSync(file)) {
              // The card is drawn from the saved result, so it can always be made again.
              const r = listFits(dir).find((x) => x.domain === png[1]);
              if (!r) return json(res, 404, { error: "file not found" });
              writeFit(dir, readMapFile(path.join(dir, "map.yaml")), r);
            }
            const headers: Record<string, string> = { "Content-Type": "image/png", "Cache-Control": "no-store" };
            if (url.searchParams.has("download")) headers["Content-Disposition"] = `attachment; filename="where-${png[1]}-fits.png"`;
            res.writeHead(200, headers);
            return void fs.createReadStream(file).pipe(res);
          }
          if (req.method === "DELETE") {
            return deleteFit(dir, parts[4]) ? json(res, 200, { ok: true }) : json(res, 404, { error: "not found" });
          }
        }
        if (req.method === "GET" && parts.length === 4 && MAP_FILES.has(parts[3])) {
          const file = path.join(dir, parts[3]);
          // Everything but the run log is drawn from map.yaml, so a missing file can be made again.
          if (!fs.existsSync(file) && parts[3] !== "run.json") writeOutputs(dir, readMapFile(path.join(dir, "map.yaml")), { writeYaml: false });
          if (!fs.existsSync(file)) return json(res, 404, { error: "file not found" });
          const headers: Record<string, string> = { "Content-Type": MIME[path.extname(file)], "Cache-Control": "no-store" };
          if (url.searchParams.has("download")) headers["Content-Disposition"] = `attachment; filename="${parts[2]}-${parts[3]}"`;
          res.writeHead(200, headers);
          return void fs.createReadStream(file).pipe(res);
        }
        return json(res, 405, { error: "method not allowed" });
      }

      // POST /api/jobs  {kind, query, max, categories, theme, region, queries, keyPages, slug}
      //                 {kind: "check", url, competitors, market, region}
      if (req.method === "POST" && parts[1] === "jobs" && parts.length === 2) {
        const body = (await readBody(req)) as Record<string, unknown>;
        if (body.kind === "check") {
          let target: { url: string; domain: string };
          try {
            target = normalizeCompanyUrl(String(body.url ?? ""));
          } catch (err) {
            return json(res, 422, { error: (err as Error).message });
          }
          const running = [...jobs.values()].find((j) => j.status === "running" && j.kind === "check" && j.slug === target.domain);
          if (running) return json(res, 409, { error: "That site is already being checked.", jobId: running.id });
          const market = typeof body.market === "string" ? body.market.trim().slice(0, 80) : "";
          const cfg = loadConfig({ query: market || "company check", outDir, fake: !!opts.fake, region: typeof body.region === "string" && body.region ? body.region : undefined });
          const job: Job = { id: hooks.jobId?.() ?? `job${++jobSeq}`, kind: "check", query: target.domain, slug: target.domain, events: [], status: "running", startedAt: new Date().toISOString(), listeners: new Set() };
          jobs.set(job.id, job);
          const onProgress = (e: ProgressEvent) => emit(job, e);
          const finished = runCheck(target.url, makeDeps(cfg, { inventSites: true }), {
            competitors: body.competitors === undefined ? undefined : Number(body.competitors),
            market: market || undefined,
            region: cfg.region,
            cacheDir: path.resolve(outDir, ".cache", "pages"),
            onProgress,
          })
            .then((r) => {
              writeCheck(outDir, r);
              job.status = "done";
              emit(job, { step: "done", message: `Checked ${r.you.name} against ${r.competitors.length} competitors`, progress: 1 });
            })
            .catch((err: Error) => {
              job.status = "error";
              emit(job, { step: "error", message: err.message });
            });
          await hooks.onJob?.(job, finished);
          return json(res, 202, { jobId: job.id, slug: job.slug });
        }
        const kind = body.kind === "refresh" ? "refresh" : "generate";
        let query = String(body.query ?? "").trim();
        let refreshDir: string | null = null;
        if (kind === "refresh") {
          refreshDir = mapPath(String(body.slug ?? ""));
          if (!refreshDir) return json(res, 404, { error: "map not found" });
          query = readMapFile(path.join(refreshDir, "map.yaml")).query;
        }
        const categories =
          typeof body.categories === "string" && body.categories.trim() && body.categories.trim() !== "auto"
            ? body.categories.split(",").map((s) => s.trim()).filter(Boolean)
            : undefined;
        const cfg = loadConfig({
          query,
          max: body.max === undefined ? undefined : Number(body.max),
          queries: body.queries === undefined ? undefined : Number(body.queries),
          categories,
          theme: body.theme === "dark" ? "dark" : body.theme === "light" ? "light" : undefined,
          region: typeof body.region === "string" && body.region ? body.region : undefined,
          keyPages: body.keyPages === false ? false : undefined,
          outDir,
          fake: !!opts.fake,
        });
        const running = [...jobs.values()].find((j) => j.status === "running" && j.slug === slugify(cfg.query));
        if (running) return json(res, 409, { error: "a job for this map is already running", jobId: running.id });
        const deps = makeDeps(cfg);
        const job: Job = { id: hooks.jobId?.() ?? `job${++jobSeq}`, kind, query, slug: slugify(cfg.query), events: [], status: "running", startedAt: new Date().toISOString(), listeners: new Set() };
        jobs.set(job.id, job);
        const onProgress = (e: ProgressEvent) => emit(job, e);
        const task = kind === "refresh" ? refresh(refreshDir!, cfg, deps, onProgress) : generate(cfg, deps, onProgress);
        const finished = task
          .then(() => void (job.status = "done"))
          .catch((err: Error) => {
            job.status = "error";
            emit(job, { step: "error", message: err.message });
          });
        await hooks.onJob?.(job, finished);
        return json(res, 202, { jobId: job.id, slug: job.slug });
      }

      // "Check my company" reports: GET list, GET one, GET report.md, DELETE.
      if (parts[1] === "checks") {
        if (req.method === "GET" && parts.length === 2) return json(res, 200, listChecks(outDir));
        const domain = parts[2] ?? "";
        if (!CHECK_NAME.test(domain)) return json(res, 404, { error: "check not found" });
        if (req.method === "GET" && parts.length === 3) {
          const r = readCheck(outDir, domain);
          return r ? json(res, 200, r) : json(res, 404, { error: "check not found" });
        }
        if (req.method === "GET" && parts.length === 4 && parts[3] === "report.md") {
          const r = readCheck(outDir, domain);
          if (!r) return json(res, 404, { error: "check not found" });
          res.writeHead(200, {
            "Content-Type": "text/markdown; charset=utf-8",
            "Cache-Control": "no-store",
            ...(url.searchParams.has("download") ? { "Content-Disposition": `attachment; filename="${domain}-competitor-check.md"` } : {}),
          });
          return void res.end(checkMarkdown(r));
        }
        if (req.method === "DELETE" && parts.length === 3) {
          return deleteCheck(outDir, domain) ? json(res, 200, { ok: true }) : json(res, 404, { error: "check not found" });
        }
        return json(res, 405, { error: "method not allowed" });
      }

      // GET /api/jobs  (running and recent jobs, so a reloaded page can reattach)
      if (req.method === "GET" && parts[1] === "jobs" && parts.length === 2) {
        return json(
          res,
          200,
          [...jobs.values()].reverse().map((j) => ({
            id: j.id,
            kind: j.kind,
            query: j.query,
            slug: j.slug,
            status: j.status,
            startedAt: j.startedAt,
            last: j.events.at(-1) ?? null,
          })),
        );
      }

      // GET /api/jobs/:id/events  (Server-Sent Events, replays history)
      if (req.method === "GET" && parts[1] === "jobs" && parts[2] && parts[3] === "events") {
        const job = jobs.get(parts[2]);
        if (!job) return json(res, 404, { error: "job not found" });
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
        for (const e of job.events) res.write(`data: ${JSON.stringify(e)}\n\n`);
        if (job.status !== "running") return void res.end();
        job.listeners.add(res);
        req.on("close", () => job.listeners.delete(res));
        return;
      }

      return json(res, 404, { error: "not found" });
    } catch (err) {
      return json(res, 400, { error: (err as Error).message });
    }
  };
}

export async function startServer(opts: { port: number; outDir: string; fake?: boolean; host?: string }) {
  const server = http.createServer(createHandler(opts));
  const host = opts.host ?? "127.0.0.1";
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, host, () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : opts.port;
  return { server, url: `http://${host === "0.0.0.0" ? "localhost" : host}:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) };
}
