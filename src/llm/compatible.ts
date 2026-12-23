import { z } from "zod";
import { BackendError, type Answer, type Backend } from "./client.js";
import type { Prompt } from "./prompts.js";

/** Gemini and Groq both accept OpenAI-style chat requests, so one client serves the two. */
export interface CompatibleOptions {
  name: string;
  model: string;
  apiKey: string;
  baseUrl: string;
  /** Extra request fields for this service. */
  body?: (maxTokens: number) => Record<string, unknown>;
  timeoutMs?: number;
}

const BUSY_MS = 30_000;

export class CompatibleBackend implements Backend {
  readonly name: string;
  readonly model: string;

  constructor(private readonly o: CompatibleOptions) {
    this.name = o.name;
    this.model = o.model;
  }

  async ask<S extends z.ZodTypeAny>(schema: S, prompt: Prompt, maxTokens: number): Promise<Answer<z.infer<S>>> {
    const { $schema: _, ...jsonSchema } = z.toJSONSchema(schema);
    let res: Response;
    let text: string;
    try {
      res = await fetch(`${this.o.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.o.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: "system", content: prompt.system },
            { role: "user", content: prompt.user },
          ],
          response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: jsonSchema } },
          ...this.o.body?.(maxTokens),
        }),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 60_000),
      });
      text = await res.text();
    } catch (err) {
      throw new BackendError((err as Error).name === "TimeoutError" ? "no answer in time" : "could not be reached", BUSY_MS);
    }
    if (!res.ok) throw this.failure(res, text);

    let reply: { choices?: { finish_reason?: string; message?: { content?: string | null } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } };
    let answer: unknown;
    try {
      reply = JSON.parse(text);
      const choice = reply.choices?.[0];
      if (choice?.finish_reason === "length") throw new BackendError("the answer was cut off");
      answer = JSON.parse(choice?.message?.content ?? "");
    } catch (err) {
      throw err instanceof BackendError ? err : new BackendError("the answer was not valid JSON");
    }
    const parsed = schema.safeParse(answer);
    if (!parsed.success) throw new BackendError("the answer did not match the expected format");
    const input = reply.usage?.prompt_tokens ?? 0;
    // Gemini counts thinking only in the total.
    const output = Math.max(reply.usage?.completion_tokens ?? 0, (reply.usage?.total_tokens ?? 0) - input);
    return { value: parsed.data as z.infer<S>, inputTokens: input, outputTokens: output };
  }

  private failure(res: Response, text: string): BackendError {
    const status = res.status;
    let detail = "";
    try {
      const body = JSON.parse(text);
      detail = String((Array.isArray(body) ? body[0] : body)?.error?.message ?? "");
    } catch {
      /* not JSON: the status says enough */
    }
    const message = `${status} ${detail.replaceAll(this.o.apiKey, "***").replace(/\s+/g, " ").trim().slice(0, 200)}`.trim();
    if ([401, 402, 403, 404].includes(status) || (status === 400 && /api.?key/i.test(detail))) return new BackendError(message, "run");
    if (status === 429) {
      // A daily limit does not come back within a run.
      if (/per.?day|\b[RT]PD\b/i.test(text)) return new BackendError(message, "run");
      return new BackendError(message, retryAfter(res, text) ?? BUSY_MS);
    }
    return new BackendError(message, status >= 500 ? BUSY_MS : 0);
  }
}

/** Groq sends a header; Gemini puts the delay in the body. */
function retryAfter(res: Response, text: string): number | undefined {
  const header = Number(res.headers.get("retry-after") || NaN);
  if (Number.isFinite(header)) return Math.max(1, header) * 1000;
  const m = /(?:retryDelay"\s*:\s*"|(?:re)?try (?:again )?in )(?:(\d+)m)?([\d.]+)s/i.exec(text);
  return m ? Math.max(1, Number(m[1] ?? 0) * 60 + Number(m[2])) * 1000 : undefined;
}
