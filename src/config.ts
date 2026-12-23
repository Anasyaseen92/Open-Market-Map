import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";

/** The Claude model used when none is named. */
export const DEFAULT_MODEL = "claude-haiku-5-5";
export const VERSION = "0.1.0";

export const ConfigSchema = z.object({
  query: z.string().min(2, "query must be at least 2 characters"),
  /** Maximum number of companies on the map. */
  max: z.number().int().min(5).max(150).default(100),
  /** "auto" lets the LLM propose 5-10 categories; a list fixes them. */
  categories: z.union([z.literal("auto"), z
      .array(z.string().min(1))
      .min(2, 'give at least 2 fixed categories separated by commas (e.g. "Scraping APIs, Browser infrastructure"), or use "auto"')
      .max(12, "give at most 12 fixed categories")]).default("auto"),
  /** Number of discovery search queries (10-20 recommended). */
  queries: z.number().int().min(1).max(20).default(12),
  region: z.string().length(2).toUpperCase().optional(),
  theme: z.enum(["light", "dark"]).default("light"),
  logos: z.boolean().default(false),
  /** Read pricing/about pages found with Olostep Map (one Map call per company). */
  keyPages: z.boolean().default(true),
  outDir: z.string().default("maps"),
  /** Ask this model first. Without it: Gemini, then Groq, then Claude, whichever have a key. */
  model: z.string().optional(),
  /** Use built-in fake Olostep + LLM clients: no keys, no network. */
  fake: z.boolean().default(false),
});

export type Config = z.infer<typeof ConfigSchema>;
export type ConfigInput = z.input<typeof ConfigSchema>;

export const CONFIG_FILE = "open-market-map.config.yaml";

/** Reads open-market-map.config.yaml from cwd (if present). Flags override it. */
export function loadConfig(flags: Partial<ConfigInput>, cwd = process.cwd()): Config {
  let fileConfig: Record<string, unknown> = {};
  const file = path.join(cwd, CONFIG_FILE);
  if (fs.existsSync(file)) {
    const parsed = YAML.parse(fs.readFileSync(file, "utf8"));
    if (parsed && typeof parsed === "object") fileConfig = parsed as Record<string, unknown>;
  }
  const merged = { ...fileConfig, ...stripUndefined(flags) };
  const result = ConfigSchema.safeParse(merged);
  if (!result.success) {
    const msg = result.error.issues.map((i) => `${i.path.join(".") || "config"}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${msg}`);
  }
  return result.data;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/[\s_]+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 60) || "map"
  );
}
