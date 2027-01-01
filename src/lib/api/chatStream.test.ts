import { afterEach, expect, it, vi } from "vitest";
import { ApiError, sendChat } from "./chatStream";
const input = { classId: "class", message: "Question", idempotencyKey: "key" };
const frames =
  'event: message\ndata: {"text":"Café"}\n\nevent: citations\ndata: {"citations":[{"number":1,"label":"notes","date":"2026-12-01","uploader":"SECRET"}]}\n\nevent: suggestion\ndata: {"content":"Tip","topic":"Math","stance":"info"}\n\nevent: done\ndata: {"conversationId":"conversation"}\n\n';
function fakeStream(text: string, splitEveryByte = false) {
  const bytes = new TextEncoder().encode(text);
  const stream = new ReadableStream({
    start(controller) {
      if (splitEveryByte)
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      else controller.enqueue(bytes);
      controller.close();
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(stream, {
        headers: { "content-type": "text/event-stream" },
      }),
    ),
  );
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
it.each([false, true])(
  "reads events in order with split bytes=%s and strips private fields",
  async (split) => {
    fakeStream(frames, split);
    const callback = vi.fn();
    const events = await sendChat(input, { onEvent: callback });
    expect(events.map((e) => e.type)).toEqual([
      "message",
      "citations",
      "suggestion",
      "done",
    ]);
    expect(events[0].data).toEqual({ text: "Café" });
    expect(JSON.stringify(events)).not.toContain("SECRET");
    expect(callback).toHaveBeenCalledTimes(4);
    expect(fetch).toHaveBeenCalledWith(
      "/api/classes/class/chat",
      expect.objectContaining({
        credentials: "include",
        body: JSON.stringify({ message: "Question", idempotencyKey: "key" }),
      }),
    );
  },
);
it("handles split CRLF frames, comments, unknown events and no suggestion", async () => {
  fakeStream(
    (
      ": keepalive\n\nevent: future\ndata: {}\n\n" +
      frames.replace(/event: suggestion[\s\S]*?(?=event: done)/, "")
    ).replaceAll("\n", "\r\n"),
    true,
  );
  expect((await sendChat(input)).map((e) => e.type)).toEqual([
    "message",
    "citations",
    "done",
  ]);
});
it("rejects a stream ending before done", async () => {
  fakeStream(frames.slice(0, frames.indexOf("event: done")));
  await expect(sendChat(input)).rejects.toThrow("ended early");
});
it.each([400, 401, 403, 409, 429, 503])(
  "preserves HTTP %s and server message",
  async (status) => {
    const assign = vi.fn();
    vi.stubGlobal("window", { location: { assign } });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ error: "Server message" }), { status }),
        ),
    );
    await expect(sendChat(input)).rejects.toMatchObject({
      status,
      message: "Server message",
    });
    expect(assign).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
  },
);
it("uses the configured mock base URL and abort signal", async () => {
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "http://localhost:4010/");
  fakeStream(frames);
  const signal = new AbortController().signal;
  await sendChat({ ...input, conversationId: "existing" }, { signal });
  expect(fetch).toHaveBeenCalledWith(
    "http://localhost:4010/api/classes/class/chat",
    expect.objectContaining({
      signal,
      body: expect.stringContaining('"conversationId":"existing"'),
    }),
  );
});
it.each([
  'event: done\ndata: {"conversationId":"c"}\n\n',
  "event: message\ndata: nope\n\n",
])("rejects malformed or out-of-order frames", async (text) => {
  fakeStream(text);
  await expect(sendChat(input)).rejects.toBeInstanceOf(ApiError);
});
it("reports network failures with the shared ApiError", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
  await expect(sendChat(input)).rejects.toMatchObject({
    status: 0,
    message: "Could not connect to the server.",
  });
});
it("preserves request cancellation", async () => {
  const controller = new AbortController();
  controller.abort();
  const error = new DOMException("Cancelled", "AbortError");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(error));
  await expect(sendChat(input, { signal: controller.signal })).rejects.toBe(
    error,
  );
});
