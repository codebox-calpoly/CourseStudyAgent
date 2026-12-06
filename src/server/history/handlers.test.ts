import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createHistoryHandlers } from "./handlers";
import { ChatHttpError } from "../chat/handler";

const client = new PGlite();
const db = drizzle(client);
const me = randomUUID(),
  other = randomUUID(),
  classId = randomUUID(),
  anotherClass = randomUUID();
const first = randomUUID(),
  latest = randomUUID(),
  foreign = randomUUID(),
  elsewhere = randomUUID();
const request = new Request("http://localhost/history");
const original = "😀".repeat(90);
beforeAll(async () => {
  await client.exec(`
    CREATE TABLE conversations (id uuid PRIMARY KEY, class_id uuid, user_id uuid, created_at timestamptz);
    CREATE TABLE messages (id uuid PRIMARY KEY, conversation_id uuid, class_id uuid, role text, content text, created_at timestamptz);
    CREATE TABLE files (id uuid PRIMARY KEY, name text, uploaded_by uuid, professor_released boolean, kind text, taught_on date, created_at timestamptz);
    CREATE TABLE chunks (id uuid PRIMARY KEY, file_id uuid);
    CREATE TABLE message_citations (message_id uuid, chunk_id uuid, citation_number integer);
  `);
  for (const [id, owner, course, date] of [
    [first, me, classId, "2026-11-01"],
    [latest, me, classId, "2026-11-02"],
    [foreign, other, classId, "2026-11-03"],
    [elsewhere, me, anotherClass, "2026-11-04"],
  ]) {
    await client.query("INSERT INTO conversations VALUES ($1,$2,$3,$4)", [
      id,
      course,
      owner,
      date,
    ]);
  }
  const answerId = randomUUID(),
    fileId = randomUUID(),
    chunkId = randomUUID();
  await client.query(
    "INSERT INTO messages VALUES ($1,$2,$3,'user',$4,'2026-11-01T01:00Z')",
    [randomUUID(), first, classId, original],
  );
  await client.query(
    "INSERT INTO messages VALUES ($1,$2,$3,'assistant','A concept [1]','2026-11-01T01:01Z')",
    [answerId, first, classId],
  );
  await client.query(
    "INSERT INTO messages VALUES ($1,$2,$3,'user','Second question','2026-11-01T01:02Z')",
    [randomUUID(), first, classId],
  );
  await client.query(
    "INSERT INTO files VALUES ($1,'Alex-private.pdf',$2,false,'lecture_notes','2026-10-31','2026-11-01')",
    [fileId, other],
  );
  await client.query("INSERT INTO chunks VALUES ($1,$2)", [chunkId, fileId]);
  await client.query("INSERT INTO message_citations VALUES ($1,$2,1)", [
    answerId,
    chunkId,
  ]);
});
afterAll(async () => {
  await client.close();
});
function setup() {
  const requireUser = vi.fn(async (): Promise<{ id: string } | null> => ({
    id: me,
  }));
  const requireMember = vi.fn(async () => "student");
  return {
    handlers: createHistoryHandlers({ requireUser, requireMember }, db),
    requireUser,
    requireMember,
  };
}
describe("conversation history", () => {
  it("returns 401 on both handlers when signed out", async () => {
    const { handlers, requireUser, requireMember } = setup();
    requireUser.mockResolvedValue(null);
    expect(
      (
        await handlers.conversations(request, {
          params: Promise.resolve({ id: classId }),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await handlers.messages(request, {
          params: Promise.resolve({ conversationId: first }),
        })
      ).status,
    ).toBe(401);
    expect(requireMember).not.toHaveBeenCalled();
  });
  it("returns only the user's class conversations newest first with the first user message truncated to 80 characters", async () => {
    const { handlers } = setup();
    const result = await (
      await handlers.conversations(request, {
        params: Promise.resolve({ id: classId }),
      })
    ).json();
    expect(result.map((row: { id: string }) => row.id)).toEqual([
      latest,
      first,
    ]);
    expect(result[0].preview).toBe("");
    expect(result[1].preview).toBe("😀".repeat(80));
    expect(Object.keys(result[0]).sort()).toEqual([
      "createdAt",
      "id",
      "preview",
    ]);
  });
  it("gives identical 404 responses for missing and someone else's conversations", async () => {
    const { handlers, requireMember } = setup();
    const missing = await handlers.messages(request, {
      params: Promise.resolve({ conversationId: randomUUID() }),
    });
    const hidden = await handlers.messages(request, {
      params: Promise.resolve({ conversationId: foreign }),
    });
    expect(missing.status).toBe(404);
    expect(hidden.status).toBe(404);
    expect(await missing.json()).toEqual(await hidden.json());
    expect(requireMember).not.toHaveBeenCalled();
  });
  it("returns 403 for a former member without returning content", async () => {
    const { handlers, requireMember } = setup();
    requireMember.mockRejectedValue(
      new ChatHttpError(403, "Class membership required"),
    );
    expect(
      (
        await handlers.messages(request, {
          params: Promise.resolve({ conversationId: first }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await handlers.conversations(request, {
          params: Promise.resolve({ id: classId }),
        })
      ).status,
    ).toBe(403);
  });
  it("returns messages oldest first and sanitizes classmate citations", async () => {
    const { handlers } = setup();
    const response = await handlers.messages(request, {
      params: Promise.resolve({ conversationId: first }),
    });
    const rows = await response.json();
    expect(rows.map((row: { role: string }) => row.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(rows[1].citations).toEqual([
      { number: 1, label: "a classmate's lecture notes", date: "2026-10-31" },
    ]);
    expect(rows[0].citations).toEqual([]);
    expect(rows[0].messageId).toEqual(expect.any(String));
    expect(rows[0]).not.toHaveProperty("id");
    expect(JSON.stringify(rows)).not.toContain("Alex");
    expect(JSON.stringify(rows)).not.toContain(other);
  });
  it("does not expose unexpected database or auth errors", async () => {
    const { handlers, requireUser } = setup();
    requireUser.mockRejectedValue(new Error("private credentials"));
    const response = await handlers.messages(request, {
      params: Promise.resolve({ conversationId: first }),
    });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private credentials");
  });
});
