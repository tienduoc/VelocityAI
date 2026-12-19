import { streamAgentPlan } from "@/features/agent/server/engine";
import {
  prepareAgentRun,
  rememberModel,
  type AgentRunRequest,
} from "@/features/agent/server/run";
import { ERROR_SENTINEL } from "@/features/agent/stream-protocol";

/**
 * Starts an agent run and streams the plan JSON as raw text — a flat HTTP
 * stream, deliberately NOT an RSC streamable value (those chain every update
 * and blow the call stack on long runs). The client accumulates the text and
 * re-parses it as partial JSON. A trailing ERROR_SENTINEL carries a failure
 * message; see stream-protocol.ts.
 *
 * One request streams the whole run. This assumes a long-lived Node server
 * (Render or a local machine); serverless hosts with short time limits (e.g.
 * Vercel Hobby, 300s) would cut long generations off.
 */
export async function POST(req: Request) {
  let input: AgentRunRequest;
  try {
    input = (await req.json()) as AgentRunRequest;
  } catch {
    return Response.json({ error: "Invalid request." }, { status: 400 });
  }

  const prep = await prepareAgentRun(input);
  if (!prep.ok) return Response.json({ error: prep.error }, { status: 400 });
  const { deps } = prep;

  const clientSignal = req.signal;
  const result = streamAgentPlan(deps.engineInput, clientSignal);
  const encoder = new TextEncoder();

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          /* client went away */
        }
      };
      try {
        for await (const delta of result.textStream) send(delta);
        await result.object; // rejects if the finished object fails validation
        rememberModel(deps.keyId, input.model);
      } catch (error) {
        if (!clientSignal.aborted) {
          const message = error instanceof Error ? error.message : "The agent run failed.";
          send(ERROR_SENTINEL + message);
        }
      } finally {
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });

  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
