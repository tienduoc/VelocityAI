"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { GitBranch, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";

import { useActiveProject } from "~/components/shipflow/project-context";
import { trpc } from "~/trpc/client";

import {
  getRepoContextStatusAction,
  refreshRepoContextAction,
} from "~/features/repo-context/actions";

type ContextStatus =
  | { indexed: true; fileCount: number; stack: string; updatedAt: string }
  | { indexed: false }
  | null;

function NoRepoConnected() {
  return (
    <div className="flex flex-col items-center gap-4 rounded-xl border border-border bg-background/50 p-8 text-center">
      <div className="grid size-12 place-items-center rounded-full border border-amber-400/30 bg-amber-400/10">
        <GitBranch className="size-5 text-amber-500 dark:text-amber-400" />
      </div>
      <div className="space-y-1.5">
        <p className="text-sm font-semibold text-foreground">Connect a GitHub repository</p>
        <p className="mx-auto max-w-sm text-xs leading-relaxed text-muted-foreground">
          Drafting a change needs a connected repo so the assistant can index your codebase for
          context and open a draft PR against it. No repositories are connected to this project
          yet.
        </p>
      </div>
      <a
        href="/github"
        className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-95"
      >
        <GitBranch className="size-4" />
        Connect GitHub
      </a>
    </div>
  );
}

function RepoIndexStatusBar({
  status,
  indexing,
  onIndexRepo,
}: Readonly<{
  status: ContextStatus;
  indexing: boolean;
  onIndexRepo: () => void;
}>) {
  const indexed = status?.indexed === true;

  function renderIndexStatus() {
    if (status === null) {
      return "Checking index…";
    }
    if (status.indexed) {
      return (
        <>
          Indexed · <span className="text-foreground">{status.fileCount} files</span> · {status.stack}
        </>
      );
    }
    return "Not indexed yet — build context first.";
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border border-border bg-background/50 px-2.5 py-1.5">
      <p className="text-[11px] text-muted-foreground">{renderIndexStatus()}</p>
      <button
        type="button"
        onClick={onIndexRepo}
        disabled={indexing}
        className="inline-flex items-center gap-1.5 border border-border px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
      >
        {indexing ? <Loader2 className="size-3 animate-spin" /> : <RefreshCw className="size-3" />}
        {indexed ? "Re-index" : "Index repo"}
      </button>
    </div>
  );
}

export function AssistantPanel({
  onGeneratingChange,
}: Readonly<{
  onGeneratingChange?: (generating: boolean) => void;
}>) {
  const { activeProjectId, ready, isLoading } = useActiveProject();

  const { data: repos = [] } = trpc.github.repositories.useQuery(
    { projectId: activeProjectId ?? undefined },
    { enabled: ready && !isLoading },
  );
  const { data: features = [] } = trpc.feature.list.useQuery(
    { projectId: activeProjectId ?? undefined },
    { enabled: ready && !isLoading },
  );

  const [repoId, setRepoId] = useState<string>("");
  const [featureId, setFeatureId] = useState<string>("");
  const [prompt, setPrompt] = useState("");
  const [status, setStatus] = useState<ContextStatus>(null);

  const [indexing, startIndexing] = useTransition();

  // Surface the indexing state up to the launcher's animated face.
  useEffect(() => {
    onGeneratingChange?.(indexing);
  }, [indexing, onGeneratingChange]);

  useEffect(() => {
    if (!repoId && repos.length > 0) setRepoId(repos[0]!.id);
  }, [repos, repoId]);

  useEffect(() => {
    if (!repoId) return;
    setStatus(null);
    void getRepoContextStatusAction(repoId)
      .then(setStatus)
      .catch(() => {});
  }, [repoId]);

  function indexRepo() {
    if (!repoId) return;
    startIndexing(async () => {
      const result = await refreshRepoContextAction(repoId);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Indexed ${result.fileCount} files.`);
      setStatus(await getRepoContextStatusAction(repoId));
    });
  }

  // Code generation lives in the coding agent (/agent). This panel hands the
  // request over with the repo and feature preselected.
  const agentParams = new URLSearchParams();
  if (prompt.trim()) agentParams.set("prompt", prompt.trim());
  if (repoId) agentParams.set("repo", repoId);
  if (featureId) agentParams.set("feature", featureId);
  const agentHref = `/agent?${agentParams.toString()}`;

  const indexed = status?.indexed === true;

  if (repos.length === 0) {
    return <NoRepoConnected />;
  }

  return (
    <div className="space-y-3">
      {/* Repo + feature */}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Repository
          </span>
          <select
            value={repoId}
            onChange={(e) => setRepoId(e.target.value)}
            className="w-full border border-border bg-background px-2.5 py-1.5 text-xs text-foreground focus:border-foreground/30 focus:outline-none"
          >
            {repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.fullName}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            Feature / PRD (optional)
          </span>
          <select
            value={featureId}
            onChange={(e) => setFeatureId(e.target.value)}
            className="w-full border border-border bg-background px-2.5 py-1.5 text-xs text-foreground focus:border-foreground/30 focus:outline-none"
          >
            <option value="">None — freeform</option>
            {features.map((f) => (
              <option key={f.id} value={f.id}>
                {f.title}
              </option>
            ))}
          </select>
        </label>
      </div>

      <RepoIndexStatusBar
        status={status}
        indexing={indexing}
        onIndexRepo={indexRepo}
      />

      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        rows={3}
        placeholder="e.g. Add a rate-limit guard to the PRD generation endpoint (5/min per org)."
        className="w-full resize-y border border-border bg-background px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-foreground/30 focus:outline-none"
      />

      <div className="flex items-center justify-between gap-2">
        {!indexed && status !== null ? (
          <p className="text-[11px] text-amber-500 dark:text-amber-400">
            Index the repo so the agent has codebase context.
          </p>
        ) : (
          <span />
        )}
        <Link
          href={agentHref}
          className="inline-flex items-center gap-2 bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-95"
        >
          <Sparkles className="size-3.5" />
          Open in Agent
        </Link>
      </div>
    </div>
  );
}
