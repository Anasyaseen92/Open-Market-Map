import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import {
  ClusterSchema,
  ExtractBatchSchema,
  PlaceSchema,
  ProfileSchema,
  CompareSchema,
  VerifySchema,
  type VerifyResult,
  type CompareResult,
  type Profile,
  ScreenSchema,
  type ClusterInput,
  type ClusterResult,
  type CompanyPages,
  type Extracted,
  type LlmProvider,
  type PlaceInput,
  type PlaceResult,
  type ScreenInput,
} from "./provider.js";

import { clusterPrompt, comparePrompt, extractPrompt, placePrompt, profilePrompt, screenPrompt, verifyPrompt } from "./prompts.js";

export class ClaudeProvider implements LlmProvider {
  usage = { inputTokens: 0, outputTokens: 0, calls: 0 };
  private client: Anthropic;

  constructor(public readonly model: string) {
    // Resolves ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile.
    // The SDK default waits up to 10 minutes per call; a stuck call should fail fast and retry instead.
    this.client = new Anthropic({ timeout: 90_000, maxRetries: 2 });
  }

  private async parse<S extends z.ZodTypeAny>(schema: S, system: string, user: string, maxTokens = 16000): Promise<z.infer<S>> {
    let response;
    try {
      response = await this.client.messages.parse({
        model: this.model,
        max_tokens: maxTokens,
        system,
        messages: [{ role: "user", content: user }],
        output_config: { format: zodOutputFormat(schema) },
      });
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError) {
        throw new Error("Claude authentication failed: run `ant auth login` or set ANTHROPIC_API_KEY (or use --fake).");
      }
      if (err instanceof Anthropic.NotFoundError) {
        throw new Error(`Claude model "${this.model}" was not found; pass a valid --model.`);
      }
      throw err;
    }
    this.usage.calls++;
    this.usage.inputTokens += response.usage.input_tokens;
    this.usage.outputTokens += response.usage.output_tokens;
    if (response.stop_reason === "refusal") {
      throw new Error(`Claude declined the request (${response.stop_details?.category ?? "no category"}).`);
    }
    if (response.stop_reason === "max_tokens") {
      throw new Error("Claude's answer was cut off at max_tokens; try fewer companies per run.");
    }
    if (!response.parsed_output) throw new Error("Claude returned output that did not match the schema.");
    return response.parsed_output as z.infer<S>;
  }

  async screen(query: string, candidates: ScreenInput[]): Promise<string[]> {
    const p = screenPrompt(query, candidates);
    return (await this.parse(ScreenSchema, p.system, p.user, 8000)).keep;
  }

  async extract(query: string, companies: CompanyPages[]): Promise<Extracted[]> {
    const p = extractPrompt(query, companies);
    return (await this.parse(ExtractBatchSchema, p.system, p.user)).companies;
  }

  async cluster(query: string, companies: ClusterInput[], fixed?: { name: string; description: string }[]): Promise<ClusterResult> {
    const p = clusterPrompt(query, companies, fixed);
    return this.parse(ClusterSchema, p.system, p.user);
  }

  async place(query: string, input: PlaceInput): Promise<PlaceResult> {
    const p = placePrompt(query, input);
    return this.parse(PlaceSchema, p.system, p.user, 2000);
  }

  async profile(company: CompanyPages): Promise<Profile> {
    const p = profilePrompt(company);
    return this.parse(ProfileSchema, p.system, p.user, 1000);
  }

  async compare(market: string, you: CompanyPages, competitors: CompanyPages[]): Promise<CompareResult> {
    const p = comparePrompt(market, you, competitors);
    return this.parse(CompareSchema, p.system, p.user, 12000);
  }

  async verify(company: string, items: { capability: string; url: string; markdown: string }[]): Promise<VerifyResult> {
    const p = verifyPrompt(company, items);
    return this.parse(VerifySchema, p.system, p.user, 2000);
  }
}
