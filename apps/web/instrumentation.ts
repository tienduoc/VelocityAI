/**
 * Next.js calls register() once when the server starts. It turns on Langfuse
 * tracing of AI calls when LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and
 * LANGFUSE_BASE_URL are set (see lib/telemetry.ts). Otherwise it does nothing.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { isLangfuseEnabled } = await import("./lib/telemetry");
  if (!isLangfuseEnabled()) return;

  const [{ NodeTracerProvider }, { LangfuseSpanProcessor }] = await Promise.all([
    import("@opentelemetry/sdk-trace-node"),
    import("@langfuse/otel"),
  ]);

  const provider = new NodeTracerProvider({
    spanProcessors: [
      new LangfuseSpanProcessor({
        environment: process.env.LANGFUSE_TRACING_ENVIRONMENT ?? process.env.NODE_ENV,
      }),
    ],
  });
  provider.register();
  console.log(`[langfuse] tracing AI calls to ${process.env.LANGFUSE_BASE_URL}`);
}
