import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it, vi } from "vitest";
import { UnauthorizedError } from "./auth";
import { createRateLimiter } from "./chat/rateLimit";
import {
  createListSignalsHandler,
  createPostSignalHandler,
  createVoteSignalHandler,
} from "./signalRoutes";

vi.mock("server-only", () => ({}));

const userId = "00000000-0000-4000-8000-000000000001";
const classId = "00000000-0000-4000-8000-000000000002";
const signalId = "00000000-0000-4000-8000-000000000003";
const otherId = "00000000-0000-4000-8000-000000000004";
const tip = {
  content: "Review recursion",
  topic: "recursion",
  stance: "on_exam",
};
const context = { params: Promise.resolve({ id: classId, signalId }) };
const request = (method: string, body?: unknown) =>
  new Request("http://localhost/api", {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

function setup() {
  const query = vi.fn().mockResolvedValue({ rows: [] });
  const db = drizzle(query);
  const requireUser = vi.fn(async () => ({ id: userId }));
  const dependencies = { requireUser, getDb: () => db };
  return {
    query,
    requireUser,
    get: createListSignalsHandler(dependencies),
    post: createPostSignalHandler({
      ...dependencies,
      checkRateLimit: () => true,
    }),
    put: createVoteSignalHandler(dependencies),
    dependencies,
  };
}

describe("tip routes", () => {
  it.each(["get", "post", "put"] as const)(
    "%s requires a session before accessing the database",
    async (method) => {
      const handlers = setup();
      handlers.requireUser.mockRejectedValue(new UnauthorizedError());
      const response = await handlers[method](
        request(method.toUpperCase(), method === "get" ? undefined : tip),
        context,
      );
      expect(response.status).toBe(401);
      expect(handlers.query).not.toHaveBeenCalled();
    },
  );

  it.each(["get", "post"] as const)(
    "%s returns 403 for a non-member",
    async (method) => {
      const handlers = setup();
      const response = await handlers[method](
        request(method.toUpperCase(), method === "get" ? undefined : tip),
        context,
      );
      expect(response.status).toBe(403);
      expect(handlers.query).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    { ...tip, content: "" },
    { ...tip, content: "   " },
    { ...tip, content: "x".repeat(501) },
    { ...tip, topic: "" },
    { ...tip, topic: "   " },
    { ...tip, topic: "x".repeat(101) },
    { ...tip, stance: "maybe" },
    { content: tip.content },
    { ...tip, authorId: userId },
    { ...tip, content: 123 },
    null,
  ])("rejects invalid tip details %j", async (body) => {
    const { post, query } = setup();
    expect((await post(request("POST", body), context)).status).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });

  it.each(["on_exam", "not_on_exam", "info"])(
    "accepts stance %s and boundary lengths",
    async (stance) => {
      const { post, query } = setup();
      const content = "x".repeat(500);
      const topic = "t".repeat(100);
      const createdAt = "2026-12-11T00:00:00.000Z";
      query
        .mockResolvedValueOnce({ rows: [["student"]] })
        .mockResolvedValueOnce({ rows: [["membership"]] })
        .mockResolvedValueOnce({
          rows: [[signalId, classId, content, createdAt]],
        });
      const response = await post(
        request("POST", { content, topic, stance }),
        context,
      );
      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({
        id: signalId,
        content,
        topic,
        stance,
        createdAt,
        confirms: 0,
        disputes: 0,
        score: 0.5,
        mine: true,
        myVote: null,
      });
    },
  );

  it("limits a user to ten tips per hour across classes and isolates other users", async () => {
    const { dependencies, query, requireUser } = setup();
    let now = 0;
    // Membership and insert responses need only the selected fields, not a fake store.
    query.mockResolvedValue({
      rows: [[signalId, classId, tip.content, "2026-12-11T00:00:00Z"]],
    });
    const post = createPostSignalHandler({
      ...dependencies,
      checkRateLimit: createRateLimiter(() => now, 10, 3_600_000),
    });
    for (let i = 0; i < 10; i++) {
      expect((await post(request("POST", tip), context)).status).toBe(201);
    }
    const otherClass = { params: Promise.resolve({ id: otherId }) };
    expect((await post(request("POST", tip), otherClass)).status).toBe(429);
    now = 60_000;
    expect((await post(request("POST", tip), context)).status).toBe(429);
    requireUser.mockResolvedValue({ id: otherId });
    expect((await post(request("POST", tip), context)).status).toBe(201);
    requireUser.mockResolvedValue({ id: userId });
    now = 3_599_999;
    expect((await post(request("POST", tip), context)).status).toBe(429);
    now = 3_600_000;
    expect((await post(request("POST", tip), context)).status).toBe(201);
  });

  it("lists counts, scores and caller state with a single feed query and no identities", async () => {
    const { get, query } = setup();
    query.mockResolvedValueOnce({ rows: [["student"]] }).mockResolvedValueOnce({
      rows: [
        [
          signalId,
          tip.content,
          tip.topic,
          "info",
          "2026-12-11T00:00:00Z",
          false,
          "confirm",
          "3",
          "1",
        ],
        [
          otherId,
          "Legacy tip",
          null,
          "info",
          "2026-12-11T00:00:00Z",
          true,
          null,
          "0",
          "0",
        ],
      ],
    });
    const response = await get(request("GET"), context);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toHaveLength(2);
    expect(body[0]).toMatchObject({
      id: signalId,
      confirms: 3,
      disputes: 1,
      score: 2 / 3,
      mine: false,
      myVote: "confirm",
    });
    expect(body[1]).toMatchObject({
      topic: null,
      confirms: 0,
      disputes: 0,
      score: 0.5,
    });
    expect(Object.keys(body[0]).sort()).toEqual(
      [
        "id",
        "content",
        "topic",
        "stance",
        "createdAt",
        "mine",
        "myVote",
        "confirms",
        "disputes",
        "score",
      ].sort(),
    );
    expect(JSON.stringify(body)).not.toContain(userId);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("returns an empty feed", async () => {
    const { get, query } = setup();
    query.mockResolvedValueOnce({ rows: [["student"]] });
    expect(await (await get(request("GET"), context)).json()).toEqual([]);
  });

  it("returns 403 for self-voting", async () => {
    const { put, query } = setup();
    query.mockResolvedValueOnce({ rows: [[userId]] });
    expect(
      (await put(request("PUT", { value: "confirm" }), context)).status,
    ).toBe(403);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("returns 404 for a missing or inaccessible tip", async () => {
    const { put } = setup();
    const response = await put(request("PUT", { value: "dispute" }), context);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Tip not found" });
  });

  it.each([{}, { value: "bad" }, { value: "confirm", userId }])(
    "rejects invalid votes %j",
    async (body) => {
      const { put, query } = setup();
      expect((await put(request("PUT", body), context)).status).toBe(400);
      expect(query).not.toHaveBeenCalled();
    },
  );

  it.each(["get", "post", "put"] as const)(
    "%s rejects malformed IDs",
    async (method) => {
      const handlers = setup();
      const invalid = {
        params: Promise.resolve({ id: "bad", signalId: "bad" }),
      };
      expect(
        (await handlers[method](request(method.toUpperCase()), invalid)).status,
      ).toBe(400);
      expect(handlers.query).not.toHaveBeenCalled();
    },
  );

  it.each(["post", "put"] as const)(
    "%s rejects malformed JSON",
    async (method) => {
      const handlers = setup();
      const response = await handlers[method](
        new Request("http://localhost", {
          method: method.toUpperCase(),
          body: "{",
        }),
        context,
      );
      expect(response.status).toBe(400);
    },
  );

  it.each(["get", "post", "put"] as const)(
    "%s hides unexpected error details",
    async (method) => {
      const handlers = setup();
      handlers.query.mockRejectedValue(
        new Error("private database credentials"),
      );
      const response = await handlers[method](
        request(
          method.toUpperCase(),
          method === "post"
            ? tip
            : method === "put"
              ? { value: "confirm" }
              : undefined,
        ),
        context,
      );
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        error: "Unable to process tip request",
      });
    },
  );
});
