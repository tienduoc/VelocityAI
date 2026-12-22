/**
 * Optional tracing of AI calls with Langfuse (self-hosted or cloud).
 *
 * Off unless LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and LANGFUSE_BASE_URL are
 * all set. When off, every helper here does nothing and no data leaves the app.
 * When on, instrumentation.ts registers an OpenTelemetry tracer that sends the
 * AI SDK's spans (prompt, output, model, token usage) to Langfuse, which works
 * out the cost per call.
 */
import type { TelemetrySettings } from "ai";

type AttributeValue = string | number | boolean;

export function isLangfuseEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(
    env.LANGFUSE_PUBLIC_KEY?.trim() &&
      env.LANGFUSE_SECRET_KEY?.trim() &&
      env.LANGFUSE_BASE_URL?.trim(),
  );
}

/**
 * Value for the AI SDK's `experimental_telemetry` option. `functionId` names
 * the call in Langfuse (for example "prd-generator"). Metadata values that are
 * undefined or null are left out.
 */
export function aiTelemetry(
  functionId: string,
  metadata?: Record<string, AttributeValue | null | undefined>,
): TelemetrySettings {
  if (!isLangfuseEnabled()) return { isEnabled: false };
  const cleaned: Record<string, AttributeValue> = {};
  for (const [key, value] of Object.entries(metadata ?? {})) {
    if (value !== undefined && value !== null) cleaned[key] = value;
  }
  return { isEnabled: true, functionId, metadata: cleaned };
}

type TraceHandle = {
  /** Langfuse trace id, or undefined when tracing is off. */
  traceId: string | undefined;
};

/**
 * Runs `fn` inside one Langfuse trace, so the AI calls it makes are grouped
 * together and can be scored afterwards with `recordScore`. When tracing is
 * off, `fn` runs as is with `traceId` undefined.
 */
export async function withAiTrace<T>(
  name: string,
  fn: (trace: TraceHandle) => Promise<T>,
): Promise<T> {
  if (!isLangfuseEnabled()) return fn({ traceId: undefined });
  const { startActiveObservation } = await import("@langfuse/tracing");
  return startActiveObservation(name, (span) => fn({ traceId: span.traceId }));
}

let scoreClient: import("@langfuse/client").LangfuseClient | undefined;

/**
 * Sends a numeric score for a trace, for example the PRD compliance score of
 * an AI review. Never throws: a failure to reach Langfuse must not break the
 * review it describes.
 */
export async function recordScore(input: {
  traceId: string | undefined;
  name: string;
  value: number;
  comment?: string;
}): Promise<void> {
  if (!input.traceId || !isLangfuseEnabled()) return;
  try {
    if (!scoreClient) {
      const { LangfuseClient } = await import("@langfuse/client");
      scoreClient = new LangfuseClient();
    }
    scoreClient.score.create({
      traceId: input.traceId,
      name: input.name,
      value: input.value,
      comment: input.comment,
      dataType: "NUMERIC",
    });
    await scoreClient.score.flush();
  } catch (error) {
    console.warn("[langfuse] could not send score", error);
  }
}
