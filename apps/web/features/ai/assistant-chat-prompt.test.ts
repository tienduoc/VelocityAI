import assert from "node:assert/strict";
import test from "node:test";

import { generateText } from "ai";
import { MockLanguageModelV4 } from "ai/test";

import {
  ASSISTANT_SYSTEM_PROMPT,
  buildAssistantChatPrompt,
  type RunAssistantChatInput,
} from "./assistant-chat-prompt";

const input: RunAssistantChatInput = {
  context: "ORG CONTEXT",
  messages: [
    { role: "user", content: "hi" },
    { role: "assistant", content: "hello" },
    { role: "user", content: "status?" },
  ],
};

test("instructions carry the system prompt and the workspace context", () => {
  assert.equal(
    buildAssistantChatPrompt(input).instructions,
    `${ASSISTANT_SYSTEM_PROMPT}\n\n=== WORKSPACE CONTEXT ===\nORG CONTEXT`,
  );
});

test("messages never contain a system-role message", () => {
  assert.deepEqual(buildAssistantChatPrompt(input).messages, input.messages);
});

// AI SDK 7 rejects role "system" inside `messages` by default; the system prompt
// has to travel as `instructions` and reach the model as exactly one system message.
test("AI SDK 7 generateText accepts the built prompt", async () => {
  const model = new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: "ok" }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    },
  });

  const { text } = await generateText({ model, ...buildAssistantChatPrompt(input) });

  assert.equal(text, "ok");
  const prompt = model.doGenerateCalls[0]?.prompt ?? [];
  assert.equal(prompt[0]?.role, "system");
  assert.equal(prompt.filter((m) => m.role === "system").length, 1);
});
