import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import { BackendError, LlmClient, type Answer, type Backend } from "./client.js";
import type { Prompt } from "./prompts.js";

export class ClaudeBackend implements Backend {
  readonly name = "Claude";
  private client: Anthropic;

  constructor(public readonly model: string) {
    // Resolves ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile.
    // The SDK default waits up to 10 minutes per call; a stuck call should fail fast and retry instead.
    this.client = new Anthropic({ timeout: 90_000, maxRetries: 2 });
  }

  async ask<S extends z.ZodTypeAny>(schema: S, prompt: Prompt, maxTokens: number): Promise<Answer<z.infer<S>>> {
    let response;
    try {
      response = await this.client.messages.parse({
        model: this.model,
        max_tokens: maxTokens,
        system: prompt.system,
        messages: [{ role: "user", content: prompt.user }],
        output_config: { format: zodOutputFormat(schema) },
      });
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError) {
        throw new BackendError("Claude authentication failed: run `ant auth login` or set ANTHROPIC_API_KEY (or use --fake).", "run");
      }
      if (err instanceof Anthropic.NotFoundError) {
        throw new BackendError(`Claude model "${this.model}" was not found; pass a valid --model.`, "run");
      }
      if (err instanceof Anthropic.PermissionDeniedError || (err instanceof Anthropic.APIError && /credit balance/i.test(err.message))) {
        throw new BackendError(err.message, "run");
      }
      throw err;
    }
    if (response.stop_reason === "refusal") {
      throw new Error(`Claude declined the request (${response.stop_details?.category ?? "no category"}).`);
    }
    if (response.stop_reason === "max_tokens") {
      throw new Error("Claude's answer was cut off at max_tokens; try fewer companies per run.");
    }
    if (!response.parsed_output) throw new Error("Claude returned output that did not match the schema.");
    return { value: response.parsed_output as z.infer<S>, inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens };
  }
}

/** Claude on its own, without other providers to fall back on. */
export class ClaudeProvider extends LlmClient {
  constructor(model: string) {
    super([new ClaudeBackend(model)]);
  }
}
