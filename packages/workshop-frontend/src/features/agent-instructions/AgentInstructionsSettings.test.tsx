// @vitest-environment jsdom
/* eslint-disable react/react-in-jsx-scope */

import type * as Kumo from "@cloudflare/kumo";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MAX_AGENT_INSTRUCTIONS_LENGTH } from "@gadgets/workshop-shared/api";
import { AgentInstructionsSettings } from "./AgentInstructionsSettings";

const api = {
  getAgentInstructions: vi.fn<() => Promise<string>>(),
  setAgentInstructions: vi.fn<(instructions: string) => Promise<void>>(),
};
let auth: { authenticatedApi: typeof api; currentUser: { id: string }; isCurrentUserConfirmed: boolean };

vi.mock("@cloudflare/kumo", async (importOriginal) => ({
  ...(await importOriginal<typeof Kumo>()),
  useKumoToastManager: () => ({ add: vi.fn<(toast: unknown) => void>() }),
}));
vi.mock("../../AuthContext", () => ({ useAuthenticatedApi: () => auth }));

let container: HTMLDivElement;
let root: Root;

const render = () => act(async () => root.render(<AgentInstructionsSettings />));
const textarea = () => container.querySelector("textarea")!;
const button = (name: string) =>
  [...container.querySelectorAll("button")].find(b => b.textContent === name);
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(textarea(), text);
  textarea().dispatchEvent(new Event("input", { bubbles: true }));
});

beforeEach(() => {
  api.getAgentInstructions.mockReset().mockResolvedValue("Be brief.");
  api.setAgentInstructions.mockReset().mockResolvedValue();
  auth = { authenticatedApi: api, currentUser: { id: "alice" }, isCurrentUserConfirmed: true };
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("shows the saved instructions and saves only once they are changed", async () => {
  await render();
  expect(textarea().value).toBe("Be brief.");
  expect(button("Save")!.disabled).toBe(true);

  await type("Answer in German.");
  await act(async () => button("Save")!.click());

  expect(api.setAgentInstructions).toHaveBeenCalledWith("Answer in German.");
  expect(button("Save")!.disabled).toBe(true);
  expect(button("Revert")).toBeUndefined();
});

it("clears whitespace-only instructions, as the server stores them", async () => {
  await render();
  await type("  \n");
  await act(async () => button("Save")!.click());

  expect(api.setAgentInstructions).toHaveBeenCalledWith("  \n");
  expect(textarea().value).toBe("");
});

it("refuses to save instructions over the limit", async () => {
  await render();
  await type("x".repeat(MAX_AGENT_INSTRUCTIONS_LENGTH + 1));

  expect(button("Save")!.disabled).toBe(true);
  expect(container.textContent).toContain("Keep it under");
});

it("reads nothing while a reconnect has yet to confirm who is signed in", async () => {
  auth = { ...auth, isCurrentUserConfirmed: false };
  await render();

  expect(api.getAgentInstructions).not.toHaveBeenCalled();
  expect(textarea().disabled).toBe(true);
});
