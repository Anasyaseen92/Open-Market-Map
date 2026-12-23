/**
 * Records which API calls each pipeline step made, for the "How it was built" guide.
 * Wraps the web and LLM clients, so the pipeline code itself does not change.
 */
import type { LlmProvider } from "../llm/provider.js";
import type { WebClient } from "../olostep/client.js";

export type StepKey = "discover" | "screen" | "read" | "extract" | "cluster" | "render";

export interface TraceCall {
  service: "olostep" | "claude" | "ai";
  /** e.g. "POST /v1/searches" */
  endpoint: string;
  /** Requests made (for scrapes: pages). */
  count: number;
}

export interface TraceStep {
  key: StepKey;
  ms: number;
  credits: number;
  inputTokens: number;
  outputTokens: number;
  calls: TraceCall[];
}

export interface BuildTrace {
  config: { query: string; queries: string[]; max: number; region?: string; keyPages: boolean; model: string };
  steps: TraceStep[];
  /** A few real inputs, so code samples use this map's own data. */
  examples: { searchQuery?: string; scrapeUrl?: string };
}

const ORDER: StepKey[] = ["discover", "screen", "read", "extract", "cluster", "render"];

export class Tracer {
  private current: StepKey = "discover";
  private steps = new Map<StepKey, TraceStep>();
  private snap = { credits: 0, input: 0, output: 0 };
  readonly examples: BuildTrace["examples"] = {};
  readonly web: WebClient;
  readonly llm: LlmProvider;

  constructor(private base: { web: WebClient; llm: LlmProvider }) {
    const t = this;
    const inner = base.web;
    this.web = {
      get credits() {
        return inner.credits;
      },
      async search(q, o) {
        t.examples.searchQuery ??= q;
        t.add("olostep", "POST /v1/searches", 1);
        return inner.search(q, o);
      },
      async map(u, o) {
        t.add("olostep", "POST /v1/maps", 1);
        return inner.map(u, o);
      },
      async batchScrape(items, o) {
        const res = await inner.batchScrape(items, o);
        if (t.current === "read") t.examples.scrapeUrl ??= items[0]?.url;
        t.add("olostep", res.batchId ? "POST /v1/batches" : "POST /v1/scrapes", items.length);
        return res;
      },
    };
    const llm = base.llm;
    this.llm = {
      get model() {
        return llm.model;
      },
      get usage() {
        return llm.usage;
      },
      async screen(q, c) {
        t.add("claude", "POST /v1/messages", 1);
        return llm.screen(q, c);
      },
      async extract(q, c) {
        t.add("claude", "POST /v1/messages", 1);
        return llm.extract(q, c);
      },
      async cluster(q, c, f) {
        t.add("claude", "POST /v1/messages", 1);
        return llm.cluster(q, c, f);
      },
      async place(q, i) {
        t.add("claude", "POST /v1/messages", 1);
        return llm.place(q, i);
      },
      async profile(c) {
        t.add("claude", "POST /v1/messages", 1);
        return llm.profile(c);
      },
      async compare(m, y, c) {
        t.add("claude", "POST /v1/messages", 1);
        return llm.compare(m, y, c);
      },
      async verify(n, i) {
        t.add("claude", "POST /v1/messages", 1);
        return llm.verify(n, i);
      },
    };
  }

  private step(key: StepKey): TraceStep {
    let s = this.steps.get(key);
    if (!s) {
      s = { key, ms: 0, credits: 0, inputTokens: 0, outputTokens: 0, calls: [] };
      this.steps.set(key, s);
    }
    return s;
  }

  private add(service: TraceCall["service"], endpoint: string, count: number) {
    const s = this.step(this.current);
    const c = s.calls.find((x) => x.endpoint === endpoint);
    if (c) c.count += count;
    else s.calls.push({ service, endpoint, count });
  }

  /** Closes the step in progress (credits and tokens since it began) and opens the next. */
  enter(key: StepKey) {
    this.close();
    this.current = key;
    this.step(key);
  }

  private close() {
    const s = this.step(this.current);
    const credits = this.base.web.credits;
    const u = this.base.llm.usage;
    s.credits += credits - this.snap.credits;
    s.inputTokens += Math.round(u.inputTokens - this.snap.input);
    s.outputTokens += Math.round(u.outputTokens - this.snap.output);
    this.snap = { credits, input: u.inputTokens, output: u.outputTokens };
  }

  result(config: BuildTrace["config"], timings: Record<string, number>): BuildTrace {
    this.close();
    const steps = ORDER.filter((k) => this.steps.has(k)).map((k) => ({ ...this.steps.get(k)!, ms: timings[k] ?? 0 }));
    // Calls are recorded as Claude's; when another provider answered, the endpoint was a different one.
    if (!/^(?:claude[^+]*|fake)$/.test(config.model)) {
      for (const s of steps) s.calls = s.calls.map((c) => (c.service === "claude" ? { ...c, service: "ai", endpoint: "AI model call" } : c));
    }
    return { config, steps, examples: this.examples };
  }
}
