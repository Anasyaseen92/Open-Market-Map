import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHostedHandler, type HostedOptions } from "../src/server/hosted.js";
import { MemoryStore, RedisStore, storeFromEnv } from "../src/server/store.js";

const examplesDir = path.resolve("site/examples");
const servers: http.Server[] = [];
afterEach(() => servers.splice(0).forEach((s) => s.close()));

async function start(o: Partial<HostedOptions> = {}) {
  const server = http.createServer(createHostedHandler({ store: new MemoryStore(true), examplesDir, fake: true, keys: false, ...o }));
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  /** A browser: keeps its cookie, and has its own address. */
  return (ip: string) => {
    let cookie = "";
    const call = async (p: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) => {
      const res = await fetch(base + p, { method, headers: { "x-forwarded-for": ip, ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
      cookie ||= res.headers.get("set-cookie")!.split(";")[0];
      const text = await res.text();
      return { status: res.status, text, json: () => JSON.parse(text) };
    };
    const run = async (body: object) => {
      const r = await call("/api/jobs", "POST", body);
      return r.status === 202 ? call(`/api/jobs/${r.json().jobId}/events`) : r;
    };
    return { call, run, forget: () => (cookie = "") };
  };
}

describe("hosted app", () => {
  it("starts with the example maps, and keeps each visitor's changes private", async () => {
    const browser = await start();
    const [a, b] = [browser("1.1.1.1"), browser("2.2.2.2")];
    const list = (await a.call("/api/maps")).json();
    expect(list.map((m: { slug: string }) => m.slug).sort()).toEqual(fs.readdirSync(examplesDir).sort());

    const slug = "vector-databases";
    const d = (await a.call(`/api/maps/${slug}`)).json();
    d.map.categories[0].name = "Renamed by A";
    expect((await a.call(`/api/maps/${slug}`, "PUT", { map: d.map })).status).toBe(200);
    expect((await a.call(`/api/maps/${slug}/map.svg`)).text).toContain("Renamed by A");
    expect((await b.call(`/api/maps/${slug}/map.svg`)).text).not.toContain("Renamed by A");

    expect((await a.call(`/api/maps/${slug}`, "DELETE")).status).toBe(200);
    expect((await a.call(`/api/maps/${slug}`)).status).toBe(404);
    expect((await a.call("/api/maps")).json()).toHaveLength(list.length - 1);
    expect((await b.call(`/api/maps/${slug}`)).status).toBe(200);
  }, 60_000);

  it("generates a map within the size limit, streams it, and hides it from others", async () => {
    const browser = await start({ maxCompanies: 10 });
    const [a, b] = [browser("1.1.1.1"), browser("2.2.2.2")];
    const { jobId } = (await a.call("/api/jobs", "POST", { query: "robot vacuums", max: 150 })).json();
    expect((await a.call("/api/jobs", "POST", { query: "something else" })).status).toBe(409);
    expect((await b.call(`/api/jobs/${jobId}/events`)).status).toBe(404);
    expect((await a.call(`/api/jobs/${jobId}/events`)).text).toContain('"step":"done"');
    expect((await a.call("/api/maps")).json()[0]).toMatchObject({ slug: "robot-vacuums", companies: 10 });
    expect((await a.call("/api/jobs")).json()[0]).toMatchObject({ id: jobId, status: "done" });
    expect((await b.call("/api/maps/robot-vacuums")).status).toBe(404);
    for (const f of ["map.png", "companies.csv", "share/index.html"]) expect((await a.call(`/api/maps/robot-vacuums/${f}`)).status).toBe(200);
  }, 60_000);

  it("allows 3 runs per visitor per day, counted by address, and a total for everyone", async () => {
    const browser = await start({ runsPerDay: 4, maxCompanies: 5 });
    const a = browser("1.1.1.1");
    expect((await a.run({ query: "tea" })).status).toBe(200);
    expect((await a.run({ kind: "check", url: "acme.com" })).status).toBe(200);
    // A bad address costs nothing.
    expect((await a.call("/api/maps/vector-databases/fit", "POST", { url: "localhost" })).status).toBe(422);
    expect((await a.call("/api/info")).json().hosted.left).toBe(1);
    expect((await a.call("/api/maps/vector-databases/fit", "POST", { url: "acme.com" })).status).toBe(200);
    expect((await a.run({ query: "coffee" })).status).toBe(429);
    a.forget();
    expect((await a.run({ query: "coffee" })).status).toBe(429);

    const b = browser("2.2.2.2");
    expect((await b.run({ query: "coffee" })).status).toBe(200);
    const last = await b.run({ query: "juice" });
    expect(last.status).toBe(429);
    expect(last.json().error).toMatch(/All of today's/);
  }, 60_000);

  it("never starts a paid run it cannot count, and refuses other sites", async () => {
    const browser = await start({ fake: false, keys: true, store: new MemoryStore() });
    const a = browser("1.1.1.1");
    expect((await a.run({ query: "tea" })).status).toBe(503);
    expect((await a.call("/api/info")).json().hosted).toMatchObject({ live: false, left: 0 });
    expect((await a.call("/api/maps/vector-databases", "DELETE", undefined, { origin: "https://evil.example" })).status).toBe(403);
    expect((await a.call("/api/maps/..%2F..%2Fetc")).status).toBe(404);
  });

  it("accepts the path the way vercel.json passes it, and cleans up its folders", async () => {
    const mine = () => fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith("omm-") && !d.startsWith("omm-site")).length;
    const before = mine();
    const a = (await start())("1.1.1.1");
    expect((await a.call("/api/index?__path=maps/vector-databases/companies.csv&download")).text).toMatch(/^name,url/);
    await new Promise((r) => setTimeout(r, 50));
    expect(mine()).toBeLessThanOrEqual(before);
  });
});

describe("Redis store", () => {
  it("sends each change as one transaction with its expiry, and reports errors", async () => {
    const sent: { path?: string; auth?: string; commands: unknown[][] }[] = [];
    let reply: unknown = [];
    const server = http.createServer(async (req, res) => {
      let body = "";
      for await (const c of req) body += c;
      sent.push({ path: req.url, auth: req.headers.authorization, commands: JSON.parse(body) });
      res.end(JSON.stringify(reply));
    });
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const store = storeFromEnv({ KV_REST_API_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}/`, KV_REST_API_TOKEN: "test-token" });
    expect(store).toBeInstanceOf(RedisStore);

    reply = [{ result: 2 }, { result: 1 }];
    expect(await store.add("runs", 1, 60)).toBe(2);
    expect(sent[0]).toEqual({ path: "/multi-exec", auth: "Bearer test-token", commands: [["INCRBY", "runs", 1], ["EXPIRE", "runs", 60]] });
    reply = [{ result: null }];
    expect(await store.claim("lock", "1", 9)).toBe(false);
    reply = [{ result: 1 }, { result: 1 }, { result: 1 }];
    await store.write("files", { a: "1" }, ["b"], 60);
    expect(sent[2].commands).toEqual([["HSET", "files", "a", "1"], ["HDEL", "files", "b"], ["EXPIRE", "files", 60]]);
    reply = [{ error: "ERR full" }];
    await expect(store.get("x")).rejects.toThrow("Storage error: ERR full");
    expect(storeFromEnv({}).durable).toBe(false);
  });
});
