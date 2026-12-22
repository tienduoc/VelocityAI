/**
 * Optional sandbox check for the coding agent: before a PR is opened, the
 * repository at the PR's base plus the agent's files is built and tested in
 * the separate sandbox service (deploy/sandbox). The repo's code never runs in
 * the app itself.
 *
 * Off unless SANDBOX_URL and SANDBOX_TOKEN are set. The check never blocks a
 * PR: a failing check opens the PR as a draft, and a sandbox that can't be
 * reached only adds a note to the PR description.
 */

export type SandboxStatus = "passed" | "failed" | "timed_out" | "skipped";

export type SandboxResult =
  | {
      ran: true;
      status: SandboxStatus;
      exitCode: number;
      durationMs: number;
      command: string;
      output: string;
    }
  | { ran: false; error: string };

type Env = Record<string, string | undefined>;

export function isSandboxEnabled(env: Env = process.env): boolean {
  return Boolean(env.SANDBOX_URL?.trim() && env.SANDBOX_TOKEN?.trim());
}

/** How long the app waits for the sandbox (SANDBOX_CLIENT_TIMEOUT_SECONDS, default 15 min). */
function clientTimeoutMs(env: Env): number {
  const seconds = Number(env.SANDBOX_CLIENT_TIMEOUT_SECONDS ?? 900);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 900_000;
}

export async function runSandboxCheck(
  input: { tarball: ArrayBuffer | Uint8Array; files: Array<{ path: string; content: string }> },
  options: { env?: Env; fetchImpl?: typeof fetch } = {},
): Promise<SandboxResult> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  if (!isSandboxEnabled(env)) return { ran: false, error: "Sandbox is not configured." };

  const url = new URL("/run", env.SANDBOX_URL!.trim()).toString();
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.SANDBOX_TOKEN!.trim()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        tarball: Buffer.from(input.tarball as ArrayBuffer).toString("base64"),
        files: input.files,
      }),
      signal: AbortSignal.timeout(clientTimeoutMs(env)),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return { ran: false, error: `Sandbox answered ${res.status}: ${String(data.error ?? "no details")}` };
    }
    const status = data.status;
    if (status !== "passed" && status !== "failed" && status !== "timed_out" && status !== "skipped") {
      return { ran: false, error: "Sandbox sent an unexpected answer." };
    }
    return {
      ran: true,
      status,
      exitCode: Number(data.exitCode ?? 0),
      durationMs: Number(data.durationMs ?? 0),
      command: String(data.command ?? ""),
      output: String(data.output ?? ""),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ran: false, error: `Could not reach the sandbox: ${message}` };
  }
}

/** True when the PR should open as a draft because the check did not pass. */
export function sandboxWantsDraft(result: SandboxResult | null): boolean {
  return !!result && result.ran && (result.status === "failed" || result.status === "timed_out");
}

const OUTPUT_LINES = 60;

/** Markdown appended to the PR description. */
export function formatSandboxReport(result: SandboxResult): string {
  if (!result.ran) {
    return `### Sandbox check\n\n⚠️ The build and tests did not run: ${result.error}`;
  }
  const seconds = Math.round(result.durationMs / 1000);
  const head = {
    passed: `✅ Build and tests passed in the sandbox (\`${result.command}\`, ${seconds}s).`,
    failed: `❌ Build or tests failed in the sandbox (\`${result.command}\`, exit code ${result.exitCode}, ${seconds}s). This PR was opened as a draft.`,
    timed_out: `⏱️ Build and tests did not finish in time in the sandbox (\`${result.command}\`, ${seconds}s). This PR was opened as a draft.`,
    skipped: `ℹ️ The sandbox found nothing to build or test (\`${result.command}\`).`,
  }[result.status];
  if (result.status === "passed") return `### Sandbox check\n\n${head}`;
  const tail = result.output.trimEnd().split("\n").slice(-OUTPUT_LINES).join("\n").replaceAll("```", "``\u200b`");
  return `### Sandbox check\n\n${head}\n\n<details><summary>Last ${OUTPUT_LINES} lines of output</summary>\n\n\`\`\`\n${tail}\n\`\`\`\n\n</details>`;
}
