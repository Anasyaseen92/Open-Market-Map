/** A fact taken from a company's website, with the page it came from. */
export interface Fact<T = string> {
  value: T;
  source: string;
}

export type PricingModel =
  | "free"
  | "freemium"
  | "paid"
  | "usage-based"
  | "contact-sales"
  | "open-source"
  | "unknown";

export type OpenSource = "yes" | "partial" | "no" | "unknown";

export interface Company {
  name: string;
  domain: string;
  url: string;
  description: Fact;
  productType: Fact;
  pricing: Fact<PricingModel>;
  audience: Fact;
  openSource: Fact<OpenSource>;
  /** 0..1, how sure the clustering step is about the category. */
  confidence: number;
  /** Every page read for this company. */
  sources: string[];
  /** Set when the site could not be read (blocked, JS-only, down). */
  unreadable?: boolean;
  /** Set by `refresh` when the company was found again / not found. */
  status?: "new" | "missing";
}

export interface Category {
  name: string;
  description: string;
  companies: Company[];
}

export interface MarketMap {
  title: string;
  query: string;
  generatedAt: string;
  refreshedAt?: string;
  theme: Theme;
  categories: Category[];
}

export type Theme = "light" | "dark";

import type { BuildTrace } from "./pipeline/trace.js";

export interface RunInfo {
  query: string;
  startedAt: string;
  finishedAt?: string;
  timingsMs: Record<string, number>;
  olostep: {
    credits: number;
    searches: string[];
    batches: string[];
    maps: number;
  };
  llm: {
    model: string;
    inputTokens: number;
    outputTokens: number;
    calls: number;
  };
  counts: Record<string, number>;
  fake?: boolean;
  /** Per-step API calls, for the "How it was built" guide. */
  trace?: BuildTrace;
}

export interface ProgressEvent {
  step: "discover" | "filter" | "read" | "extract" | "cluster" | "render" | "site" | "competitors" | "compare" | "done" | "error" | "info";
  message: string;
  /** 0..1 overall progress, when known. */
  progress?: number;
}

export type ProgressFn = (e: ProgressEvent) => void;
