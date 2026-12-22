import "server-only";

import { embed, embedMany, type EmbeddingModel } from "ai";

import { and, cosineDistance, db, eq, inArray, sql } from "@repo/database";
import { codeChunks } from "@repo/database/schema";
import {
  chunkEmbeddingText,
  chunkFile,
  type CodeChunk,
  type CodeSearchHit,
} from "@repo/services/shipflow/code-chunks";
import { filePriority } from "@repo/services/shipflow/repo-index";

import { openai } from "@/lib/ai";
import { aiTelemetry } from "@/lib/telemetry";

/**
 * Semantic code search over connected repositories, stored in Postgres with
 * pgvector (table code_chunk). Off unless CODE_SEARCH_ENABLED=true, because it
 * needs the pgvector extension and calls an embedding model for every file.
 */
export function isCodeSearchEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.CODE_SEARCH_ENABLED?.trim().toLowerCase() === "true";
}

function numberEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function defaultEmbeddingModel(): EmbeddingModel {
  return openai.embedding(process.env.EMBEDDING_MODEL?.trim() || "text-embedding-3-small");
}

export type IndexableBlob = { path: string; sha: string; size?: number };

/** Reads a file's text by its git blob sha; null for binary or unreadable files. */
export type ReadBlob = (blob: IndexableBlob) => Promise<string | null>;

export type IndexResult = {
  /** Files whose chunks were (re)built. */
  indexedFiles: number;
  /** Files skipped because their blob was already indexed. */
  unchangedFiles: number;
  /** Files dropped from the index because they left the repo (or the limit). */
  removedFiles: number;
  chunks: number;
};

const EMBED_BATCH = 96;

/**
 * Brings the code_chunk rows of one repository in line with its current tree:
 * removes files that are gone, skips files whose blob sha is unchanged, and
 * re-chunks and re-embeds the rest. The most useful files come first (same
 * ranking as the repo summary), up to CODE_SEARCH_MAX_FILES (default 500) and
 * CODE_SEARCH_MAX_CHUNKS (default 4000) per run.
 */
export async function indexRepositoryCode(input: {
  repositoryId: string;
  organizationId: string;
  blobs: IndexableBlob[];
  readBlob: ReadBlob;
  model?: EmbeddingModel;
}): Promise<IndexResult> {
  const model = input.model ?? defaultEmbeddingModel();
  const maxFiles = numberEnv("CODE_SEARCH_MAX_FILES", 500);
  const maxChunks = numberEnv("CODE_SEARCH_MAX_CHUNKS", 4000);

  const wanted = [...input.blobs]
    .sort((a, b) => filePriority(b.path) - filePriority(a.path))
    .slice(0, maxFiles);
  const wantedByPath = new Map(wanted.map((b) => [b.path, b]));

  const existing = await db
    .selectDistinct({ path: codeChunks.path, blobSha: codeChunks.blobSha })
    .from(codeChunks)
    .where(eq(codeChunks.repositoryId, input.repositoryId));
  const indexedSha = new Map(existing.map((row) => [row.path, row.blobSha]));

  const removed = [...indexedSha.keys()].filter((path) => !wantedByPath.has(path));
  for (let i = 0; i < removed.length; i += 200) {
    await db
      .delete(codeChunks)
      .where(
        and(eq(codeChunks.repositoryId, input.repositoryId), inArray(codeChunks.path, removed.slice(i, i + 200))),
      );
  }

  const changed = wanted.filter((blob) => indexedSha.get(blob.path) !== blob.sha);
  let chunkBudget = maxChunks;
  let indexedFiles = 0;
  let totalChunks = 0;

  for (const blob of changed) {
    if (chunkBudget <= 0) break;
    const text = await input.readBlob(blob).catch(() => null);
    const chunks: CodeChunk[] = text && !text.includes("\u0000") ? chunkFile(text).slice(0, chunkBudget) : [];

    const embeddings: number[][] = [];
    for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
      const batch = chunks.slice(i, i + EMBED_BATCH);
      const result = await embedMany({
        model,
        values: batch.map((c) => chunkEmbeddingText(blob.path, c)),
        maxParallelCalls: 2,
        experimental_telemetry: aiTelemetry("code-index", { path: blob.path }),
      });
      embeddings.push(...result.embeddings);
    }

    await db.transaction(async (tx) => {
      await tx
        .delete(codeChunks)
        .where(and(eq(codeChunks.repositoryId, input.repositoryId), eq(codeChunks.path, blob.path)));
      if (chunks.length) {
        await tx.insert(codeChunks).values(
          chunks.map((chunk, i) => ({
            repositoryId: input.repositoryId,
            organizationId: input.organizationId,
            path: blob.path,
            blobSha: blob.sha,
            startLine: chunk.startLine,
            endLine: chunk.endLine,
            content: chunk.content,
            embedding: embeddings[i]!,
          })),
        );
      }
    });

    chunkBudget -= chunks.length;
    totalChunks += chunks.length;
    indexedFiles += 1;
  }

  return {
    indexedFiles,
    unchangedFiles: wanted.length - changed.length,
    removedFiles: removed.length,
    chunks: totalChunks,
  };
}

/** True when the repository has at least one indexed chunk. */
export async function hasCodeIndex(repositoryId: string): Promise<boolean> {
  const rows = await db
    .select({ id: codeChunks.id })
    .from(codeChunks)
    .where(eq(codeChunks.repositoryId, repositoryId))
    .limit(1);
  return rows.length > 0;
}

/** The `limit` chunks of a repository whose meaning is closest to `query`. */
export async function searchCode(input: {
  repositoryId: string;
  query: string;
  limit?: number;
  model?: EmbeddingModel;
}): Promise<CodeSearchHit[]> {
  const query = input.query.trim();
  if (!query) return [];
  const { embedding } = await embed({
    model: input.model ?? defaultEmbeddingModel(),
    value: query,
    experimental_telemetry: aiTelemetry("code-search"),
  });
  const distance = cosineDistance(codeChunks.embedding, embedding);
  const rows = await db
    .select({
      path: codeChunks.path,
      startLine: codeChunks.startLine,
      endLine: codeChunks.endLine,
      content: codeChunks.content,
      score: sql<number>`1 - (${distance})`,
    })
    .from(codeChunks)
    .where(eq(codeChunks.repositoryId, input.repositoryId))
    .orderBy(distance)
    .limit(input.limit ?? 8);
  return rows.map((row) => ({ ...row, score: Number(row.score) }));
}
