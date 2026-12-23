/**
 * The public version of the app: many visitors, no disk that lasts, and the owner's API keys.
 * Each request gets its own temporary folder, filled with the example maps and what this visitor saved, and is
 * then served by the same handler as the local app. Changes are written back to the store. Live runs are limited
 * per visitor and in total, so the owner's bill has a ceiling.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { VERSION } from "../config.js";
import { readMapFile } from "../io/mapfile.js";
import type { ProgressEvent } from "../types.js";
import { createHandler, type Job } from "./server.js";
import type { Store } from "./store.js";

const DAY = 86_400;
/** What visitors save is kept this long after their last change. */
const KEEP_DAYS = 30;
/** Vercel stops a function after 300 s; a run gives up a little earlier so the visitor gets an answer. */
const RUN_LIMIT_MS = 280_000;
const STALE_MS = 320_000;
const MAX_BODY = 1_000_000;
const MAX_FILES = 150;
const MAX_SAVES_PER_DAY = 300;
/** Only sources are stored. Posters, CSVs and share pages are drawn from them on request. */
const STORED = /^(?:[a-z0-9][a-z0-9-]*\/(?:map\.yaml|run\.json|share\.json|fit\/[a-z0-9][a-z0-9.-]*\.json)|\.checks\/[a-z0-9][a-z0-9.-]*\.json)$/;

export interface HostedOptions {
  store: Store;
  /** Folder of <slug>/map.yaml that every visitor starts with. */
  examplesDir: string;
  fake?: boolean;
  /** Whether the owner's API keys are set. */
  keys: boolean;
  /** AI providers with a key, in the order they are tried. */
  ai?: string[];
  runsPerVisitor?: number;
  runsPerDay?: number;
  maxCompanies?: number;
  /** Mixed into the hash of visitor addresses. */
  secret?: string;
  /** Keeps the function alive until a run finishes. */
  waitUntil?: (p: Promise<unknown>) => void;
}

interface JobRecord extends Pick<Job, "id" | "kind" | "query" | "slug" | "startedAt"> {
  visitor: string;
}

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public extra: object = {},
  ) {
    super(message);
  }
}

const clamp = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Math.round(Number(v));
  return v === undefined || !Number.isFinite(n) ? fallback : Math.max(min, Math.min(max, n));
};
const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const final = (e?: ProgressEvent | null) => e?.step === "done" || e?.step === "error";

/** Setup problems are the owner's to fix: visitors get a plain sentence and the log gets the detail. */
function publicError(message: string): string {
  if (!/api.?key|authenticat|credit|billing|quota|unauthori[sz]ed|\b40[123]\b|storage error|--fake|No AI model/i.test(message)) return message;
  console.error(`run failed: ${message}`);
  return "Live runs are not available right now. Please try again later. The example maps still work.";
}

/** Progress lines can carry a provider's own error; visitors only need to know that a step failed. */
function publicEvent(e: ProgressEvent): ProgressEvent {
  const m = /^(extraction failed for \d+ companies): /.exec(e.message);
  if (!m) return e;
  console.error(e.message);
  return { ...e, message: m[1] };
}

function walk(dir: string, base = ""): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name), `${base}${d.name}/`) : [`${base}${d.name}`]));
}

