// Pure helpers for semantic code search: split a source file into overlapping
// line windows that are small enough to embed, and render search hits for a
// prompt. No I/O, so the rules are unit-testable in isolation.

export type CodeChunk = {
  /** 1-based, inclusive. */
  startLine: number;
  /** 1-based, inclusive. */
  endLine: number;
  content: string;
};

export type ChunkOptions = {
  /** Lines per chunk. */
  maxLines?: number;
  /** Lines shared by two neighbouring chunks, so a function cut in two is still found. */
  overlapLines?: number;
  /** Characters per chunk; very long lines (minified code) are cut at this size. */
  maxChars?: number;
};

const DEFAULTS = { maxLines: 60, overlapLines: 10, maxChars: 3000 };

/** Splits a file into overlapping windows of lines. Blank-only windows are dropped. */
export function chunkFile(content: string, options: ChunkOptions = {}): CodeChunk[] {
  const maxLines = Math.max(1, options.maxLines ?? DEFAULTS.maxLines);
  const overlap = Math.min(Math.max(0, options.overlapLines ?? DEFAULTS.overlapLines), maxLines - 1);
  const maxChars = Math.max(1, options.maxChars ?? DEFAULTS.maxChars);

  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();

  const chunks: CodeChunk[] = [];
  const step = maxLines - overlap;
  for (let start = 0; start < lines.length; start += step) {
    const end = Math.min(start + maxLines, lines.length);
    const text = lines.slice(start, end).join("\n");
    if (text.trim()) {
      chunks.push({ startLine: start + 1, endLine: end, content: text.slice(0, maxChars) });
    }
    if (end === lines.length) break;
  }
  return chunks;
}

/** Text that is embedded for a chunk: the path helps the model place the code. */
export function chunkEmbeddingText(path: string, chunk: CodeChunk): string {
  return `File: ${path} (lines ${chunk.startLine}-${chunk.endLine})\n${chunk.content}`;
}

export type CodeSearchHit = {
  path: string;
  startLine: number;
  endLine: number;
  content: string;
  /** Cosine similarity, 1 = identical direction. */
  score: number;
};

/** Renders search hits as a prompt block, keeping the total under `maxChars`. */
export function formatCodeHitsForPrompt(hits: CodeSearchHit[], maxChars = 12_000): string {
  const parts: string[] = [];
  let used = 0;
  for (const hit of hits) {
    const block = `### ${hit.path} (lines ${hit.startLine}-${hit.endLine})\n\`\`\`\n${hit.content}\n\`\`\``;
    if (used + block.length > maxChars) break;
    parts.push(block);
    used += block.length;
  }
  return parts.join("\n\n");
}
