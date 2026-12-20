import "server-only";

import { Redis as UpstashRedis } from "@upstash/redis";
import IORedis from "ioredis";

/**
 * Redis-backed store for resumable agent runs.
 *
 * On the Vercel Hobby plan every serverless invocation is killed at 300s, so a
 * long generation can't live in a single request. This store lets a run survive
 * across invocations: each producer streams for a bounded budget, persists the
 * JSON text it produced, and marks the run `paused`; the client then resumes it
 * from a fresh invocation (see /api/agent/stream/continue). Only run status and
 * the generated JSON text live here — never API keys or repo context, which are
 * rebuilt server-side on every invocation.
 *
 * On any host (Render or your own server) it also lets a page reload mid-run
 * reconnect: the client disconnect marks the run `paused`, and the reloaded
 * page resumes it via /api/agent/stream/status and /continue.
 *
 * Backends: a self-hosted Redis via REDIS_URL (preferred), or Upstash via
 * UPSTASH_REDIS_REST_URL / _TOKEN. With neither, runs are not resumable.
 */

export type RunStatus = "running" | "paused" | "done" | "error";

export type RunState = {
  status: RunStatus;
  /** The accumulated JSON text produced so far, oldest-first. */
  text: string;
  /** Present only when status === "error". */
  error?: string;
  /** How many producer invocations have contributed — a runaway guard. */
  segments: number;
};

// Runs are short-lived working state; an hour is plenty and keeps Redis tidy
// even if a client vanishes mid-run.
const TTL_SECONDS = 60 * 60;

// Cap continuations so a stuck/looping model can't burn the user's BYOK quota
// forever. ~7 segments × ~270s ≈ 30 min of wall-clock generation.
export const MAX_SEGMENTS = 7;

/**
 * The few Redis commands the run store needs, so it works with either a
 * self-hosted Redis (REDIS_URL, over TCP) or Upstash's REST API.
 * Values are plain strings; the store does its own JSON encoding.
 */
type KV = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  append(key: string, value: string): Promise<void>;
  expire(key: string, ttlSeconds: number): Promise<void>;
};

function isSet(value: string | undefined): value is string {
  return Boolean(value && value !== "replace-me");
}

/** Which backend is configured. A self-hosted REDIS_URL wins over Upstash. */
export function runStoreBackend(): "redis" | "upstash" | null {
  if (isSet(process.env.REDIS_URL)) return "redis";
  if (isSet(process.env.UPSTASH_REDIS_REST_URL) && isSet(process.env.UPSTASH_REDIS_REST_TOKEN)) {
    return "upstash";
  }
  return null;
}

function tcpRedis(url: string): KV {
  const r = new IORedis(url, {
    // Fail a command fast instead of queueing it for minutes if Redis is down,
    // so an Agent run errors out cleanly rather than hanging.
    maxRetriesPerRequest: 2,
    connectTimeout: 5_000,
  });
  r.on("error", (error) => {
    console.error("[agent] redis connection error:", error.message);
  });
  return {
    get: (key) => r.get(key),
    set: async (key, value, ttl) => {
      await r.set(key, value, "EX", ttl);
    },
    append: async (key, value) => {
      await r.append(key, value);
    },
    expire: async (key, ttl) => {
      await r.expire(key, ttl);
    },
  };
}

function upstashRedis(url: string, token: string): KV {
  // automaticDeserialization off: the run text is JSON produced by the model,
  // and must come back as the exact string that was stored.
  const r = new UpstashRedis({ url, token, automaticDeserialization: false });
  return {
    get: (key) => r.get<string>(key),
    set: async (key, value, ttl) => {
      await r.set(key, value, { ex: ttl });
    },
    append: async (key, value) => {
      await r.append(key, value);
    },
    expire: async (key, ttl) => {
      await r.expire(key, ttl);
    },
  };
}

let client: KV | null = null;

function redis(): KV {
  if (client) return client;
  const backend = runStoreBackend();
  if (backend === "redis") {
    client = tcpRedis(process.env.REDIS_URL as string);
  } else if (backend === "upstash") {
    client = upstashRedis(
      process.env.UPSTASH_REDIS_REST_URL as string,
      process.env.UPSTASH_REDIS_REST_TOKEN as string,
    );
  } else {
    throw new Error(
      "Redis is not configured (set REDIS_URL, or UPSTASH_REDIS_REST_URL / _TOKEN).",
    );
  }
  return client;
}

/** True when a Redis backend is configured — lets callers degrade gracefully if not. */
export function runStoreAvailable(): boolean {
  return runStoreBackend() !== null;
}

async function getMeta(r: KV, id: string): Promise<Meta | null> {
  const raw = await r.get(metaKey(id));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Meta;
  } catch {
    return null;
  }
}

function setMeta(r: KV, id: string, meta: Meta): Promise<void> {
  return r.set(metaKey(id), JSON.stringify(meta), TTL_SECONDS);
}

const metaKey = (id: string) => `agent:run:${id}:meta`;
const textKey = (id: string) => `agent:run:${id}:text`;

type Meta = { status: RunStatus; error?: string; segments: number };

/** Create (or reset) a run as `running` with empty text. */
export async function createRun(id: string): Promise<void> {
  const r = redis();
  const meta: Meta = { status: "running", segments: 0 };
  await Promise.all([setMeta(r, id, meta), r.set(textKey(id), "", TTL_SECONDS)]);
}

/** Append newly produced JSON text and keep the run alive. */
export async function appendText(id: string, delta: string): Promise<void> {
  if (!delta) return;
  const r = redis();
  await r.append(textKey(id), delta);
  await r.expire(textKey(id), TTL_SECONDS);
}

/** Mark a run's terminal (or paused) state. Increments the segment counter. */
export async function finalizeSegment(
  id: string,
  status: RunStatus,
  error?: string,
): Promise<void> {
  const r = redis();
  const prev = (await getMeta(r, id)) ?? { status: "running", segments: 0 };
  const meta: Meta = {
    status,
    segments: prev.segments + 1,
    ...(error ? { error } : {}),
  };
  await setMeta(r, id, meta);
}

/** Flip a paused/errored run back to `running` for a continuation invocation. */
export async function markRunning(id: string): Promise<void> {
  const r = redis();
  const prev = await getMeta(r, id);
  if (!prev) throw new Error("Run not found or expired.");
  await setMeta(r, id, { status: "running", segments: prev.segments });
}

/** Read the full run state, or null if it never existed / expired. */
export async function getRun(id: string): Promise<RunState | null> {
  const r = redis();
  const [meta, text] = await Promise.all([getMeta(r, id), r.get(textKey(id))]);
  if (!meta) return null;
  return {
    status: meta.status,
    text: text ?? "",
    error: meta.error,
    segments: meta.segments,
  };
}

/** Best-effort read of the segment count without the (larger) text payload. */
export async function getSegments(id: string): Promise<number> {
  const r = redis();
  const meta = await getMeta(r, id);
  return meta?.segments ?? 0;
}
