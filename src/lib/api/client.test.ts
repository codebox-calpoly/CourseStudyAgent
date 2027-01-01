import { afterEach, expect, it, vi } from "vitest";
import * as client from "./client";
import { ApiError as ChatApiError } from "./chatStream";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("returns the response data and includes cookies and the configured base URL", async () => {
  const data = [{ classId: "class-1" }];
  const fetch = vi.fn().mockResolvedValue(Response.json(data));
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "http://127.0.0.1:4010/");

  await expect(client.listClasses()).resolves.toEqual(data);
  expect(fetch).toHaveBeenCalledWith("http://127.0.0.1:4010/api/classes", {
    credentials: "include",
  });
});

it.each([400, 403, 404, 429, 503])(
  "throws the server message for a %i response",
  async (status) => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ error: "Request failed" }, { status }),
        ),
    );
    const error = await client.listClasses().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(client.ApiError);
    expect(error).toBeInstanceOf(ChatApiError);
    expect(error).toMatchObject({ status, message: "Request failed" });
  },
);

it("redirects on a 401 and throws an ApiError", async () => {
  const assign = vi.fn();
  vi.stubGlobal("window", { location: { assign } });
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(Response.json({ error: "Sign in" }, { status: 401 })),
  );
  await expect(client.getMe()).rejects.toMatchObject({
    status: 401,
    message: "Sign in",
  });
  expect(assign).toHaveBeenCalledWith("/");
});

it("uses a fallback message for a non-JSON error", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response("bad", { status: 503 })),
  );
  await expect(client.getMe()).rejects.toMatchObject({
    status: 503,
    message: "The request could not be completed.",
  });
});

it("reports a network failure as an ApiError without an HTTP status", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
  );
  await expect(client.listClasses()).rejects.toMatchObject({
    status: 0,
    message: "Could not connect to the server.",
  });
});

it.each([
  ["getMe", () => client.getMe(), "/api/me", "GET", undefined],
  ["listClasses", () => client.listClasses(), "/api/classes", "GET", undefined],
  [
    "createClass",
    () =>
      client.createClass({
        course: "CS",
        term: "Fall",
        section: "01",
        professor: "Lee",
      }),
    "/api/classes",
    "POST",
    { course: "CS", term: "Fall", section: "01", professor: "Lee" },
  ],
  [
    "joinClass",
    () => client.joinClass("ABC"),
    "/api/classes/join",
    "POST",
    { code: "ABC" },
  ],
  [
    "getClass",
    () => client.getClass("a/b"),
    "/api/classes/a%2Fb",
    "GET",
    undefined,
  ],
  [
    "createUpload",
    () =>
      client.createUpload("c", {
        name: "a.pdf",
        type: "application/pdf",
        size: 1,
      }),
    "/api/classes/c/uploads",
    "POST",
    { name: "a.pdf", type: "application/pdf", size: 1 },
  ],
  [
    "completeUpload",
    () => client.completeUpload("c", "f/g"),
    "/api/classes/c/uploads/f%2Fg/complete",
    "POST",
    undefined,
  ],
  [
    "listFiles",
    () => client.listFiles("c"),
    "/api/classes/c/files",
    "GET",
    undefined,
  ],
  [
    "deleteFile",
    () => client.deleteFile("c", "f/g"),
    "/api/classes/c/files/f%2Fg",
    "DELETE",
    undefined,
  ],
  [
    "listConversations",
    () => client.listConversations("c"),
    "/api/classes/c/conversations",
    "GET",
    undefined,
  ],
  [
    "listConversationMessages",
    () => client.listConversationMessages("a/b"),
    "/api/conversations/a%2Fb/messages",
    "GET",
    undefined,
  ],
  [
    "createSignal",
    () =>
      client.createSignal("c", {
        content: "tip",
        topic: "exam",
        stance: "info",
      }),
    "/api/classes/c/signals",
    "POST",
    { content: "tip", topic: "exam", stance: "info" },
  ],
  [
    "listSignals",
    () => client.listSignals("c"),
    "/api/classes/c/signals",
    "GET",
    undefined,
  ],
  [
    "voteOnSignal",
    () => client.voteOnSignal("a/b", "confirm"),
    "/api/signals/a%2Fb/vote",
    "PUT",
    { value: "confirm" },
  ],
  [
    "listPrerequisites",
    () => client.listPrerequisites("c"),
    "/api/classes/c/prerequisites",
    "GET",
    undefined,
  ],
])("%s sends the expected request", async (name, call, path, method, body) => {
  vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "");
  const fetch = vi
    .fn()
    .mockResolvedValue(
      name === "completeUpload" || name === "deleteFile"
        ? new Response(null, { status: name === "completeUpload" ? 202 : 204 })
        : Response.json({}),
    );
  vi.stubGlobal("fetch", fetch);
  await call();
  const [actualPath, init] = fetch.mock.calls[0] as [string, RequestInit];
  expect(actualPath).toBe(path);
  expect(init.method ?? "GET").toBe(method);
  expect(init.credentials).toBe("include");
  if (body !== undefined) {
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(init.body as string)).toEqual(body);
  } else {
    expect(init.body).toBeUndefined();
  }
});
