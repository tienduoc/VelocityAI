"use server";

import { and, db, eq } from "@repo/database";
import { repositories } from "@repo/database/schema";

import { requireAuth } from "@/features/auth/session";

import { buildRepoContext, getRepoContext } from "./repo-context";

type Repo = typeof repositories.$inferSelect;
type AuthorizeResult =
  | { ok: false; error: string }
  | { ok: true; organizationId: string; repo: Repo };

// Resolve the active org and confirm the repo belongs to it. Every repo-context
// action goes through this so one org can't touch another's repo.
async function authorizeRepo(repositoryId: string): Promise<AuthorizeResult> {
  const session = await requireAuth();
  const organizationId = session.session.activeOrganizationId;
  if (!organizationId) {
    return { ok: false, error: "Select an organization first." };
  }

  const [repo] = await db
    .select()
    .from(repositories)
    .where(
      and(eq(repositories.id, repositoryId), eq(repositories.organizationId, organizationId)),
    );
  if (!repo) return { ok: false, error: "Repository not found in this organization." };

  return { ok: true, organizationId, repo };
}

export async function refreshRepoContextAction(repositoryId: string) {
  const auth = await authorizeRepo(repositoryId);
  if (!auth.ok) return { ok: false as const, error: auth.error };

  try {
    const context = await buildRepoContext(repositoryId);
    return {
      ok: true as const,
      fileCount: context.fileCount,
      updatedAt: context.updatedAt.toISOString(),
    };
  } catch (error) {
    return {
      ok: false as const,
      error: error instanceof Error ? error.message : "Failed to index repository.",
    };
  }
}

/**
 * The AI summary of a repo shown on the GitHub repo dashboard — the stored
 * repo_context snapshot (overview, stack, key files) in a display-ready shape.
 */
export async function getRepoAiSummaryAction(repositoryId: string) {
  const auth = await authorizeRepo(repositoryId);
  if (!auth.ok) return null;
  const context = await getRepoContext(repositoryId);
  if (!context) return { indexed: false as const };
  return {
    indexed: true as const,
    overview: context.overview,
    stack: context.stack,
    fileCount: context.fileCount,
    keyFiles: Object.entries(context.summaries)
      .slice(0, 8)
      .map(([path, summary]) => ({ path, summary })),
    updatedAt: context.updatedAt.toISOString(),
  };
}

export async function getRepoContextStatusAction(repositoryId: string) {
  const auth = await authorizeRepo(repositoryId);
  if (!auth.ok) return null;
  const context = await getRepoContext(repositoryId);
  if (!context) return { indexed: false as const };
  return {
    indexed: true as const,
    fileCount: context.fileCount,
    stack: context.stack,
    updatedAt: context.updatedAt.toISOString(),
  };
}
