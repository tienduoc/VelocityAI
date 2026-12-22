// Velocity sandbox: runs a repository's build and tests on a change set from
// the coding agent, before the agent opens a pull request.
//
// POST /run  (Authorization: Bearer $SANDBOX_TOKEN)
//   body: { "tarball": "<base64 .tar.gz of the repo>", "files": [{ "path", "content" }] }
//   reply: { status: "passed" | "failed" | "timed_out" | "skipped", exitCode,
//            durationMs, command, output }
// GET /health
//
// It runs one check at a time, as an unprivileged user, in a scratch folder
// that is deleted afterwards. The repository's code runs here, so this
// container must not share a network with the database (see
// deploy/docker-compose.yml). No dependencies beyond Node itself.
import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

const TOKEN = process.env.SANDBOX_TOKEN ?? "";
const PORT = Number(process.env.PORT ?? 8080);
const TIMEOUT_MS = Number(process.env.SANDBOX_TIMEOUT_SECONDS ?? 600) * 1000;
const MAX_BODY_BYTES = Number(process.env.SANDBOX_MAX_BODY_MB ?? 80) * 1024 * 1024;
const MAX_OUTPUT_BYTES = 64 * 1024;
const COMMAND = process.env.SANDBOX_COMMAND?.trim() || "";
const DEFAULT_SCRIPT = "/usr/local/bin/run-checks.sh";
const WORK_ROOT = process.env.SANDBOX_WORK_DIR ?? tmpdir();
// run-checks.sh exits with this code when the repo has nothing it knows how to run.
const NOTHING_TO_RUN = 99;

let busy = false;

function send(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function authorized(req) {
  const header = req.headers.authorization ?? "";
  const given = Buffer.from(header.startsWith("Bearer ") ? header.slice(7) : "");
  const expected = Buffer.from(TOKEN);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error("Request body too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** Repo-relative path that stays inside the checkout, or null. */
export function safeRelativePath(p) {
  if (typeof p !== "string" || p.length === 0 || p.includes("\0")) return null;
  if (path.posix.isAbsolute(p) || /^[a-zA-Z]:/.test(p)) return null;
  const normalized = path.posix.normalize(p.replaceAll("\\", "/"));
  const parts = normalized.split("/");
  if (parts.some((part) => part === ".." || part === "")) return null;
  if (parts[0] === ".git") return null;
  return normalized;
}

function run(command, args, options) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(command, args, { ...options, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = Buffer.alloc(0);
    const append = (chunk) => {
      output = Buffer.concat([output, chunk]);
      if (output.length > MAX_OUTPUT_BYTES * 2) output = output.subarray(output.length - MAX_OUTPUT_BYTES);
    };
    child.stdout.on("data", append);
    child.stderr.on("data", append);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
    }, options.timeoutMs);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      // Stop anything the check left running in the background.
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
      const tail = output.subarray(Math.max(0, output.length - MAX_OUTPUT_BYTES)).toString("utf8");
      resolve({ code: code ?? (signal ? 128 : 1), timedOut, durationMs: Date.now() - started, output: tail });
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: 127, timedOut: false, durationMs: Date.now() - started, output: String(error) });
    });
  });
}

async function runCheck(payload) {
  if (typeof payload?.tarball !== "string" || !Array.isArray(payload.files)) {
    throw Object.assign(new Error("Expected { tarball, files }"), { status: 400 });
  }
  const files = payload.files.map((f) => {
    const rel = safeRelativePath(f?.path);
    if (!rel || typeof f.content !== "string") {
      throw Object.assign(new Error(`Invalid file path: ${String(f?.path)}`), { status: 400 });
    }
    return { rel, content: f.content };
  });

  const job = await mkdtemp(path.join(WORK_ROOT, "velocity-check-"));
  const repo = path.join(job, "repo");
  const home = path.join(job, "home");
  try {
    await mkdir(repo);
    await mkdir(home);
    const archive = path.join(job, "repo.tar.gz");
    await writeFile(archive, Buffer.from(payload.tarball, "base64"));
    const untar = await run("tar", ["-xzf", archive, "--strip-components=1", "--no-same-owner", "-C", repo], {
      cwd: job,
      env: { PATH: process.env.PATH },
      timeoutMs: 120_000,
    });
    if (untar.code !== 0) {
      throw Object.assign(new Error(`Could not unpack the repository: ${untar.output.slice(-500)}`), {
        status: 400,
      });
    }
    await rm(archive, { force: true });
    for (const file of files) {
      const target = path.join(repo, file.rel);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.content);
    }

    const [cmd, args, label] = COMMAND ? ["sh", ["-c", COMMAND], COMMAND] : [DEFAULT_SCRIPT, [], "run-checks.sh"];
    const result = await run(cmd, args, {
      cwd: repo,
      // Only what a build needs: none of this service's own variables (the token).
      env: { PATH: process.env.PATH, HOME: home, CI: "true", COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" },
      timeoutMs: TIMEOUT_MS,
    });
    const status = result.timedOut
      ? "timed_out"
      : result.code === 0
        ? "passed"
        : !COMMAND && result.code === NOTHING_TO_RUN
          ? "skipped"
          : "failed";
    return { status, exitCode: result.code, durationMs: result.durationMs, command: label, output: result.output };
  } finally {
    await rm(job, { recursive: true, force: true });
  }
}

const server = createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/health") return send(res, 200, { ok: true, busy });
  if (req.method !== "POST" || req.url !== "/run") return send(res, 404, { error: "Not found" });
  if (!authorized(req)) return send(res, 401, { error: "Unauthorized" });
  if (busy) return send(res, 429, { error: "A check is already running" });
  busy = true;
  try {
    const body = await readBody(req);
    const result = await runCheck(JSON.parse(body.toString("utf8")));
    send(res, 200, result);
  } catch (error) {
    send(res, error.status ?? 500, { error: error.message ?? String(error) });
  } finally {
    busy = false;
  }
});

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  if (TOKEN.length < 16) {
    console.error("SANDBOX_TOKEN must be set to a random string of at least 16 characters.");
    process.exit(1);
  }
  server.requestTimeout = TIMEOUT_MS + 180_000;
  server.listen(PORT, () => console.log(`[sandbox] listening on :${PORT}`));
}
