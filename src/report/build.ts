/**
 * "How this map was built": each pipeline step with the API calls it made, copy-paste code for
 * those calls (curl, Node.js, Python) filled in with this map's own data, and a runnable script.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OPEN_SOURCE_VALUES, PRICING_VALUES } from "../llm/provider.js";
import { clusterPrompt, extractPrompt, screenPrompt, type Prompt } from "../llm/prompts.js";
import { discoveryQueries } from "../pipeline/discover.js";
import type { StepKey, TraceCall } from "../pipeline/trace.js";
import type { MarketMap, RunInfo } from "../types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
/** templates/ sits at the package root: ../../templates from src/report or dist/report. */
const TEMPLATE = path.resolve(here, "..", "..", "templates", "rebuild.mjs");

export const DEFAULT_MODEL = "claude-haiku-5-5";
const ANTHROPIC_VERSION = "2026-10-21";
const BS = "\\";

export interface Code {
  curl: string;
  node: string;
  python: string;
}

export interface GuideStep {
  key: StepKey;
  label: string;
  what: string;
  ms: number;
  credits: number;
  tokens: number;
  calls: TraceCall[];
  code?: Code;
}

export interface BuildGuide {
  /** False for maps made before calls were recorded: counts are then not shown. */
  traced: boolean;
  summary: { ms: number; credits: number; searches: number; pages: number; claudeCalls: number; tokens: number; model: string };
  steps: GuideStep[];
  script: { file: string; setup: string; run: string };
}

/* ------------------------------------------------------------------ schemas */

const obj = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const sourced = (value: Record<string, unknown>) => obj({ value, source: { type: "string" } });

export const SCHEMAS = {
  screen: obj({ keep: { type: "array", items: { type: "string" } } }),
  extract: obj({
    companies: {
      type: "array",
      items: obj({
        domain: { type: "string" },
        name: { type: "string" },
        relevant: { type: "boolean" },
        description: sourced({ type: "string" }),
        productType: sourced({ type: "string" }),
        pricing: sourced({ type: "string", enum: [...PRICING_VALUES] }),
        audience: sourced({ type: "string" }),
        openSource: sourced({ type: "string", enum: [...OPEN_SOURCE_VALUES] }),
      }),
    },
  }),
  cluster: obj({
    categories: { type: "array", items: obj({ name: { type: "string" }, description: { type: "string" } }) },
    assignments: { type: "array", items: obj({ domain: { type: "string" }, category: { type: "string" }, confidence: { type: "number" } }) },
  }),
};

/* ------------------------------------------------------------------ code */

/** A value as a Python literal (JSON's true/false/null differ). */
function py(v: unknown, indent = 0): string {
  const pad = " ".repeat(indent);
  if (v === null || v === undefined) return "None";
  if (typeof v === "boolean") return v ? "True" : "False";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) {
    if (v.every((x) => typeof x !== "object" || x === null)) return `[${v.map((x) => py(x)).join(", ")}]`;
    return `[\n${v.map((x) => `${pad}    ${py(x, indent + 4)}`).join(",\n")},\n${pad}]`;
  }
  const entries = Object.entries(v as Record<string, unknown>);
  if (!entries.length) return "{}";
  return `{\n${entries.map(([k, x]) => `${pad}    ${JSON.stringify(k)}: ${py(x, indent + 4)}`).join(",\n")},\n${pad}}`;
}

/** JSON inside single quotes for a POSIX shell. */
const shellJson = (v: unknown) => `'${JSON.stringify(v, null, 2).replace(/'/g, `'${BS}''`)}'`;

/** JSON pretty-printed and re-indented to sit inside generated code. */
const jsIndent = (v: unknown, indent: number) => JSON.stringify(v, null, 2).replace(/\n/g, `\n${" ".repeat(indent)}`);

function olostepCode(endpoint: "searches" | "scrapes", body: Record<string, unknown>, read: { node: string; python: string }): Code {
  const url = `https://api.olostep.com/v1/${endpoint}`;
  return {
    curl: [
      `curl -X POST ${url} ${BS}`,
      `  -H "Authorization: Bearer $OLOSTEP_API_KEY" ${BS}`,
      `  -H "Content-Type: application/json" ${BS}`,
      `  -d ${shellJson(body)}`,
    ].join("\n"),
    node: [
      `const res = await fetch("${url}", {`,
      `  method: "POST",`,
      `  headers: { Authorization: \`Bearer \${process.env.OLOSTEP_API_KEY}\`, "Content-Type": "application/json" },`,
      `  body: JSON.stringify(${jsIndent(body, 2)}),`,
      `});`,
      `const { result } = await res.json();`,
      read.node,
    ].join("\n"),
    python: [
      `import os`,
      `import requests`,
      ``,
      `res = requests.post(`,
      `    "${url}",`,
      `    headers={"Authorization": f"Bearer {os.environ['OLOSTEP_API_KEY']}"},`,
      `    json=${py(body, 4)},`,
      `    timeout=60,`,
      `)`,
      `result = res.json()["result"]`,
      read.python,
    ].join("\n"),
  };
}

