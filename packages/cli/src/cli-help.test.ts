import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// Runs the real entry point through tsx, so the test needs no build and
// catches anything the commander version breaks at startup.
const cliDir = join(import.meta.dirname, "..");

function runCli(...args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", ...args], {
    cwd: cliDir,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
  });
}

test("velocityai --help exits 0", () => {
  const result = runCli("--help");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Usage:/);
});

test("velocityai --version prints the package version", () => {
  const { version } = JSON.parse(readFileSync(join(cliDir, "package.json"), "utf8")) as {
    version: string;
  };
  const result = runCli("--version");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), version);
});

test("every top-level command prints its help", () => {
  const help = runCli("--help").stdout;
  const commandsSection = help.split(/^Commands:$/m)[1] ?? "";
  // A command line starts with exactly two spaces; wrapped description lines
  // start with more. "task|tasks" lists an alias after the name.
  const names = [...commandsSection.matchAll(/^ {2}(\S+)/gm)]
    .map((match) => match[1]!.split("|")[0]!)
    .filter((name) => name !== "help");
  assert.ok(names.length > 0, `no commands found in --help output:\n${help}`);

  for (const name of names) {
    const result = runCli(name, "--help");
    assert.equal(result.status, 0, `${name} --help exited ${result.status}:\n${result.stderr}`);
  }
});
