import "server-only";

import { openai } from "../../lib/ai";
import { generateText } from "ai";

import { buildAssistantChatPrompt, type RunAssistantChatInput } from "./assistant-chat-prompt";

export type { AssistantChatMessage, RunAssistantChatInput } from "./assistant-chat-prompt";

export async function runAssistantChat(
  input: RunAssistantChatInput,
): Promise<{ reply: string }> {
  const { text } = await generateText({
    model: openai(process.env.OPENAI_MODEL ?? "gpt-4o-mini"),
    ...buildAssistantChatPrompt(input),
  });

  return { reply: text.trim() };
}
