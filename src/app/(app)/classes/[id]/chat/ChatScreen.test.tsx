// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChatOptions } from "@/lib/api/chatStream";
const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  list: vi.fn(),
  load: vi.fn(),
  push: vi.fn(),
  query: "",
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => "/classes/class/chat",
  useSearchParams: () => new URLSearchParams(mocks.query),
}));
vi.mock("@/lib/api/chatStream", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendChat: mocks.send,
}));
vi.mock("@/lib/api/chatHistory", () => ({
  listConversations: mocks.list,
  loadConversation: mocks.load,
}));
import { ApiError } from "@/lib/api/chatStream";
import { ChatScreen } from "./ChatScreen";
function respond(options: ChatOptions, label = "answer") {
  options.onEvent?.({
    type: "message",
    data: { text: "Use your class notes [1]." },
  });
  options.onEvent?.({
    type: "citations",
    data: {
      citations: [
        { number: 1, label: "a classmate's notes", date: "2026-11-12" },
      ],
    },
  });
  options.onEvent?.({ type: "done", data: { conversationId: "saved", label } });
  return [];
}
beforeEach(() => {
  vi.clearAllMocks();
  mocks.query = "";
  mocks.list.mockResolvedValue([]);
  mocks.load.mockResolvedValue([]);
  mocks.send.mockImplementation(async (_input, options) => respond(options));
  mocks.push.mockImplementation((url: string) => {
    mocks.query = url.split("?")[1] ?? "";
  });
});
afterEach(cleanup);
async function start() {
  const user = userEvent.setup();
  render(<ChatScreen classId="class" />);
  await screen.findByText("No conversations yet.");
  return user;
}
it("sends a question, renders its answer and follows up in the saved conversation with a fresh key", async () => {
  const user = await start();
  await user.type(screen.getByRole("textbox"), "Explain recursion{Enter}");
  await screen.findByText("Use your class notes", { exact: false });
  expect(
    screen.getByRole("article", { name: "Your question" }),
  ).toHaveTextContent("Explain recursion");
  expect(mocks.push).toHaveBeenCalledWith("/classes/class/chat?c=saved", {
    scroll: false,
  });
  await waitFor(() => expect(screen.getByRole("textbox")).toBeEnabled());
  await user.type(screen.getByRole("textbox"), "Another question{Enter}");
  await waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(2));
  const first = mocks.send.mock.calls[0][0],
    second = mocks.send.mock.calls[1][0];
  expect(first.conversationId).toBeUndefined();
  expect(second.conversationId).toBe("saved");
  expect(first.idempotencyKey).not.toBe(second.idempotencyKey);
});
it("keeps Shift+Enter as a new line and prevents empty or simultaneous submissions", async () => {
  const user = await start();
  expect(screen.getByRole("button", { name: /Send/ })).toBeDisabled();
  let finish: () => void = () => {};
  mocks.send.mockImplementation(
    (_i, options) =>
      new Promise((resolve) => {
        finish = () => {
          respond(options);
          resolve([]);
        };
      }),
  );
  await user.type(
    screen.getByRole("textbox"),
    "Line one{Shift>}{Enter}{/Shift}Line two",
  );
  expect(screen.getByRole("textbox")).toHaveValue("Line one\nLine two");
  await user.click(screen.getByRole("button", { name: /Send/ }));
  expect(screen.getByRole("textbox")).toBeDisabled();
  expect(screen.getByText("Clove is thinking…")).toBeVisible();
  await act(async () => finish());
  expect(mocks.send).toHaveBeenCalledTimes(1);
});
it.each([
  [429, "Slow down"],
  [503, "unavailable"],
  [409, "already used"],
  [0, "Couldn't connect"],
])(
  "shows error %s and retries with the exact same key",
  async (status, copy) => {
    const user = await start();
    mocks.send.mockRejectedValueOnce(
      status ? new ApiError(status, "server error") : new TypeError("offline"),
    );
    await user.type(screen.getByRole("textbox"), "Question{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(copy);
    const first = mocks.send.mock.calls[0][0];
    await user.click(screen.getByRole("button", { name: "Retry question" }));
    await waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(2));
    expect(mocks.send.mock.calls[1][0]).toEqual(first);
    expect(
      screen.getAllByRole("article", { name: "Your question" }),
    ).toHaveLength(1);
  },
);
it("loads a selected topic and clears it with New chat", async () => {
  mocks.list.mockResolvedValue([
    { id: "old", preview: "Old topic", createdAt: "2026-12-01" },
  ]);
  mocks.load.mockResolvedValue([
    {
      messageId: "m",
      role: "assistant",
      content: "Old answer [8]",
      createdAt: "2026-12-01",
      citations: [],
    },
  ]);
  const user = userEvent.setup();
  render(<ChatScreen classId="class" />);
  await user.click(await screen.findByRole("button", { name: "Old topic" }));
  expect(await screen.findByText("Old answer [8]")).toBeVisible();
  expect(mocks.load).toHaveBeenCalledWith("old", expect.any(AbortSignal));
  await user.click(screen.getByRole("button", { name: "New chat" }));
  await screen.findByText("What are you studying today?");
  expect(screen.queryByText("Old answer [8]")).not.toBeInTheDocument();
  expect(mocks.push).toHaveBeenLastCalledWith("/classes/class/chat", {
    scroll: false,
  });
});
it("restores URL conversation on refresh and shows a 404 message", async () => {
  mocks.query = "c=missing";
  mocks.load.mockRejectedValue(new ApiError(404, "Not found"));
  render(<ChatScreen classId="class" />);
  expect(await screen.findByText(/Conversation not found/)).toBeVisible();
  expect(screen.getByRole("textbox")).toBeDisabled();
});
it("keeps delayed answers out of a newly selected conversation", async () => {
  const user = await start();
  let oldOptions: ChatOptions = {};
  let finish: () => void = () => {};
  mocks.send.mockImplementation((_i, options) => {
    oldOptions = options;
    return new Promise((resolve) => {
      finish = () => resolve(respond(options));
    });
  });
  await user.type(screen.getByRole("textbox"), "Old question{Enter}");
  await user.click(screen.getByRole("button", { name: "New chat" }));
  expect(oldOptions.signal?.aborted).toBe(true);
  await act(async () => finish());
  expect(screen.queryByText(/Use your class notes/)).not.toBeInTheDocument();
  expect(screen.getByRole("textbox")).toBeEnabled();
});
it("does not duplicate a partial answer when retrying an incomplete stream", async () => {
  const user = await start();
  mocks.send.mockImplementationOnce(async (_i, options) => {
    options.onEvent({ type: "message", data: { text: "Partial answer" } });
    throw new ApiError(502, "Incomplete");
  });
  await user.type(screen.getByRole("textbox"), "Question{Enter}");
  await screen.findByRole("alert");
  await user.click(screen.getByRole("button", { name: "Retry question" }));
  await screen.findByText(/Use your class notes/);
  expect(screen.getAllByRole("article", { name: "Clove answer" })).toHaveLength(
    1,
  );
  expect(screen.queryByText("Partial answer")).not.toBeInTheDocument();
});
it("renders an explanation for a hint-only response", async () => {
  const user = await start();
  mocks.send.mockImplementation(async (_i, options) =>
    respond(options, "hint_only"),
  );
  await user.type(screen.getByRole("textbox"), "Solve this{Enter}");
  expect(await screen.findByRole("note")).toHaveTextContent("Hints only");
});
it("retries failed topic loading", async () => {
  mocks.list.mockRejectedValueOnce(new Error("offline"));
  const user = userEvent.setup();
  render(<ChatScreen classId="class" />);
  await user.click(await screen.findByRole("button", { name: "Retry topics" }));
  expect(await screen.findByText("No conversations yet.")).toBeVisible();
});

it("finishes URL history loading after Strict Mode restarts effects", async () => {
  mocks.query = "c=old";
  mocks.load.mockResolvedValue([
    {
      messageId: "m",
      role: "assistant",
      content: "Restored answer",
      createdAt: "2026-12-01",
      citations: [],
    },
  ]);
  render(
    <StrictMode>
      <ChatScreen classId="class" />
    </StrictMode>,
  );
  expect(await screen.findByText("Restored answer")).toBeVisible();
  expect(screen.getByRole("textbox")).toBeEnabled();
});
