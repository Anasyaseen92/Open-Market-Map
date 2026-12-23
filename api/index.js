// The app's API on Vercel. vercel.json sends every /api/ request here; the pages are static files in public/.
import path from "node:path";
import { waitUntil } from "@vercel/functions";
import { createHostedHandler } from "../dist/server/hosted.js";
import { providersFromEnv } from "../dist/llm/setup.js";
import { storeFromEnv } from "../dist/server/store.js";

const count = (name, fallback) => {
  const n = Number(process.env[name]);
  return process.env[name] && Number.isInteger(n) && n >= 0 ? n : fallback;
};

// Gemini, Groq, then Claude: any one of their keys is enough.
const ai = providersFromEnv();

export default createHostedHandler({
  store: storeFromEnv(),
  examplesDir: path.join(process.cwd(), "site", "examples"),
  fake: process.env.OMM_FAKE === "1",
  keys: !!process.env.OLOSTEP_API_KEY && ai.length > 0,
  ai,
  runsPerVisitor: count("FREE_RUNS_PER_VISITOR", 3),
  runsPerDay: count("FREE_RUNS_PER_DAY", 10),
  maxCompanies: Math.min(60, Math.max(5, count("FREE_RUN_MAX_COMPANIES", 25))),
  secret: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "",
  waitUntil,
});