function claudeCode(model: string, prompt: Prompt, schema: unknown): Code {
  const body = {
    model,
    max_tokens: 16000,
    system: prompt.system,
    messages: [{ role: "user", content: prompt.user }],
    output_config: { format: { type: "json_schema", schema } },
  };
  return {
    curl: [
      `curl https://api.anthropic.com/v1/messages ${BS}`,
      `  -H "Content-Type: application/json" ${BS}`,
      `  -H "x-api-key: $ANTHROPIC_API_KEY" ${BS}`,
      `  -H "anthropic-version: ${ANTHROPIC_VERSION}" ${BS}`,
      `  -d ${shellJson(body)}`,
    ].join("\n"),
    node: [
      `import Anthropic from "@anthropic-ai/sdk";`,
      ``,
      `const client = new Anthropic(); // reads ANTHROPIC_API_KEY`,
      ``,
      `const response = await client.messages.create({`,
      `  model: ${JSON.stringify(model)},`,
      `  max_tokens: 16000,`,
      `  system: ${JSON.stringify(prompt.system)},`,
      `  messages: [{ role: "user", content: ${JSON.stringify(prompt.user)} }],`,
      `  // Structured outputs: the answer always matches this JSON schema.`,
      `  output_config: { format: { type: "json_schema", schema: ${jsIndent(schema, 2)} } },`,
      `});`,
      `const text = response.content.find((b) => b.type === "text")?.text ?? "{}";`,
      `console.log(JSON.parse(text));`,
    ].join("\n"),
    python: [
      `import json`,
      ``,
      `import anthropic`,
      ``,
      `client = anthropic.Anthropic()  # reads ANTHROPIC_API_KEY`,
      ``,
      `SCHEMA = ${py(schema)}`,
      ``,
      `response = client.messages.create(`,
      `    model=${JSON.stringify(model)},`,
      `    max_tokens=16000,`,
      `    system=${JSON.stringify(prompt.system)},`,
      `    messages=[{"role": "user", "content": ${JSON.stringify(prompt.user)}}],`,
      `    # Structured outputs: the answer always matches SCHEMA.`,
      `    output_config={"format": {"type": "json_schema", "schema": SCHEMA}},`,
      `)`,
      `text = next(b.text for b in response.content if b.type == "text")`,
      `print(json.loads(text))`,
    ].join("\n"),
  };
}

/** Code samples and the script call Claude, so they need a Claude model even when another provider built the map. */
const claudeModel = (model: string) => (/^claude[^+]*$/.test(model) ? model : DEFAULT_MODEL);

/* ------------------------------------------------------------------ guide */

