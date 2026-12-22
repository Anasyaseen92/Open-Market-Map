/** The few Redis commands the hosted version needs, so tests can run on memory alone. */
export interface Store {
  /** False when nothing outlives this process: then no paid run may start, because it could not be counted. */
  readonly durable: boolean;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttl: number): Promise<void>;
  /** Sets the key only if it is free. */
  claim(key: string, value: string, ttl: number): Promise<boolean>;
  del(key: string): Promise<void>;
  /** Adds to a counter that expires after ttl seconds, and returns the new value. */
  add(key: string, by: number, ttl: number): Promise<number>;
  push(key: string, value: string, ttl: number): Promise<void>;
  /** List items from start to the end; a negative start counts from the end. */
  range(key: string, start: number): Promise<string[]>;
  fields(key: string): Promise<string[]>;
  read(key: string, fields: string[]): Promise<(string | null)[]>;
  /** Writes and removes hash fields together. */
  write(key: string, set: Record<string, string>, remove: string[], ttl: number): Promise<void>;
}

export class MemoryStore implements Store {
  private values = new Map<string, string>();
  private lists = new Map<string, string[]>();
  private hashes = new Map<string, Map<string, string>>();
  constructor(readonly durable = false) {}
  async get(key: string) {
    return this.values.get(key) ?? null;
  }
  async set(key: string, value: string) {
    this.values.set(key, value);
  }
  async claim(key: string, value: string) {
    if (this.values.has(key)) return false;
    this.values.set(key, value);
    return true;
  }
  async del(key: string) {
    this.values.delete(key);
  }
  async add(key: string, by: number) {
    const n = Number(this.values.get(key) ?? 0) + by;
    this.values.set(key, String(n));
    return n;
  }
  async push(key: string, value: string) {
    this.lists.set(key, [...(this.lists.get(key) ?? []), value]);
  }
  async range(key: string, start: number) {
    return (this.lists.get(key) ?? []).slice(start);
  }
  async fields(key: string) {
    return [...(this.hashes.get(key)?.keys() ?? [])];
  }
  async read(key: string, fields: string[]) {
    return fields.map((f) => this.hashes.get(key)?.get(f) ?? null);
  }
  async write(key: string, set: Record<string, string>, remove: string[]) {
    const h = this.hashes.get(key) ?? new Map<string, string>();
    for (const [f, v] of Object.entries(set)) h.set(f, v);
    for (const f of remove) h.delete(f);
    this.hashes.set(key, h);
  }
}

type Command = (string | number)[];

/** Redis over HTTPS (Upstash REST API), which suits functions that start and stop. */
export class RedisStore implements Store {
  readonly durable = true;
  constructor(
    private url: string,
    private token: string,
  ) {}

  private async run(commands: Command[]): Promise<unknown[]> {
    const res = await fetch(`${this.url.replace(/\/+$/, "")}/multi-exec`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => null)) as { result?: unknown; error?: string }[] | { error?: string } | null;
    if (!res.ok || !Array.isArray(body)) throw new Error(`Storage error (${res.status})`);
    const bad = body.find((r) => r.error);
    if (bad) throw new Error(`Storage error: ${bad.error}`);
    return body.map((r) => r.result);
  }

  async get(key: string) {
    return (await this.run([["GET", key]]))[0] as string | null;
  }
  async set(key: string, value: string, ttl: number) {
    await this.run([["SET", key, value, "EX", ttl]]);
  }
  async claim(key: string, value: string, ttl: number) {
    return (await this.run([["SET", key, value, "NX", "EX", ttl]]))[0] === "OK";
  }
  async del(key: string) {
    await this.run([["DEL", key]]);
  }
  async add(key: string, by: number, ttl: number) {
    return Number((await this.run([["INCRBY", key, by], ["EXPIRE", key, ttl]]))[0]);
  }
  async push(key: string, value: string, ttl: number) {
    await this.run([["RPUSH", key, value], ["EXPIRE", key, ttl]]);
  }
  async range(key: string, start: number) {
    return (await this.run([["LRANGE", key, start, -1]]))[0] as string[];
  }
  async fields(key: string) {
    return (await this.run([["HKEYS", key]]))[0] as string[];
  }
  async read(key: string, fields: string[]) {
    if (!fields.length) return [];
    return (await this.run([["HMGET", key, ...fields]]))[0] as (string | null)[];
  }
  async write(key: string, set: Record<string, string>, remove: string[], ttl: number) {
    const cmds: Command[] = [];
    if (Object.keys(set).length) cmds.push(["HSET", key, ...Object.entries(set).flat()]);
    if (remove.length) cmds.push(["HDEL", key, ...remove]);
    if (cmds.length) await this.run([...cmds, ["EXPIRE", key, ttl]]);
  }
}

/** Vercel's Redis integrations name the variables either way. */
export function storeFromEnv(env: NodeJS.ProcessEnv = process.env): Store {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? new RedisStore(url, token) : new MemoryStore();
}
