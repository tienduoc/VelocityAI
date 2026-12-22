import assert from "node:assert/strict";
import test from "node:test";

import { chunkEmbeddingText, chunkFile, formatCodeHitsForPrompt } from "./code-chunks";

const numbered = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");

test("a short file is one chunk with 1-based line numbers", () => {
  assert.deepEqual(chunkFile("a\nb\nc\n"), [{ startLine: 1, endLine: 3, content: "a\nb\nc" }]);
});

test("long files are split into overlapping windows that cover every line", () => {
  const chunks = chunkFile(numbered(130), { maxLines: 60, overlapLines: 10 });
  assert.deepEqual(
    chunks.map((c) => [c.startLine, c.endLine]),
    [
      [1, 60],
      [51, 110],
      [101, 130],
    ],
  );
  assert.ok(chunks[1]!.content.startsWith("line 51\n"));
  assert.ok(chunks[2]!.content.endsWith("line 130"));
});

test("an exact multiple of the window does not add an empty tail", () => {
  const chunks = chunkFile(numbered(60), { maxLines: 60, overlapLines: 10 });
  assert.equal(chunks.length, 1);
});

test("blank windows are dropped, CRLF is normalised and huge lines are cut", () => {
  assert.deepEqual(chunkFile("\n\n\n"), []);
  assert.equal(chunkFile("a\r\nb")[0]!.content, "a\nb");
  assert.equal(chunkFile("x".repeat(10_000), { maxChars: 100 })[0]!.content.length, 100);
});

test("overlap larger than the window is clamped", () => {
  const chunks = chunkFile(numbered(5), { maxLines: 2, overlapLines: 5 });
  assert.deepEqual(
    chunks.map((c) => [c.startLine, c.endLine]),
    [
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
    ],
  );
});

test("embedding text names the file and lines", () => {
  assert.equal(
    chunkEmbeddingText("src/a.ts", { startLine: 3, endLine: 4, content: "x" }),
    "File: src/a.ts (lines 3-4)\nx",
  );
});

test("prompt block stops before going over the size limit", () => {
  const hit = { path: "a.ts", startLine: 1, endLine: 2, content: "x".repeat(50), score: 0.9 };
  const one = formatCodeHitsForPrompt([hit]);
  assert.ok(one.startsWith("### a.ts (lines 1-2)"));
  assert.equal(formatCodeHitsForPrompt([hit, hit, hit], one.length * 2 + 2).split("### ").length - 1, 2);
  assert.equal(formatCodeHitsForPrompt([]), "");
});
