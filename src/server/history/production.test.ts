import { beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  member: vi.fn(),
  db: vi.fn(),
  conversations: vi.fn(),
  messages: vi.fn(),
}));
vi.mock("../auth", () => ({
  requireUser: mocks.user,
  UnauthorizedError: class UnauthorizedError extends Error {},
}));
vi.mock("../membership", () => ({
  requireMember: mocks.member,
  ForbiddenError: class ForbiddenError extends Error {},
}));
vi.mock("../db", () => ({ getDb: mocks.db }));
vi.mock("./handlers", () => ({
  createHistoryHandlers: () => ({
    conversations: mocks.conversations,
    messages: mocks.messages,
  }),
}));
import { UnauthorizedError } from "../auth";
import { ForbiddenError } from "../membership";
import { historyMembership } from "./production";
import { GET as getConversations } from "../../app/api/classes/[id]/conversations/route";
import { GET as getMessages } from "../../app/api/conversations/[conversationId]/messages/route";
import { getDb } from "../db";
beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: "me" });
  mocks.db.mockReturnValue({});
  mocks.conversations.mockResolvedValue(Response.json([]));
  mocks.messages.mockResolvedValue(Response.json([]));
});
it("exports both real GET routes and maps signed-out sessions to 401 before touching the database", async () => {
  mocks.user.mockRejectedValue(new UnauthorizedError());
  expect(
    (
      await getConversations(new Request("http://localhost"), {
        params: Promise.resolve({ id: "class" }),
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await getMessages(new Request("http://localhost"), {
        params: Promise.resolve({ conversationId: "chat" }),
      })
    ).status,
  ).toBe(401);
  expect(mocks.db).not.toHaveBeenCalled();
});
it("maps only ForbiddenError to 403", async () => {
  mocks.member.mockRejectedValue(new ForbiddenError());
  await expect(historyMembership(getDb(), "me", "class")).rejects.toMatchObject(
    { status: 403 },
  );
  mocks.member.mockRejectedValue(new Error("DB unavailable"));
  await expect(historyMembership(getDb(), "me", "class")).rejects.toThrow(
    "DB unavailable",
  );
});
it("runs the handlers for signed-in sessions and keeps server errors private", async () => {
  expect(
    (
      await getMessages(new Request("http://localhost"), {
        params: Promise.resolve({ conversationId: "chat" }),
      })
    ).status,
  ).toBe(200);
  mocks.user.mockRejectedValue(new Error("secret configuration"));
  const response = await getConversations(new Request("http://localhost"), {
    params: Promise.resolve({ id: "class" }),
  });
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("secret configuration");
});
