import { drizzle } from "drizzle-orm/pg-proxy";
import { describe, expect, it, vi } from "vitest";
import { UnauthorizedError } from "./auth";
import {
  createGetTopicPredictionsHandler,
  createPostExamReportHandler,
} from "./examReportRoutes";

vi.mock("server-only", () => ({}));
const userId = "00000000-0000-4000-8000-000000000001";
const classId = "00000000-0000-4000-8000-000000000002";
const context = { params: Promise.resolve({ id: classId }) };
const report = { examName: "Midterm", topics: ["Recursion"] };
const request = (body?: unknown) =>
  new Request(
    "http://localhost",
    body === undefined ? {} : { method: "POST", body: JSON.stringify(body) },
  );
function setup() {
  const query = vi.fn().mockResolvedValue({ rows: [] });
  const db = drizzle(query);
  const requireUser = vi.fn(async () => ({ id: userId }));
  const deps = { requireUser, getDb: () => db };
  return {
    query,
    requireUser,
    post: createPostExamReportHandler(deps),
    get: createGetTopicPredictionsHandler(deps),
  };
}
describe("exam report routes", () => {
  it.each(["post", "get"] as const)(
    "%s requires authentication",
    async (method) => {
      const h = setup();
      h.requireUser.mockRejectedValue(new UnauthorizedError());
      expect(
        (
          await h[method](
            request(method === "post" ? report : undefined),
            context,
          )
        ).status,
      ).toBe(401);
      expect(h.query).not.toHaveBeenCalled();
    },
  );
  it.each(["post", "get"] as const)(
    "%s requires class membership",
    async (method) => {
      const h = setup();
      expect(
        (
          await h[method](
            request(method === "post" ? report : undefined),
            context,
          )
        ).status,
      ).toBe(403);
    },
  );
  it.each([
    {},
    { ...report, examName: " " },
    { ...report, topics: [] },
    { ...report, topics: [" "] },
    { ...report, topics: Array(21).fill("a") },
    { ...report, topics: [1] },
    { ...report, userId },
    null,
  ])("rejects invalid input %j", async (body) => {
    const h = setup();
    expect((await h.post(request(body), context)).status).toBe(400);
    expect(h.query).not.toHaveBeenCalled();
  });
  it.each(["post", "get"] as const)(
    "%s rejects invalid class IDs",
    async (method) => {
      const h = setup();
      expect(
        (
          await h[method](request(method === "post" ? report : undefined), {
            params: Promise.resolve({ id: "bad" }),
          })
        ).status,
      ).toBe(400);
    },
  );
  it("rejects malformed JSON", async () => {
    const h = setup();
    expect(
      (
        await h.post(
          new Request("http://localhost", { method: "POST", body: "{" }),
          context,
        )
      ).status,
    ).toBe(400);
  });
  it("submits trimmed, deduplicated topics with an upsert for repeat submissions", async () => {
    const h = setup();
    h.query.mockResolvedValue({ rows: [["student"]] });
    const first = await h.post(
      request({ examName: " Midterm ", topics: [" Recursion ", "recursion"] }),
      context,
    );
    const second = await h.post(
      request({ examName: "Midterm", topics: [" Graphs "] }),
      context,
    );
    expect(first.status).toBe(204);
    expect(await first.text()).toBe("");
    expect(second.status).toBe(204);
    const inserts = h.query.mock.calls.filter(([sql]) =>
      String(sql).startsWith("insert"),
    );
    expect(inserts).toHaveLength(2);
    for (const [sql] of inserts) expect(sql).toMatch(/on conflict.*do update/i);
    expect(JSON.stringify(inserts[0][1])).toContain("Recursion");
    expect(JSON.stringify(inserts[1][1])).toContain("Graphs");
  });
  it("returns aggregate predictions without report or tip identities", async () => {
    const h = setup();
    h.query
      .mockResolvedValueOnce({ rows: [["student"]] })
      .mockResolvedValueOnce({ rows: [["Graphs", "on_exam", "1", "0"]] })
      .mockResolvedValueOnce({ rows: [["{Graphs}"]] });
    const response = await h.get(request(), context);
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data).toEqual([
      {
        topic: "Graphs",
        score: expect.any(Number),
        reportCount: 1,
        signalCount: 1,
      },
    ]);
    expect(JSON.stringify(data)).not.toContain(userId);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });
});
