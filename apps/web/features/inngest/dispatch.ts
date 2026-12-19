import "server-only";

import { after } from "next/server";

import { inngest } from "./client";
import { markPrdGenerationFailed, runGeneratePrd, type GeneratePrdData } from "./functions/generate-prd";
import {
  markTaskGenerationFailed,
  runGenerateTasks,
  type GenerateTasksData,
} from "./functions/generate-tasks";
import { inlineStep } from "./step";

export type AppEvent = { name: string; data: Record<string, unknown> };

/**
 * The inline version of each background job, used when Inngest can't be
 * reached. On failure the feature goes back to its previous status, the same
 * as the Inngest failure handlers do, so it never stays stuck.
 */
function inlineJob(event: AppEvent): (() => Promise<void>) | null {
  switch (event.name) {
    case "feature/clarification-complete": {
      const data = event.data as GeneratePrdData;
      return async () => {
        try {
          await runGeneratePrd(data, inlineStep);
        } catch (error) {
          console.error(`[jobs] inline PRD generation failed for ${data.featureId}:`, error);
          await markPrdGenerationFailed(data.featureId);
        }
      };
    }
    case "prd/approved": {
      const data = event.data as GenerateTasksData;
      return async () => {
        try {
          await runGenerateTasks(data, inlineStep);
        } catch (error) {
          console.error(`[jobs] inline task generation failed for ${data.featureId}:`, error);
          await markTaskGenerationFailed(data.featureId);
        }
      };
    }
    default:
      return null;
  }
}

/**
 * Send an event to Inngest. If Inngest isn't reachable (e.g. the dev server or
 * Inngest Cloud isn't set up), run the matching job inline after the response
 * is sent, so PRD and task generation still finish instead of leaving the
 * feature stuck in `prd_generating` / `in_progress`.
 */
export async function dispatchEvent(event: AppEvent): Promise<{ via: "inngest" | "inline" }> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await inngest.send(event as any);
    return { via: "inngest" };
  } catch (error) {
    const job = inlineJob(event);
    if (!job) throw error;
    console.error(`[jobs] inngest send failed for "${event.name}", running inline:`, error);
    after(job);
    return { via: "inline" };
  }
}
