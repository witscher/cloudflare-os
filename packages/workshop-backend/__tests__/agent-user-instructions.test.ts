// A user's personal agent instructions: kept in their User DO (setAgentInstructions()), read
// through the Overseer for whoever started a chat's turn, and added to the regular agent's system
// prompt in the project-specific part, after the workspace's prompt cache salt. Drives the real
// runAgent against a real OverseerImpl, with pi's faux provider standing in for the model.

import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import {
  createFauxCore, fauxAssistantMessage, fauxText, getCurrentSystemPrompt,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { MAX_AGENT_INSTRUCTIONS_LENGTH, type AiChatAuthorInfo }
  from "@gadgets/workshop-shared/api";
import type { OverseerDurableObject } from "../src/overseer.js";
import type { UserDurableObject } from "../src/user.js";
import { formatUserInstructions, runAgent } from "../src/agent";

declare module "cloudflare:workers" {
  interface ProvidedEnv {
    TEST_OVERSEER: DurableObjectNamespace<OverseerDurableObject>;
    TEST_USER: DurableObjectNamespace<UserDurableObject>;
  }
}

const OWNER: AiChatAuthorInfo = { type: "user", id: "owner@example.com", name: "Owner" };
const CHAT_ID = 1;
const INSTRUCTIONS = "Answer in German. Never use bullet points.";

async function withImpl(fn: (impl: any) => Promise<void>): Promise<void> {
  let stub = env.TEST_OVERSEER.getByName(crypto.randomUUID());
  await runInDurableObject(stub, async (instance: OverseerDurableObject) => {
    let impl = (instance as unknown as { impl: any }).impl;
    impl.getInstanceInstructions = async () => "";
    impl.storage.chatMeta.put(
        { id: CHAT_ID, title: "Chat", mode: "auto", started: new Date(0), lastActive: new Date(0) });
    impl.storage.chats.put({
      chatId: CHAT_ID, sequence: impl.nextChatSequence(CHAT_ID), timestamp: new Date(0),
      author: OWNER, type: "message", message: "Hi",
    });
    await fn(impl);
  });
}

// Runs one agent turn that answers at once, returning the system prompt the model saw.
async function systemPromptOfTurn(impl: any): Promise<string> {
  let faux = createFauxCore({ models: [{ id: "faux-model" }] });
  let prompts: string[] = [];
  faux.setResponses([(context: TranscriptContext) => {
    prompts.push(getCurrentSystemPrompt(context.messages) ?? "");
    return fauxAssistantMessage(fauxText("Done."));
  }]);
  await runAgent(impl, { model: faux.getModel(), stream: faux.stream }, CHAT_ID,
      { type: "agent", id: "faux-model", name: "Faux" }, new AbortController().signal, OWNER,
      { provider: "cloudflare", model: "faux-model", apiToken: "" } as any);
  expect(prompts).toHaveLength(1);
  return prompts[0];
}

describe("user agent instructions", () => {
  it("are kept in the User DO, cleared by blank text, and refused past the limit", async () => {
    let user = env.TEST_USER.getByName(crypto.randomUUID());
    expect(await user.getAgentInstructions()).toBe("");

    await user.setAgentInstructions(INSTRUCTIONS);
    expect(await user.getAgentInstructions()).toBe(INSTRUCTIONS);

    await runInDurableObject(user, instance => {
      expect(() => instance.setAgentInstructions("x".repeat(MAX_AGENT_INSTRUCTIONS_LENGTH + 1)))
          .toThrow(/at most/);
      expect(instance.getAgentInstructions()).toBe(INSTRUCTIONS);
      instance.setAgentInstructions("x".repeat(MAX_AGENT_INSTRUCTIONS_LENGTH));
    });

    await user.setAgentInstructions("  \n ");
    expect(await user.getAgentInstructions()).toBe("");
  });

  it("are read from the user who started the chat's turn", () => withImpl(async impl => {
    let user = env.TEST_USER.getByName(crypto.randomUUID());
    await user.setAgentInstructions(INSTRUCTIONS);

    // No turn running: nobody to read them for.
    expect(await impl.getUserInstructions(CHAT_ID)).toBe("");

    impl.storage.activeAgents.put({
      chatId: CHAT_ID, initiatorUserId: user.id.toString(), modelId: "faux-model",
      initiator: OWNER, callbackInitiated: false,
    });
    expect(await impl.getUserInstructions(CHAT_ID)).toBe(INSTRUCTIONS);
  }));

  it("go after the prompt cache salt, not in the part every chat shares",
      () => withImpl(async impl => {
    impl.getUserInstructions = async () => INSTRUCTIONS;

    let prompt = await systemPromptOfTurn(impl);
    let block = formatUserInstructions(INSTRUCTIONS);
    expect(prompt).toContain(block);
    expect(prompt.indexOf(block)).toBeGreaterThan(prompt.indexOf("Prompt cache salt"));
    expect(prompt.indexOf("Prompt cache salt")).toBeGreaterThan(0);
  }));

  it("add nothing to the prompt when unset", () => withImpl(async impl => {
    impl.getUserInstructions = async () => " \n";

    let prompt = await systemPromptOfTurn(impl);
    expect(prompt).not.toContain("<user_instructions>");
  }));
});