function configOf(map: MarketMap, run: RunInfo | null) {
  const companies = map.categories.reduce((n, c) => n + c.companies.length, 0);
  return (
    run?.trace?.config ?? {
      query: map.query,
      queries: discoveryQueries(map.query, 12),
      max: Math.max(5, companies),
      keyPages: true,
      model: run?.llm.model && run.llm.model !== "fake" ? run.llm.model : DEFAULT_MODEL,
    }
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

export function buildGuide(map: MarketMap, run: RunInfo | null): BuildGuide {
  const cfg = configOf(map, run);
  const model = cfg.model === "fake" ? DEFAULT_MODEL : cfg.model;
  const sampleModel = claudeModel(model);
  const byClaude = sampleModel === model;
  const ai = byClaude ? "Claude" : "AI";
  const swap = byClaude ? "" : " The code here does the same step with Claude.";
  const all = map.categories.flatMap((c) => c.companies);
  const sample = all.slice(0, 3);
  const traced = !!run?.trace;
  const tsteps = new Map((run?.trace?.steps ?? []).map((s) => [s.key, s]));
  const T = run?.timingsMs ?? {};
  const count = (key: StepKey, endpoint: string) => tsteps.get(key)?.calls.find((c) => c.endpoint === endpoint)?.count ?? 0;
  const q0 = run?.trace?.examples.searchQuery ?? cfg.queries[0] ?? `best ${map.query} tools`;
  const scrapeUrl = run?.trace?.examples.scrapeUrl ?? sample[0]?.url ?? "https://example.com";
  const region = cfg.region ? { country: cfg.region } : {};

  const searches = count("discover", "POST /v1/searches");
  const listPages = count("discover", "POST /v1/scrapes") + count("discover", "POST /v1/batches");
  const readPages = count("read", "POST /v1/scrapes") + count("read", "POST /v1/batches");
  const screened = run?.counts.screenedOut;

  const defs: { key: StepKey; label: string; what: string; code?: Code }[] = [
    {
      key: "discover",
      label: "Search the web",
      what: traced
        ? `Ran ${plural(searches, "Olostep search", "Olostep searches")} such as “${q0}”, then read ${plural(listPages, "“best tools” list page")} and collected every company they link to.`
        : `Ran Olostep searches such as “${q0}”, then read the top “best tools” list pages and collected every company they link to.`,
      code: olostepCode("searches", { query: q0, limit: 25, ...region }, {
        node: `for (const link of result.links) console.log(link.title, link.url);`,
        python: `for link in result["links"]:\n    print(link["title"], link["url"])`,
      }),
    },
    {
      key: "screen",
      label: "Screen out non-companies",
      what:
        `One ${ai} call looked at each candidate's domain and title and dropped blogs, directories and publishers` +
        (screened !== undefined ? ` (${plural(screened, "site")} dropped)` : "") +
        ` before any of them were read. That saves most of the scraping time and credits.${swap}`,
      code: claudeCode(sampleModel, screenPrompt(cfg.query, sample.map((c) => ({ domain: c.domain, hint: c.name }))), SCHEMAS.screen),
    },
    {
      key: "read",
      label: "Read company sites",
      what:
        `Olostep scraped ${traced ? plural(readPages, "page") : "each company's homepage"} as markdown, 40 at a time: every homepage, ` +
        `then the pricing and about pages each homepage links to. Slow sites are skipped after a time limit.`,
      code: olostepCode("scrapes", { url_to_scrape: scrapeUrl, formats: ["markdown"], ...region }, {
        node: `console.log(result.markdown_content);`,
        python: `print(result["markdown_content"])`,
      }),
    },
    {
      key: "extract",
      label: "Extract the facts",
      what:
        `${ai} read the pages, five companies per call, and returned each company's description, product type, pricing, ` +
        `audience and open-source status, each with the page it came from. Structured outputs keep every answer in the schema.${swap}`,
      code: claudeCode(
        sampleModel,
        extractPrompt(cfg.query, [
          { domain: sample[0]?.domain ?? "example.com", url: sample[0]?.url ?? "https://example.com", pages: [{ url: sample[0]?.url ?? "https://example.com", markdown: "(the homepage markdown from the Olostep scrape above)" }] },
        ]),
        SCHEMAS.extract,
      ),
    },
    {
      key: "cluster",
      label: "Group into categories",
      what: `One ${ai} call proposed the categories and placed every company, with a confidence score. Placements below 0.6 are marked on the map.${swap}`,
      code: claudeCode(
        sampleModel,
        clusterPrompt(
          cfg.query,
          sample.map((c) => ({ domain: c.domain, name: c.name, productType: c.productType.value, description: c.description.value })),
        ),
        SCHEMAS.cluster,
      ),
    },
    {
      key: "render",
      label: "Draw the map",
      what: `Drawn on your machine with no API calls: the poster, companies.csv, the gap report and the share page.`,
    },
  ];

  const steps: GuideStep[] = defs
    .filter((d) => !traced || tsteps.has(d.key) || d.key === "render")
    .map((d) => {
      const t = tsteps.get(d.key);
      return {
        ...d,
        ms: t?.ms ?? T[d.key] ?? 0,
        credits: t?.credits ?? 0,
        tokens: (t?.inputTokens ?? 0) + (t?.outputTokens ?? 0),
        calls: t?.calls ?? [],
      };
    });

  const sum = (f: (c: TraceCall) => boolean) => steps.reduce((n, s) => n + s.calls.filter(f).reduce((m, c) => m + c.count, 0), 0);
  return {
    traced,
    summary: {
      ms: T.total ?? 0,
      credits: run?.olostep.credits ?? 0,
      searches: sum((c) => c.endpoint === "POST /v1/searches"),
      pages: sum((c) => c.endpoint === "POST /v1/scrapes" || c.endpoint === "POST /v1/batches"),
      claudeCalls: run?.llm.calls ?? sum((c) => c.service !== "olostep"),
      tokens: (run?.llm.inputTokens ?? 0) + (run?.llm.outputTokens ?? 0),
      model,
    },
    steps,
    script: {
      file: "rebuild.mjs",
      setup: "npm install @anthropic-ai/sdk",
      run: "OLOSTEP_API_KEY=... ANTHROPIC_API_KEY=... node rebuild.mjs",
    },
  };
}

/* ------------------------------------------------------------------ script */

/** A standalone Node script that rebuilds this map with the raw APIs. */
export function rebuildScript(map: MarketMap, run: RunInfo | null): string {
  const cfg = configOf(map, run);
  const config = {
    query: cfg.query,
    queries: cfg.queries,
    max: cfg.max,
    ...(cfg.region ? { region: cfg.region } : {}),
    model: claudeModel(cfg.model),
  };
  const template = fs.readFileSync(TEMPLATE, "utf8");
  const line = /^const CONFIG = .*\/\/ @config$/m;
  if (!line.test(template)) throw new Error("rebuild template is missing its CONFIG line");
  // A function replacement keeps any "$" in the query literal.
  return template.replace(line, () => `const CONFIG = ${JSON.stringify(config)}; // @config`);
}

export function readRun(dir: string): RunInfo | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "run.json"), "utf8")) as RunInfo;
  } catch {
    return null;
  }
}