export function createHostedHandler(o: HostedOptions) {
  const { store } = o;
  const perVisitor = o.runsPerVisitor ?? 3;
  const perDay = o.runsPerDay ?? 10;
  const maxCompanies = o.maxCompanies ?? 25;
  const maxCompetitors = 5;
  const live = !!o.fake || (o.keys && store.durable);
  const ttl = KEEP_DAYS * DAY;
  const examples = walk(o.examplesDir).filter((f) => STORED.test(f));

  /* ---------------------------------------------------------------- visitors */

  function visitorOf(req: http.IncomingMessage, res: http.ServerResponse): string {
    const found = /(?:^|;\s*)omm_id=([a-f0-9]{32})(?:;|$)/.exec(req.headers.cookie ?? "");
    const id = found?.[1] ?? randomBytes(16).toString("hex");
    const secure = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
    res.setHeader("Set-Cookie", `omm_id=${id}; Path=/; Max-Age=${ttl}; HttpOnly; SameSite=Lax${secure}`);
    return id;
  }

  /** Counters use the address, not the cookie, so clearing cookies gives no extra runs. Only a daily hash is stored. */
  function dayKeys(req: http.IncomingMessage) {
    const header = req.headers["x-vercel-forwarded-for"] ?? req.headers["x-forwarded-for"];
    let ip = String(header ?? req.socket.remoteAddress ?? "").split(",")[0].trim();
    // One home or phone gets a whole /64 of IPv6 addresses.
    if (ip.includes(":") && !ip.includes(".")) ip = ip.split("::")[0].split(":").slice(0, 4).join(":");
    const day = new Date().toISOString().slice(0, 10);
    const who = createHash("sha256").update(`${day}|${o.secret ?? ""}|${ip}`).digest("hex").slice(0, 32);
    return { visitor: `omm:runs:${day}:${who}`, total: `omm:runs:${day}:all`, saves: `omm:saves:${day}:${who}` };
  }

  async function runsLeft(req: http.IncomingMessage) {
    const k = dayKeys(req);
    const [mine, all] = await Promise.all([store.get(k.visitor), store.get(k.total)]);
    return Math.max(0, Math.min(perVisitor - Number(mine ?? 0), perDay - Number(all ?? 0)));
  }

  /** Counts one run before it starts. Returns a function that gives it back to the visitor, not to the daily total. */
  async function takeRun(req: http.IncomingMessage) {
    if (!live) throw new HttpError(503, "Live runs are not switched on yet. You can still explore, edit and download the example maps.");
    const k = dayKeys(req);
    if ((await store.add(k.visitor, 1, 2 * DAY)) > perVisitor) {
      await store.add(k.visitor, -1, 2 * DAY);
      throw new HttpError(429, `You have used your ${perVisitor} free live runs for today. They reset at midnight UTC. You can still explore, edit and download every map.`);
    }
    if ((await store.add(k.total, 1, 2 * DAY)) > perDay) {
      await Promise.all([store.add(k.total, -1, 2 * DAY), store.add(k.visitor, -1, 2 * DAY)]);
      throw new HttpError(429, "All of today's free live runs have been used. They reset at midnight UTC. You can still explore, edit and download every map.");
    }
    return {
      /** Nothing was spent: give the run back completely. */
      cancel: () => Promise.all([store.add(k.visitor, -1, 2 * DAY), store.add(k.total, -1, 2 * DAY)]),
      /** It failed part way: the visitor gets it back, but it still counts towards the owner's daily total. */
      refund: () => store.add(k.visitor, -1, 2 * DAY),
    };
  }

  /* ---------------------------------------------------------------- workspace */

  /** Files are stored as "<saved at>\n<content>"; an empty string marks an example the visitor deleted. */
  async function openWorkspace(visitor: string, wanted: (file: string) => boolean) {
    const key = `omm:files:${visitor}`;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omm-"));
    const saved = (await store.fields(key)).filter((f) => STORED.test(f));
    const fields = saved.filter(wanted);
    const values = await store.read(key, fields);
    const before = new Map<string, string>();
    const put = (file: string, content: string, at: Date) => {
      const f = path.join(dir, file);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, content);
      fs.utimesSync(f, at, at);
      before.set(file, content);
    };
    const deleted = new Set<string>();
    fields.forEach((f, i) => {
      const v = values[i];
      if (v === "") deleted.add(f.split("/")[0]);
      else if (v) put(f, v.slice(v.indexOf("\n") + 1), new Date(v.slice(0, v.indexOf("\n"))));
    });
    for (const f of examples) {
      if (!wanted(f) || before.has(f) || deleted.has(f.split("/")[0])) continue;
      const content = fs.readFileSync(path.join(o.examplesDir, f), "utf8");
      const made = /^generated_at: (\S+)/m.exec(content)?.[1];
      put(f, content, made ? new Date(made) : new Date(0));
    }

    const save = async () => {
      const now = walk(dir).filter((f) => STORED.test(f));
      const set: Record<string, string> = {};
      for (const f of now) {
        const content = fs.readFileSync(path.join(dir, f), "utf8");
        if (content !== before.get(f)) set[f] = `${new Date().toISOString()}\n${content}`;
      }
      const gone = [...before.keys()].filter((f) => !now.includes(f));
      const remove: string[] = [];
      for (const f of gone) {
        if (f.endsWith("/map.yaml") && examples.includes(f)) set[f] = "";
        else remove.push(f);
      }
      if (new Set([...saved, ...Object.keys(set)]).size > MAX_FILES) throw new HttpError(413, "Your workspace is full. Delete a map or a check first.");
      await store.write(key, set, remove, ttl);
    };
    return { dir, save, close: () => fs.rmSync(dir, { recursive: true, force: true }) };
  }

  /* ---------------------------------------------------------------- jobs */

  const jobsKey = (v: string) => `omm:jobs:${v}`;
  const eventsKey = (id: string) => `omm:events:${id}`;

  async function listJobs(visitor: string) {
    const records = (await store.range(jobsKey(visitor), -8)).map((s) => JSON.parse(s) as JobRecord);
    const jobs = await Promise.all(
      records.map(async ({ visitor: _, ...j }) => {
        const raw = (await store.range(eventsKey(j.id), -1))[0];
        let last = raw ? (JSON.parse(raw) as ProgressEvent) : null;
        if (!final(last) && Date.now() - Date.parse(j.startedAt) > STALE_MS) last = { step: "error", message: "This run stopped before it finished. Please try again." };
        return { ...j, status: last?.step === "done" ? "done" : last?.step === "error" ? "error" : "running", last };
      }),
    );
    return jobs.reverse();
  }

  async function streamEvents(req: http.IncomingMessage, res: http.ServerResponse, visitor: string, id: string) {
    const job = (await listJobs(visitor)).find((j) => j.id === id);
    if (!job) throw new HttpError(404, "job not found");
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" });
    let open = true;
    res.on("close", () => (open = false));
    res.write(": connected\n\n");
    const until = Date.now() + RUN_LIMIT_MS;
    let sent = 0;
    let quiet = 0;
    // The run may live in another process, so events come from the store.
    while (open && Date.now() < until) {
      const events = await store.range(eventsKey(id), sent);
      for (const e of events) res.write(`data: ${e}\n\n`);
      sent += events.length;
      if (events.some((e) => final(JSON.parse(e)))) break;
      if (Date.now() - Date.parse(job.startedAt) > STALE_MS) {
        res.write(`data: ${JSON.stringify({ step: "error", message: "This run stopped before it finished. Please try again." })}\n\n`);
        break;
      }
      quiet = events.length ? 0 : quiet + 1;
      if (quiet % 15 === 14) res.write(": still running\n\n");
      await new Promise((r) => setTimeout(r, o.fake ? 100 : 1000));
    }
    res.end();
  }

  /** Follows a run to its end: events go to the store, then the files, then the final event. */
  function trackRun(visitor: string, ws: { save: () => Promise<void>; close: () => void }, refund: () => Promise<unknown>) {
    let chain: Promise<unknown> = Promise.resolve();
    let last: ProgressEvent | undefined;
    let over = false;
    const send = (id: string, e: ProgressEvent) => (chain = chain.then(() => store.push(eventsKey(id), JSON.stringify(e), DAY)).catch((err: Error) => console.error(err.message)));
    return {
      onEvent: (job: Job, e: ProgressEvent) => {
        if (over) return;
        if (final(e)) last = e;
        else void send(job.id, publicEvent(e));
      },
      onJob: async (job: Job, finished: Promise<void>) => {
        const record: JobRecord = { id: job.id, kind: job.kind, query: job.query, slug: job.slug, startedAt: job.startedAt, visitor };
        await store.push(jobsKey(visitor), JSON.stringify(record), DAY);
        const work = (async () => {
          let timer: NodeJS.Timeout | undefined;
          const late = new Promise<void>((r) => (timer = setTimeout(r, RUN_LIMIT_MS)));
          await Promise.race([finished, late]);
          clearTimeout(timer);
          over = true;
          let end: ProgressEvent = last ?? { step: "error", message: "This took too long. Try again with fewer companies." };
          if (end.step === "done") {
            await ws.save().catch((err: Error) => (end = { step: "error", message: err.message }));
          }
          if (end.step === "error") {
            end = { ...end, message: publicError(end.message) };
            await refund().catch(() => {});
          }
          await send(job.id, end);
          await store.del(`omm:lock:${visitor}`).catch(() => {});
          await finished;
        })().finally(ws.close);
        (o.waitUntil ?? (() => {}))(work.catch((err: Error) => console.error(err.message)));
      },
    };
  }

  /** Keeps a run within what the owner pays for. */
  function limitJob(b: Record<string, unknown>): Record<string, unknown> {
    const region = /^[a-z]{2}$/i.test(String(b.region ?? "")) ? b.region : undefined;
    if (b.kind === "check") return { kind: "check", url: text(b.url, 300), market: text(b.market, 80), region, competitors: clamp(b.competitors, 3, maxCompetitors, maxCompetitors) };
    if (b.kind === "refresh") return { kind: "refresh", slug: text(b.slug, 80), queries: 6 };
    return {
      kind: "generate",
      query: text(b.query, 100),
      max: clamp(b.max, 5, maxCompanies, maxCompanies),
      queries: clamp(b.queries, 1, 12, 12),
      categories: text(b.categories, 500) || undefined,
      theme: b.theme === "dark" ? "dark" : "light",
      region,
      keyPages: b.keyPages === false ? false : undefined,
    };
  }

  /* ---------------------------------------------------------------- requests */

  const send = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };

  async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY) throw new HttpError(413, "That is too large to save.");
      chunks.push(Buffer.from(c as Buffer));
    }
    try {
      const v: unknown = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
      if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      /* reported below */
    }
    throw new HttpError(400, "invalid JSON");
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", "http://localhost");
    // vercel.json sends every /api/ path here and also passes it along as __path.
    const passed = url.searchParams.get("__path");
    if (passed !== null) {
      if (/^\/api(?:\/index)?\/?$/.test(url.pathname)) url.pathname = `/api/${passed}`;
      url.searchParams.delete("__path");
      req.url = url.pathname + url.search;
    }
    const [api, area, name, sub] = url.pathname.split("/").filter(Boolean);
    if (api !== "api") throw new HttpError(404, "not found");
    const write = req.method !== "GET" && req.method !== "HEAD";
    if (write && req.headers.origin) {
      const from = URL.canParse(req.headers.origin) ? new URL(req.headers.origin).host : "";
      if (from !== (req.headers["x-forwarded-host"] ?? req.headers.host)) throw new HttpError(403, "not allowed from another site");
    }
    const visitor = visitorOf(req, res);

    if (area === "info") {
      return send(res, 200, {
        fake: !!o.fake,
        version: VERSION,
        outDir: "",
        keys: { olostep: o.keys, anthropic: o.keys },
        ai: o.ai ?? [],
        hosted: { live, left: live ? await runsLeft(req) : 0, perVisitor, maxCompanies, maxCompetitors, keepDays: KEEP_DAYS },
      });
    }
    if (area === "jobs" && !write) {
      if (!name) return send(res, 200, await listJobs(visitor));
      if (sub === "events") return streamEvents(req, res, visitor, name);
      throw new HttpError(404, "not found");
    }

    let body = write ? await readBody(req) : undefined;
    const startsJob = area === "jobs" && req.method === "POST";
    const startsFit = area === "maps" && sub === "fit" && req.method === "POST";
    if (startsJob) body = limitJob(body!);
    if (write && !startsJob && !startsFit && (await store.add(dayKeys(req).saves, 1, 2 * DAY)) > MAX_SAVES_PER_DAY) {
      throw new HttpError(429, "Too many changes today. Please come back tomorrow.");
    }

    const slug = area === "maps" ? name : startsJob && body!.kind === "refresh" ? String(body!.slug) : undefined;
    const ws = await openWorkspace(visitor, (f) => {
      if (area === "checks") return name ? f === `.checks/${name}.json` : f.startsWith(".checks/");
      if (slug) return f.startsWith(`${slug}/`);
      return area === "maps" && f.endsWith("/map.yaml");
    });
    let handedOver = false;
    const lock = `omm:lock:${visitor}`;
    let locked = false;
    let run: Awaited<ReturnType<typeof takeRun>> | undefined;
    try {
      if (startsJob) {
        const busy = (await listJobs(visitor)).find((j) => j.status === "running");
        if (busy) throw new HttpError(409, "You already have a run in progress. Showing its progress.", { jobId: busy.id });
        if (body!.kind === "refresh" && slug && fs.existsSync(path.join(ws.dir, slug, "map.yaml"))) {
          const n = readMapFile(path.join(ws.dir, slug, "map.yaml")).categories.reduce((a, c) => a + c.companies.length, 0);
          if (n > maxCompanies + 10) throw new HttpError(422, `On this site, only maps of up to ${maxCompanies + 10} companies can be refreshed. Run the app on your own computer to refresh larger ones.`);
        }
        locked = await store.claim(lock, "1", Math.ceil(STALE_MS / 1000));
        if (!locked) throw new HttpError(409, "You already have a run in progress.");
      }
      if (startsJob || startsFit) run = await takeRun(req);
      const track = trackRun(visitor, ws, async () => run?.refund());
      const handler = createHandler({
        outDir: ws.dir,
        fake: o.fake,
        hooks: {
          body,
          jobId: () => randomBytes(8).toString("hex"),
          beforeReply: async (status) => {
            if (!write || handedOver) return;
            if (status < 400) await ws.save();
            // 502: a "Where do I fit?" check that failed after pages were read.
            else if (run) await (status === 502 ? run.refund() : run.cancel());
            run = undefined;
          },
          onEvent: track.onEvent,
          onJob: async (job, finished) => {
            handedOver = true;
            await track.onJob(job, finished);
          },
        },
      });
      const closed = new Promise<void>((r) => res.once("close", r).once("finish", r));
      await handler(req, res);
      await closed;
    } catch (err) {
      if (run && !handedOver) await run.cancel().catch(() => {});
      throw err;
    } finally {
      if (!handedOver) {
        if (locked) await store.del(lock).catch(() => {});
        ws.close();
      }
    }
  }

  return async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    try {
      await handle(req, res);
    } catch (err) {
      if (!(err instanceof HttpError)) console.error(err);
      if (res.headersSent) return void res.end();
      if (err instanceof HttpError) return send(res, err.status, { error: err.message, ...err.extra });
      send(res, 500, { error: "Something went wrong. Please try again." });
    }
  };
}
