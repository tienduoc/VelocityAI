// Pusher used to push live updates when a background job finished. Without it,
// list pages poll every few seconds while a job is running and refetch when the
// tab regains focus.

/** Feature statuses that mean a background job (PRD, tasks, review) is running. */
const BACKGROUND_FEATURE_STATUSES = new Set(["prd_generating", "in_progress", "in_review"]);

export const BACKGROUND_REFETCH_MS = 10_000;

export function hasBackgroundFeatureWork(features: ReadonlyArray<{ status: string }> | undefined) {
  return Boolean(features?.some((f) => BACKGROUND_FEATURE_STATUSES.has(f.status)));
}

export function hasRunningReview(cycles: ReadonlyArray<{ status: string }> | undefined) {
  return Boolean(cycles?.some((c) => c.status === "running"));
}
