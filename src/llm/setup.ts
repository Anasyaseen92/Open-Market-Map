/** Which AI providers to use, from the keys in the environment: Gemini first, then Groq, then Claude. */
import { DEFAULT_MODEL } from "../config.js";
import { ClaudeBackend } from "./claude.js";
import { LlmClient, type Backend } from "./client.js";
import { CompatibleBackend } from "./compatible.js";

export type ProviderId = "gemini" | "groq" | "anthropic";
type Env = Record<string, string | undefined>;

export const DEFAULT_GEMINI_MODEL = "gemini-helium";
export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b";

const read = (env: Env, name: string) => env[name]?.trim() || undefined;

/** Providers with a key, in the order they are tried. */
export function providersFromEnv(env: Env = process.env): ProviderId[] {
  const found: ProviderId[] = [];
  if (read(env, "GEMINI_API_KEY")) found.push("gemini");
  if (read(env, "GROQ_API_KEY")) found.push("groq");
  if (read(env, "ANTHROPIC_API_KEY") || read(env, "ANTHROPIC_AUTH_TOKEN")) found.push("anthropic");
  return found;
}

const ownerOf = (model: string): ProviderId => (/^claude/i.test(model) ? "anthropic" : /^gemini/i.test(model) ? "gemini" : "groq");

function backend(id: ProviderId, env: Env, chosen?: string): Backend {
  if (id === "anthropic") return new ClaudeBackend(chosen ?? read(env, "ANTHROPIC_MODEL") ?? DEFAULT_MODEL);
  if (id === "gemini") {
    return new CompatibleBackend({
      name: "Gemini",
      model: chosen ?? read(env, "GEMINI_MODEL") ?? DEFAULT_GEMINI_MODEL,
      apiKey: read(env, "GEMINI_API_KEY")!,
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      // Thinking counts towards the limit, so it gets room of its own.
      body: (maxTokens) => ({ reasoning_effort: "low", max_tokens: maxTokens + 8000 }),
    });
  }
  const model = chosen ?? read(env, "GROQ_MODEL") ?? DEFAULT_GROQ_MODEL;
  return new CompatibleBackend({
    name: "Groq",
    model,
    apiKey: read(env, "GROQ_API_KEY")!,
    baseUrl: "https://api.groq.com/openai/v1",
    body: () => (model.startsWith("openai/gpt-oss") ? { reasoning_effort: "low" } : {}),
  });
}

/** A model asked for by name (--model) goes first; the other providers stay as backups. */
export function llmFromEnv(model?: string, env: Env = process.env): LlmClient {
  const ids = providersFromEnv(env);
  const owner = model ? ownerOf(model) : undefined;
  if (owner && owner !== "anthropic" && !ids.includes(owner)) {
    throw new Error(`Model "${model}" needs ${owner === "gemini" ? "GEMINI_API_KEY" : "GROQ_API_KEY"} to be set.`);
  }
  // Claude can also be signed in with `ant auth login`, which leaves no key to find here.
  const order = [...new Set<ProviderId>([...(owner ? [owner] : []), ...(ids.length ? ids : (["anthropic"] as const))])];
  return new LlmClient(order.map((id) => backend(id, env, id === owner ? model : undefined)));
}
