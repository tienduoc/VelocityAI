import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { gunzipSync } from "node:zlib";

import { generateText } from "ai";
import { MockLanguageModelV3 } from "ai/test";

import { aiTelemetry, isLangfuseEnabled, recordScore, withAiTrace } from "./telemetry";

const LANGFUSE_VARS = ["LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY", "LANGFUSE_BASE_URL"] as const;

function withEnv(values: Partial<Record<(typeof LANGFUSE_VARS)[number], string>>) {
  const saved = Object.fromEntries(LANGFUSE_VARS.map((k) => [k, process.env[k]]));
  for (const key of LANGFUSE_VARS) {
    if (values[key] === undefined) delete process.env[key];
    else process.env[key] = values[key];
  }
  return () => {
    for (const key of LANGFUSE_VARS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  };
}

test("tracing is off unless all three Langfuse variables are set", () => {
  assert.equal(isLangfuseEnabled({}), false);
  assert.equal(isLangfuseEnabled({ LANGFUSE_PUBLIC_KEY: "pk", LANGFUSE_SECRET_KEY: "sk" }), false);
  assert.equal(
    isLangfuseEnabled({ LANGFUSE_PUBLIC_KEY: "pk", LANGFUSE_SECRET_KEY: " ", LANGFUSE_BASE_URL: "http://x" }),
    false,
  );
  assert.equal(
    isLangfuseEnabled({ LANGFUSE_PUBLIC_KEY: "pk", LANGFUSE_SECRET_KEY: "sk", LANGFUSE_BASE_URL: "http://x" }),
    true,
  );
});

test("when off, helpers are no-ops", async () => {
  const restore = withEnv({});
  try {
    assert.deepEqual(aiTelemetry("prd-generator", { a: 1 }), { isEnabled: false });
    const result = await withAiTrace("x", async ({ traceId }) => {
      assert.equal(traceId, undefined);
      return 42;
    });
    assert.equal(result, 42);
    await recordScore({ traceId: undefined, name: "s", value: 1 });
  } finally {
    restore();
  }
});

test("when on, aiTelemetry names the call and drops empty metadata", () => {
  const restore = withEnv({
    LANGFUSE_PUBLIC_KEY: "pk",
    LANGFUSE_SECRET_KEY: "sk",
    LANGFUSE_BASE_URL: "http://localhost:1",
  });
  try {
    assert.deepEqual(aiTelemetry("qa-review", { repo: "o/r", hasPrd: true, none: undefined, nil: null }), {
      isEnabled: true,
      functionId: "qa-review",
      metadata: { repo: "o/r", hasPrd: true },
    });
  } finally {
    restore();
  }
});

test("when on, AI calls and scores reach the Langfuse server", async () => {
  const requests: Array<{ url: string; auth: string | undefined; body: string }> = [];
  const server = createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      requests.push({
        url: req.url ?? "",
        auth: req.headers.authorization,
        body: (req.headers["content-encoding"] === "gzip"
          ? gunzipSync(Buffer.concat(chunks))
          : Buffer.concat(chunks)
        ).toString("utf8"),
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end("{}");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const restore = withEnv({
    LANGFUSE_PUBLIC_KEY: "pk-test",
    LANGFUSE_SECRET_KEY: "sk-test",
    LANGFUSE_BASE_URL: `http://127.0.0.1:${port}`,
  });
  const savedRuntime = process.env.NEXT_RUNTIME;
  process.env.NEXT_RUNTIME = "nodejs";
  try {
    const { register } = await import("../instrumentation");
    await register();

    const model = new MockLanguageModelV3({
      doGenerate: async () => ({
        content: [{ type: "text", text: "ok" }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 7, noCache: 7, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      }),
    });

    let seenTraceId: string | undefined;
    await withAiTrace("qa-review", async ({ traceId }) => {
      seenTraceId = traceId;
      await generateText({
        model,
        prompt: "hello",
        experimental_telemetry: aiTelemetry("qa-review", { repo: "o/r" }),
      });
      await recordScore({ traceId, name: "pr-compliance", value: 80 });
    });
    assert.match(seenTraceId ?? "", /^[0-9a-f]{32}$/);

    const { trace } = await import("@opentelemetry/api");
    const provider = trace.getTracerProvider() as unknown as {
      getDelegate?: () => { forceFlush?: () => Promise<void> };
      forceFlush?: () => Promise<void>;
    };
    await (provider.getDelegate?.() ?? provider).forceFlush?.();

    const basic = `Basic ${Buffer.from("pk-test:sk-test").toString("base64")}`;
    const traces = requests.filter((r) => r.url.includes("/otel/v1/traces"));
    assert.ok(traces.length > 0, `no spans sent; got ${requests.map((r) => r.url).join(", ")}`);
    assert.ok(traces.every((r) => r.auth === basic));
    assert.ok(traces.some((r) => r.body.includes("ai.generateText")), "AI SDK span missing");

    const scores = requests.filter((r) => !r.url.includes("/otel/"));
    assert.ok(
      scores.some((r) => r.body.includes("pr-compliance") && r.body.includes(seenTraceId!)),
      `score not sent; got ${requests.map((r) => r.url).join(", ")}`,
    );
  } finally {
    restore();
    if (savedRuntime === undefined) delete process.env.NEXT_RUNTIME;
    else process.env.NEXT_RUNTIME = savedRuntime;
    server.close();
  }
});
