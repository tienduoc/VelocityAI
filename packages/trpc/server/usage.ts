import { aiUsageEvents } from "@repo/database/schema";

import type { ContextValue } from "./context";

const PROMPT_KIND = "prompt_generation";

// Records one implementation-prompt generation in ai_usage_event so AI cost can
// still be tracked after plan quotas were removed. Purely informational.
export async function logPromptGeneration(
  ctx: ContextValue,
  orgId: string,
  userId: string,
  featureId: string,
): Promise<void> {
  await ctx.db.insert(aiUsageEvents).values({
    organizationId: orgId,
    userId,
    kind: PROMPT_KIND,
    featureId,
  });
}
