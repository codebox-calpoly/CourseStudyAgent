import { afterEach, expect, it, vi } from "vitest";
import { loadConversation, listConversations } from "./chatHistory";
afterEach(() => vi.unstubAllGlobals());
it("loads exact history shapes and removes private/unknown metadata", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json([
          {
            id: "c",
            createdAt: "2026-12-01",
            preview: "Question",
            userId: "secret",
          },
        ]),
      )
      .mockResolvedValueOnce(
        Response.json([
          {
            messageId: "m",
            role: "assistant",
            content: "Answer [1]",
            createdAt: "2026-12-01",
            label: "confidential",
            citations: [
              {
                number: 1,
                label: "notes",
                date: "2026-12-01",
                fileName: "secret.pdf",
                uploader: "secret",
              },
            ],
          },
        ]),
      ),
  );
  expect(await listConversations("class")).toEqual([
    { id: "c", createdAt: "2026-12-01", preview: "Question" },
  ]);
  const signal = new AbortController().signal;
  expect(await loadConversation("c", signal)).toEqual([
    {
      messageId: "m",
      role: "assistant",
      content: "Answer [1]",
      createdAt: "2026-12-01",
      citations: [{ number: 1, label: "notes", date: "2026-12-01" }],
    },
  ]);
  expect(fetch).toHaveBeenLastCalledWith(
    "/api/conversations/c/messages",
    expect.objectContaining({ signal, credentials: "include" }),
  );
});
it("preserves missing/foreign conversation 404 and rejects malformed history", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ error: "Not found" }, { status: 404 }),
      )
      .mockResolvedValueOnce(
        Response.json([{ role: "system", content: "bad" }]),
      ),
  );
  await expect(loadConversation("missing")).rejects.toMatchObject({
    status: 404,
  });
  await expect(loadConversation("bad")).rejects.toThrow();
});
