import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

import {
  formatSandboxReport,
  isSandboxEnabled,
  runSandboxCheck,
  sandboxWantsDraft,
  type SandboxResult,
} from "./sandbox";

test("sandbox is off unless SANDBOX_URL and SANDBOX_TOKEN are set", () => {
  assert.equal(isSandboxEnabled({}), false);
  assert.equal(isSandboxEnabled({ SANDBOX_URL: "http://sandbox:8080" }), false);
  assert.equal(isSandboxEnabled({ SANDBOX_URL: "http://sandbox:8080", SANDBOX_TOKEN: " " }), false);
  assert.equal(isSandboxEnabled({ SANDBOX_URL: "http://sandbox:8080", SANDBOX_TOKEN: "t" }), true);
});

test("when off, runSandboxCheck does not call the network", async () => {
  let called = false;
  const result = await runSandboxCheck(
    { tarball: new Uint8Array([1]), files: [] },
    { env: {}, fetchImpl: (async () => ((called = true), new Response("{}"))) as typeof fetch },
  );
  assert.equal(result.ran, false);
  assert.equal(called, false);
});

async function withServer(
  handler: (body: string, auth: string | undefined) => { status: number; body: unknown },
  fn: (url: string) => Promise<void>,
) {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const out = handler(Buffer.concat(chunks).toString("utf8"), req.headers.authorization);
      res.writeHead(out.status, { "content-type": "application/json" });
      res.end(JSON.stringify(out.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.close();
  }
}

test("sends the tarball and files with the token and reads the result", async () => {
  let seen: { tarball: string; files: unknown } | undefined;
  let seenAuth: string | undefined;
  await withServer(
    (body, auth) => {
      seen = JSON.parse(body);
      seenAuth = auth;
      return {
        status: 200,
        body: { status: "failed", exitCode: 1, durationMs: 4200, command: "run-checks.sh", output: "boom" },
      };
    },
    async (url) => {
      const result = await runSandboxCheck(
        { tarball: new Uint8Array([1, 2, 3]), files: [{ path: "a.ts", content: "x" }] },
        { env: { SANDBOX_URL: url, SANDBOX_TOKEN: "secret-token" } },
      );
      assert.deepEqual(result, {
        ran: true,
        status: "failed",
        exitCode: 1,
        durationMs: 4200,
        command: "run-checks.sh",
        output: "boom",
      });
      assert.equal(sandboxWantsDraft(result), true);
    },
  );
  assert.equal(seenAuth, "Bearer secret-token");
  assert.equal(seen?.tarball, Buffer.from([1, 2, 3]).toString("base64"));
  assert.deepEqual(seen?.files, [{ path: "a.ts", content: "x" }]);
});

test("an error from the sandbox becomes a note, not an exception", async () => {
  await withServer(
    () => ({ status: 429, body: { error: "A check is already running" } }),
    async (url) => {
      const result = await runSandboxCheck(
        { tarball: new Uint8Array([1]), files: [] },
        { env: { SANDBOX_URL: url, SANDBOX_TOKEN: "t" } },
      );
      assert.deepEqual(result, { ran: false, error: "Sandbox answered 429: A check is already running" });
      assert.equal(sandboxWantsDraft(result), false);
    },
  );
  const unreachable = await runSandboxCheck(
    { tarball: new Uint8Array([1]), files: [] },
    { env: { SANDBOX_URL: "http://127.0.0.1:1", SANDBOX_TOKEN: "t" } },
  );
  assert.equal(unreachable.ran, false);
  assert.match(!unreachable.ran ? unreachable.error : "", /Could not reach the sandbox/);
});

test("report: passed is one line, failed shows the end of the output", () => {
  const passed: SandboxResult = {
    ran: true,
    status: "passed",
    exitCode: 0,
    durationMs: 12_400,
    command: "run-checks.sh",
    output: "lots of output",
  };
  assert.equal(
    formatSandboxReport(passed),
    "### Sandbox check\n\n✅ Build and tests passed in the sandbox (`run-checks.sh`, 12s).",
  );

  const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n") + "\n```";
  const failed = formatSandboxReport({ ...passed, status: "failed", exitCode: 2, output: lines });
  assert.match(failed, /exit code 2/);
  assert.match(failed, /opened as a draft/);
  assert.ok(failed.includes("line 99"));
  assert.ok(!failed.includes("line 40\n"));
  assert.equal(failed.split("```").length, 3, "output cannot close the code block early");

  assert.match(formatSandboxReport({ ran: false, error: "nope" }), /did not run: nope/);
});
