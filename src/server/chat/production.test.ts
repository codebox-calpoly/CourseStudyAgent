import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  scope: vi.fn(),
  embed: vi.fn(),
  user: vi.fn(),
  member: vi.fn(),
  retrieve: vi.fn(),
  classify: vi.fn(),
  save: vi.fn(),
  metadata: vi.fn(),
  log: vi.fn(),
}));
vi.mock("../auth", () => ({
  requireUser: mocks.user,
  UnauthorizedError: class UnauthorizedError extends Error {},
}));
vi.mock("../membership", () => ({
  requireMember: mocks.member,
  ForbiddenError: class ForbiddenError extends Error {},
}));
vi.mock("../ai", () => ({ embedTexts: mocks.embed }));
vi.mock("../searchChunks", () => ({ retrieve: mocks.retrieve }));
vi.mock("../guardrail", () => ({ classifyQuestion: mocks.classify }));
vi.mock("../getClassScope", () => ({
  getClassScope: mocks.scope,
}));
vi.mock("../db", () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ where: mocks.metadata }) }),
  }),
}));
vi.mock("./store", () => ({ createMessageStore: () => mocks.save }));
vi.mock("@/lib/env", () => ({ getChatModelId: () => "fake/primary" }));
vi.mock("./model", () => ({
  BACKUP_CHAT_MODEL: "fake/backup",
  estimateCost: () => null,
  generateChatAnswer: async () => ({
    text: "Concept [1]",
    inputTokens: 1,
    outputTokens: 1,
  }),
}));
vi.mock("../detectSignal", () => ({ detectSignal: async () => null }));
import { UnauthorizedError } from "../auth";
import { ForbiddenError } from "../membership";
import { POST } from "../../app/api/classes/[id]/chat/route";
import type { ChatDependencies } from "./types";
const classId = "11111111-1111-4111-8111-111111111111";
function run() {
  return POST(
    new Request("http://localhost/chat", {
      method: "POST",
      body: JSON.stringify({ message: "Explain", idempotencyKey: "id" }),
    }),
    { params: Promise.resolve({ id: classId }) },
  );
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.scope.mockResolvedValue([classId]);
  vi.spyOn(console, "info").mockImplementation(mocks.log);
  mocks.user.mockResolvedValue({ id: "me" });
  mocks.member.mockResolvedValue("student");
  mocks.classify.mockResolvedValue("answer");
  mocks.retrieve.mockResolvedValue([
    {
      id: "chunk",
      text: "Concept details",
      fileId: "file",
      fileName: "own.pdf",
      uploadedBy: "me",
      similarity: 0.9,
      kind: "notes",
      date: new Date("2026-11-01"),
    },
  ]);
  mocks.metadata.mockResolvedValue([
    { id: "file", classId, professorReleased: true },
  ]);
  mocks.save.mockImplementation(
    async (
      _input: Parameters<ChatDependencies["saveMessage"]>[0],
      respond: Parameters<ChatDependencies["saveMessage"]>[1],
    ) => {
      const result = await respond([]);
      return {
        conversationId: classId,
        text: result.text,
        citations: result.citations.map(({ number, label, date }) => ({
          number,
          label,
          date,
        })),
      };
    },
  );
});
afterEach(() => vi.restoreAllMocks());
it("uses the composed POST with trusted release metadata and returns SSE", async () => {
  const response = await run();
  expect(response.status).toBe(200);
  expect(await response.text()).toContain("event: done");
  expect(mocks.member).toHaveBeenCalledWith(expect.anything(), "me", classId);
  expect(mocks.retrieve).toHaveBeenCalledWith(
    [classId],
    "Explain",
    expect.objectContaining({ embedTexts: expect.any(Function) }),
  );
  expect(mocks.classify).toHaveBeenCalledWith(
    expect.objectContaining({
      files: [expect.objectContaining({ professorReleased: true })],
    }),
    undefined,
    expect.objectContaining({ onUsage: expect.any(Function) }),
  );
});
it("maps UnauthorizedError to 401 and ForbiddenError to 403", async () => {
  mocks.user.mockRejectedValue(new UnauthorizedError());
  expect((await run()).status).toBe(401);
  mocks.user.mockResolvedValue({ id: "me" });
  mocks.member.mockRejectedValue(new ForbiddenError());
  expect((await run()).status).toBe(403);
});
it("rejects retrieved sources outside the authorized class scope", async () => {
  mocks.metadata.mockResolvedValue([
    { id: "file", classId: "other-class", professorReleased: false },
  ]);
  expect((await run()).status).toBe(503);
  expect(mocks.classify).not.toHaveBeenCalled();
});

it("accepts direct prerequisite citations using trusted release metadata", async () => {
  const prerequisiteId = "22222222-2222-4222-8222-222222222222";
  mocks.scope.mockResolvedValue([classId, prerequisiteId]);
  mocks.metadata.mockResolvedValue([
    { id: "file", classId: prerequisiteId, professorReleased: true },
  ]);
  const response = await run();
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).toContain("event: citations");
  expect(body).toContain("own.pdf");
  expect(body).toContain("event: done");
  expect(mocks.retrieve).toHaveBeenCalledWith(
    [classId, prerequisiteId],
    "Explain",
    expect.anything(),
  );
  expect(mocks.save).toHaveBeenCalled();
});

it("logs classifier and embedding attempts with request identity and known usage", async () => {
  mocks.embed.mockImplementation(async (_texts, _model, options) => {
    options.onUsage({ inputTokens: 12, outputTokens: 0 });
    return [[0.1]];
  });
  const sources = [
    {
      id: "chunk",
      text: "Concept details",
      fileId: "file",
      fileName: "own.pdf",
      uploadedBy: "me",
      similarity: 0.9,
      kind: "notes",
      date: new Date("2026-11-01"),
    },
  ];
  mocks.retrieve.mockImplementation(async (_ids, question, dependencies) => {
    await dependencies.embedTexts([question]);
    return sources;
  });
  mocks.classify.mockImplementation(async (_input, _model, options) => {
    options.onUsage({ inputTokens: 9, outputTokens: 2 });
    return "answer";
  });
  await (await run()).text();
  const logs = mocks.log.mock.calls.map(([line]) => JSON.parse(line));
  expect(logs).toContainEqual(
    expect.objectContaining({
      model: "openai/text-embedding-3-small",
      inputTokens: 12,
      outputTokens: 0,
      userId: "me",
      classId,
      outcome: "success",
    }),
  );
  expect(logs).toContainEqual(
    expect.objectContaining({
      model: "fake/primary",
      inputTokens: 9,
      outputTokens: 2,
      userId: "me",
      classId,
      outcome: "success",
    }),
  );
});
