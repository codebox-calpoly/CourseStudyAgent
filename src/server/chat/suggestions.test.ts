import { afterEach, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
vi.mock("server-only", () => ({}));
vi.mock("../signals", () => ({
  createSignal: vi.fn(() => {
    throw new Error("Suggestions must not be shared");
  }),
}));
import { createSignal } from "../signals";
import { detectSignal } from "../detectSignal";
import { createChatHandler } from "./handler";
import { SUGGESTION_TIMEOUT_MS } from "./suggestions";
import type { ChatDependencies, ChatResult, GuardrailLabel } from "./types";

const classId = "11111111-1111-4111-8111-111111111111";
const tip = {
  content: "The exam skips chapter 4, according to the professor.",
  topic: "Chapter 4",
  stance: "not_on_exam",
};
function setup(label: GuardrailLabel = "answer") {
  const model = new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: JSON.stringify({ signal: tip }) }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: {
          total: 7,
          noCache: 7,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: { total: 5, text: 5, reasoning: undefined },
      },
      warnings: [],
    },
  });
  let saved: ChatResult | undefined;
  const deps: ChatDependencies = {
    requireUser: async () => ({ id: "me" }),
    isMember: async () => true,
    checkRateLimit: () => true,
    getClassScope: async () => [classId],
    classify: async () => label,
    retrieve: async () => [],
    answer: async () => ({
      text: "Study the concepts",
      inputTokens: 3,
      outputTokens: 2,
    }),
    saveMessage: vi.fn(async (_input, respond) => {
      if (saved) return saved;
      const result = await respond([]);
      saved = { conversationId: classId, text: result.text, citations: [] };
      return saved;
    }),
    detectSignal: vi.fn(async (message, options) => {
      expect(saved).toBeDefined(); // Detection starts only after persistence resolves.
      return detectSignal(message, model, options);
    }),
    logUsage: vi.fn(),
    estimateCost: () => 0.001,
    primaryModel: "mock/primary",
    backupModel: "mock/backup",
  };
  const run = () =>
    createChatHandler(deps)(
      new Request("http://localhost/chat", {
        method: "POST",
        body: JSON.stringify({
          message: "She said the midterm skips chapter 4",
          idempotencyKey: "request-1",
        }),
      }),
      { params: Promise.resolve({ id: classId }) },
    );
  return { deps, run, model };
}
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});
it("sends a private suggestion after the saved answer and before done, with actual model usage", async () => {
  const { deps, run } = setup();
  const body = await (await run()).text();
  expect(body.indexOf("event: suggestion")).toBeGreaterThan(
    body.indexOf("event: citations"),
  );
  expect(body.indexOf("event: done")).toBeGreaterThan(
    body.indexOf("event: suggestion"),
  );
  expect(body).toContain(JSON.stringify(tip));
  expect(deps.logUsage).toHaveBeenLastCalledWith(
    expect.objectContaining({
      model: "mock/primary",
      inputTokens: 7,
      outputTokens: 5,
      estimatedCostUsd: 0.001,
      outcome: "success",
    }),
  );
  expect(createSignal).not.toHaveBeenCalled();
  expect(deps.saveMessage).toHaveBeenCalledTimes(1);
});
it.each(["embargoed", "confidential"] as const)(
  "never runs the detector for %s",
  async (label) => {
    const { deps, run, model } = setup(label);
    const body = await (await run()).text();
    expect(body).not.toContain("event: suggestion");
    expect(body).toContain("event: done");
    expect(deps.detectSignal).not.toHaveBeenCalled();
    expect(model.doGenerateCalls).toHaveLength(0);
    expect(createSignal).not.toHaveBeenCalled();
  },
);
it("delivers the saved answer and done when detection throws", async () => {
  const { deps, run } = setup();
  vi.mocked(deps.detectSignal!).mockRejectedValue(
    new Error("private provider details"),
  );
  const body = await (await run()).text();
  expect(body).toContain("Study the concepts");
  expect(body).toContain("event: done");
  expect(body).not.toContain("event: suggestion");
  expect(body).not.toContain("private provider details");
  expect(deps.logUsage).toHaveBeenLastCalledWith(
    expect.objectContaining({ outcome: "error", inputTokens: null }),
  );
});
it("bounds a detector that ignores abort, while answer frames arrive immediately", async () => {
  vi.useFakeTimers();
  const { deps, run } = setup();
  vi.mocked(deps.detectSignal!).mockImplementation(() => new Promise(() => {}));
  const response = await run();
  const reader = response.body!.getReader();
  const first = await reader.read();
  expect(new TextDecoder().decode(first.value)).toContain("event: message");
  await vi.advanceTimersByTimeAsync(SUGGESTION_TIMEOUT_MS);
  let remainder = "";
  while (true) {
    const value = await reader.read();
    if (value.done) break;
    remainder += new TextDecoder().decode(value.value);
  }
  expect(remainder).toContain("event: done");
  expect(remainder).not.toContain("event: suggestion");
  expect(deps.logUsage).toHaveBeenLastCalledWith(
    expect.objectContaining({ outcome: "timeout" }),
  );
});
it("does not redetect on an idempotent replay with unknown original guardrail label", async () => {
  const { deps, run } = setup();
  await (await run()).text();
  const body = await (await run()).text();
  expect(deps.detectSignal).toHaveBeenCalledTimes(1);
  expect(body).not.toContain("event: suggestion");
  expect(body).toContain("event: done");
});
it("does not run detection if saving the answer fails", async () => {
  const { deps, run } = setup();
  vi.mocked(deps.saveMessage).mockRejectedValue(new Error("DB failed"));
  expect((await run()).status).toBe(503);
  expect(deps.detectSignal).not.toHaveBeenCalled();
});
