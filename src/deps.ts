import type { Config } from "./config.js";
import { FakeWebClient } from "./fake/web.js";
import { ClaudeProvider } from "./llm/claude.js";
import { FakeLlmProvider } from "./llm/fake.js";
import { OlostepClient } from "./olostep/client.js";
import type { Deps } from "./pipeline/generate.js";

export function makeDeps(cfg: Pick<Config, "fake" | "model">, opts: { inventSites?: boolean } = {}): Deps {
  if (cfg.fake) return { web: new FakeWebClient({ delayMs: 150, unreadable: [], invent: opts.inventSites }), llm: new FakeLlmProvider() };
  return { web: new OlostepClient(), llm: new ClaudeProvider(cfg.model) };
}
