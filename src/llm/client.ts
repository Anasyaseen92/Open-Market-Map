/**
 * The AI calls the pipeline makes, sent to the first provider that answers.
 * Providers are tried in the order given. One that fails is skipped (for a while, or for the rest of the run)
 * and the next one gets the same request, so a run only stops when none of them can answer.
 */
import type { z } from "zod";
import { clusterPrompt, comparePrompt, extractPrompt, placePrompt, profilePrompt, screenPrompt, verifyPrompt, type Prompt } from "./prompts.js";
import {
  ClusterSchema,
  CompareSchema,
  ExtractBatchSchema,
  PlaceSchema,
  ProfileSchema,
  ScreenSchema,
  VerifySchema,
  type ClusterInput,
  type ClusterResult,
  type CompanyPages,
  type CompareResult,
  type Extracted,
  type LlmProvider,
  type PlaceInput,
  type PlaceResult,
  type Profile,
  type ScreenInput,
  type VerifyResult,
} from "./provider.js";

export interface Answer<T> {
  value: T;
  inputTokens: number;
  outputTokens: number;
}

/** One AI service that answers a prompt with JSON matching a schema. */
export interface Backend {
  /** Shown to people, e.g. "Gemini". */
  readonly name: string;
  readonly model: string;
  ask<S extends z.ZodTypeAny>(schema: S, prompt: Prompt, maxTokens: number): Promise<Answer<z.infer<S>>>;
}

/** Why a provider could not answer, and how long to leave it alone. */
export class BackendError extends Error {
  constructor(
    message: string,
    /** "run": it will not work again in this run (bad key, no credit). Otherwise ms until it may work again. */
    public readonly rest: "run" | number = 0,
  ) {
    super(message);
  }
}

/** Every provider is out for the rest of the run, so there is no point in going on. */
export class NoModelError extends Error {}

/** A busy provider is waited for only when no other can answer, and never longer than this per call. */
const MAX_WAIT_MS = 75_000;

export class LlmClient implements LlmProvider {
  usage = { inputTokens: 0, outputTokens: 0, calls: 0 };
  private off = new Set<Backend>();
  private restUntil = new Map<Backend, number>();
  private answered = new Set<Backend>();
  private warned = new Set<string>();

  constructor(
    private readonly backends: Backend[],
    private readonly warn: (message: string) => void = (m) => console.warn(m),
  ) {
    if (!backends.length) throw new Error("No AI provider is set up.");
  }

  /** The models that answered so far, or the one that is asked first. */
  get model(): string {
    const used = this.backends.filter((b) => this.answered.has(b));
    return (used.length ? used : this.backends.slice(0, 1)).map((b) => b.model).join(" + ");
  }

  private async ask<S extends z.ZodTypeAny>(schema: S, prompt: Prompt, maxTokens = 16000): Promise<z.infer<S>> {
    const giveUpAt = Date.now() + MAX_WAIT_MS;
    const errors = new Map<Backend, string>();
    for (;;) {
      for (const b of this.backends) {
        if (this.off.has(b) || (this.restUntil.get(b) ?? 0) > Date.now()) continue;
        try {
          const a = await b.ask(schema, prompt, maxTokens);
          this.answered.add(b);
          this.usage.calls++;
          this.usage.inputTokens += a.inputTokens;
          this.usage.outputTokens += a.outputTokens;
          this.restUntil.delete(b);
          return a.value;
        } catch (err) {
          errors.set(b, (err as Error).message);
          const rest = err instanceof BackendError ? err.rest : 0;
          if (rest === "run") this.off.add(b);
          else if (rest > 0) this.restUntil.set(b, Date.now() + rest);
          else this.restUntil.delete(b);
          this.report(b, (err as Error).message);
        }
      }
      const why = this.backends.map((b) => (this.off.has(b) || errors.has(b) ? `${b.name}: ${errors.get(b) ?? "not available"}` : "")).filter(Boolean).join(" | ");
      const usable = this.backends.filter((b) => !this.off.has(b));
      if (!usable.length) throw new NoModelError(this.backends.length === 1 ? why.slice(this.backends[0].name.length + 2) : `No AI model could answer. ${why}`);
      const now = Date.now();
      const next = Math.min(...usable.flatMap((b) => this.restUntil.get(b) ?? []));
      // Infinity: nobody is just busy, so waiting would not help.
      if (Math.max(now, next) > giveUpAt) throw new Error(this.backends.length === 1 && why ? why.slice(this.backends[0].name.length + 2) : `No AI model could answer. ${why || "All are busy."}`);
      await new Promise((r) => setTimeout(r, Math.max(0, next - now) + 50));
    }
  }

  /** Once per provider and reason: a run makes many calls, and they tend to fail alike. */
  private report(b: Backend, message: string) {
    if (this.backends.length === 1) return;
    const next = this.backends.slice(this.backends.indexOf(b) + 1).find((x) => !this.off.has(x));
    const key = `${b.name}|${message.replace(/[\d.]+/g, "#")}`;
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.warn(`${b.name} could not answer (${message})${next ? `; trying ${next.name}` : ""}`);
  }

  async screen(query: string, candidates: ScreenInput[]): Promise<string[]> {
    return (await this.ask(ScreenSchema, screenPrompt(query, candidates), 8000)).keep;
  }

  async extract(query: string, companies: CompanyPages[]): Promise<Extracted[]> {
    return (await this.ask(ExtractBatchSchema, extractPrompt(query, companies))).companies;
  }

  async cluster(query: string, companies: ClusterInput[], fixed?: { name: string; description: string }[]): Promise<ClusterResult> {
    return this.ask(ClusterSchema, clusterPrompt(query, companies, fixed));
  }

  async place(query: string, input: PlaceInput): Promise<PlaceResult> {
    return this.ask(PlaceSchema, placePrompt(query, input), 2000);
  }

  async profile(company: CompanyPages): Promise<Profile> {
    return this.ask(ProfileSchema, profilePrompt(company), 1000);
  }

  async compare(market: string, you: CompanyPages, competitors: CompanyPages[]): Promise<CompareResult> {
    return this.ask(CompareSchema, comparePrompt(market, you, competitors), 12000);
  }

  async verify(company: string, items: { capability: string; url: string; markdown: string }[]): Promise<VerifyResult> {
    return this.ask(VerifySchema, verifyPrompt(company, items), 2000);
  }
}
