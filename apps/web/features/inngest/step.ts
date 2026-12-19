import type { GetStepTools } from "inngest";

import { inngest } from "./client";

/** The `step` tools Inngest passes to a function handler. */
export type Step = GetStepTools<typeof inngest>;

/**
 * A stand-in for Inngest's `step` used when a job runs inline (Inngest not
 * reachable). Each step just runs once, in order, with no retry or memoization.
 * Results go through a JSON round-trip so the job sees the same shapes it
 * would under Inngest (e.g. Dates become strings).
 */
export const inlineStep = {
  run: async (_id: string, fn: () => unknown) => {
    const value = await fn();
    return value === undefined ? undefined : (JSON.parse(JSON.stringify(value)) as unknown);
  },
} as unknown as Step;
