import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoModelError } from "../src/llm/client.js";
import { llmFromEnv, providersFromEnv } from "../src/llm/setup.js";
import { extractFacts } from "../src/pipeline/extract.js";

const KEYS = { GEMINI_API_KEY: "gem-secret", GROQ_API_KEY: "groq-secret", ANTHROPIC_API_KEY: "ant-secret" };
type Who = "gemini" | "groq" | "anthropic";
type Reply = () => Response | Promise<Response>;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const KEEP = JSON.stringify({ keep: ["acme.com"] });
const chat = (content: string, finish_reason = "stop") => json(200, { choices: [{ finish_reason, message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 20 } });
const claude = () =>
  json(200, { id: "m", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: "end_turn", content: [{ type: "text", text: KEEP }], usage: { input_tokens: 7, output_tokens: 3 } });

let calls: { who: Who; body: any; headers: Headers }[];
let warned: string[];

/** Answers each provider's calls in turn; the last reply repeats. */
function serve(replies: Partial<Record<Who, Reply[]>>) {
  vi.stubGlobal("fetch", async (input: string | URL | Request, init: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const who: Who = url.startsWith("https://generativelanguage.googleapis.com/") ? "gemini" : url.startsWith("https://api.groq.com/") ? "groq" : "anthropic";
    const n = calls.filter((c) => c.who === who).length;
    calls.push({ who, body: JSON.parse(String(init.body)), headers: new Headers(init.headers) });
    const list = replies[who];
    if (!list) throw new Error(`unexpected call to ${who}`);
    return list[Math.min(n, list.length - 1)]();
  });
}
const order = () => calls.map((c) => c.who);
const screen = (env = KEYS as Record<string, string>, model?: string) => llmFromEnv(model, env).screen("tea", [{ domain: "acme.com" }]);

beforeEach(() => {
  calls = [];
  warned = [];
  vi.spyOn(console, "warn").mockImplementation((m) => void warned.push(String(m)));
  for (const [k, v] of Object.entries(KEYS)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("AI providers", () => {
  it("lists the providers that have a key, Gemini first and Claude last", () => {
    expect(providersFromEnv(KEYS)).toEqual(["gemini", "groq", "anthropic"]);
    expect(providersFromEnv({ GROQ_API_KEY: "x", GEMINI_API_KEY: "  " })).toEqual(["groq"]);
    expect(providersFromEnv({})).toEqual([]);
  });

  it("asks only Gemini while it works", async () => {
    serve({ gemini: [() => chat(KEEP)] });
    const llm = llmFromEnv(undefined, KEYS);
    expect(await llm.screen("tea", [{ domain: "acme.com" }])).toEqual(["acme.com"]);
    expect(order()).toEqual(["gemini"]);
    expect(calls[0].headers.get("authorization")).toBe("Bearer gem-secret");
    expect(calls[0].body.model).toBe("gemini-helium");
    expect(calls[0].body.response_format.json_schema.schema).toMatchObject({ type: "object", required: ["keep"], additionalProperties: false });
    expect(llm.usage).toEqual({ inputTokens: 10, outputTokens: 10, calls: 1 });
    expect(llm.model).toBe("gemini-helium");
  });

  it("goes to Groq when Gemini's key is refused, and does not ask Gemini again", async () => {
    // Gemini reports a bad key as a 400, inside a list.
    serve({ gemini: [() => json(400, [{ error: { code: 400, message: "Please pass a valid API key" } }])], groq: [() => chat(KEEP)] });
    const llm = llmFromEnv(undefined, KEYS);
    await llm.screen("tea", [{ domain: "acme.com" }]);
    await llm.screen("tea", [{ domain: "acme.com" }]);
    expect(order()).toEqual(["gemini", "groq", "groq"]);
    expect(llm.model).toBe("openai/gpt-oss-120b");
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain("trying Groq");
  });

  it("goes to Claude when Gemini and Groq both fail", async () => {
    serve({ gemini: [() => json(503, {})], groq: [() => json(413, { error: { message: "Request too large" } })], anthropic: [claude] });
    const llm = llmFromEnv(undefined, KEYS);
    expect(await llm.screen("tea", [{ domain: "acme.com" }])).toEqual(["acme.com"]);
    expect(order()).toEqual(["gemini", "groq", "anthropic"]);
    expect(llm.model).toBe("claude-haiku-5-5");
  });

  it.each([
    ["a network failure", () => Promise.reject(new Error("down"))],
    ["a cut-off answer", () => chat('{"keep":[', "length")],
    ["broken JSON", () => chat("Sure! Here it is")],
    ["an answer in the wrong shape", () => chat('{"other":1}')],
    ["a daily limit", () => json(429, { error: { message: "Quota exceeded", details: [{ quotaId: "GenerateRequestsPerDayPerProject" }] } })],
  ] as [string, Reply][])("switches on %s", async (_, reply) => {
    serve({ gemini: [reply], groq: [() => chat(KEEP)] });
    expect(await screen()).toEqual(["acme.com"]);
    expect(order()).toEqual(["gemini", "groq"]);
  });

  it("waits for a busy provider when no other can answer", async () => {
    serve({ gemini: [() => json(429, { error: { message: "Please retry in 1s" } }), () => chat(KEEP)], groq: [() => json(401, { error: { message: "Invalid API Key" } })] });
    expect(await screen({ GEMINI_API_KEY: "gem-secret", GROQ_API_KEY: "groq-secret" })).toEqual(["acme.com"]);
    expect(order()).toEqual(["gemini", "groq", "gemini"]);
  });

  it("does not wait for a provider that is busy for minutes", async () => {
    serve({ groq: [() => json(429, { error: { message: "busy" } }, { "retry-after": "600" })] });
    await expect(screen({ GROQ_API_KEY: "groq-secret" })).rejects.toThrow("429 busy");
    expect(order()).toEqual(["groq"]);
  });

  it("stops the run when every key is refused, without printing a key", async () => {
    serve({
      gemini: [() => json(403, { error: { message: "gem-secret is blocked" } })],
      groq: [() => json(401, { error: { message: "Invalid API Key" } })],
      anthropic: [() => json(401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } })],
    });
    const llm = llmFromEnv(undefined, KEYS);
    const err = await extractFacts(llm, "tea", [{ domain: "acme.com", url: "https://acme.com", pages: [] }]).catch((e) => e);
    expect(err).toBeInstanceOf(NoModelError);
    expect(err.message).toMatch(/Gemini: .*Groq: .*Claude: /);
    expect(err.message + warned.join()).not.toContain("secret");
  });

  it("asks a model chosen by name first", async () => {
    serve({ gemini: [() => chat(KEEP)], anthropic: [() => json(404, { type: "error", error: { type: "not_found_error", message: "no" } })] });
    await screen(KEYS, "claude-opus-5-6");
    expect(order()).toEqual(["anthropic", "gemini"]);
    expect(calls[0].body.model).toBe("claude-opus-5-6");
    expect(() => llmFromEnv("gemini-helium", { GROQ_API_KEY: "x" })).toThrow("GEMINI_API_KEY");
  });

  it("lets GEMINI_MODEL and GROQ_MODEL replace the defaults", async () => {
    serve({ gemini: [() => json(404, {})], groq: [() => chat(KEEP)] });
    await screen({ ...KEYS, GEMINI_MODEL: "gemini-3.5-flash-lite", GROQ_MODEL: "qwen/qwen3.8-27b" });
    expect(calls.map((c) => c.body.model)).toEqual(["gemini-3.5-flash-lite", "qwen/qwen3.8-27b"]);
    expect(calls[1].body.reasoning_effort).toBeUndefined();
  });
});
