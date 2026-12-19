import { fetchRequestHandler } from "@trpc/server/adapters/fetch";

import { createContext, serverRouter } from "@repo/trpc/server";
import { auth } from "@/lib/auth";
import { dispatchEvent } from "@/features/inngest/dispatch";
import { runClarificationAgent } from "@/features/ai/clarification-agent";
import { editPrdWithAI } from "@/features/ai/prd-generator";
import { generateImplPrompts, generateQuickPrompt } from "@/features/ai/impl-prompt-generator";
import { runAssistantChat } from "@/features/ai/assistant-chat";
import { sendInviteEmail, sendPrdShareEmail, sendVerificationCodeEmail } from "@/lib/email";

async function handler(request: Request) {
  const session = await auth.api.getSession({
    headers: request.headers,
  });

  return fetchRequestHandler({
    endpoint: "/api/trpc",
    req: request,
    router: serverRouter,
    createContext: () =>
      createContext({
        request,
        session,
        // Inngest first; falls back to running the job inline if Inngest is down.
        emit: dispatchEvent,
        ai: {
          clarify: runClarificationAgent,
          editPrd: editPrdWithAI,
          generateImplPrompts,
          generateQuickPrompt,
          assistantChat: runAssistantChat,
        },
        sendInvite: sendInviteEmail,
        sendPrdShare: sendPrdShareEmail,
        sendVerificationCode: sendVerificationCodeEmail,
      }),
  });
}

export { handler as GET, handler as POST };
