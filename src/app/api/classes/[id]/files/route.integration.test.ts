import { randomUUID } from "node:crypto";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const client = new PGlite();
const db = drizzle(client);
vi.mock("@/server/db", () => ({ getDb: () => db }));

import { GET } from "./route";

const userId = randomUUID();
const classmateId = randomUUID();
const classId = randomUUID();
const otherClassId = randomUUID();
const olderId = randomUUID();
const newerId = randomUUID();

beforeAll(async () => {
  await client.exec(`
    CREATE TABLE files (
      id uuid PRIMARY KEY,
      class_id uuid NOT NULL,
      uploaded_by uuid NOT NULL,
      name text NOT NULL,
      kind text NOT NULL,
      status text NOT NULL,
      created_at timestamptz NOT NULL,
      storage_path text NOT NULL
    );
  `);
  for (const row of [
    [
      olderId,
      classId,
      userId,
      "older.pdf",
      "notes",
      "ready",
      "2026-12-01T00:00:00Z",
      "private/older",
    ],
    [
      newerId,
      classId,
      userId,
      "newer.pdf",
      "past_exam",
      "pending",
      "2026-12-02T00:00:00Z",
      "private/newer",
    ],
    [
      randomUUID(),
      classId,
      classmateId,
      "classmate.pdf",
      "notes",
      "ready",
      "2026-12-03T00:00:00Z",
      "private/classmate",
    ],
    [
      randomUUID(),
      otherClassId,
      userId,
      "other-class.pdf",
      "notes",
      "failed",
      "2026-12-04T00:00:00Z",
      "private/other-class",
    ],
  ]) {
    await client.query(
      "INSERT INTO files (id, class_id, uploaded_by, name, kind, status, created_at, storage_path) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      row,
    );
  }
});

afterAll(async () => {
  await client.close();
});

it("queries only the signed-in user's files in the requested class", async () => {
  const session = vi.fn(async () => ({ id: userId }));
  const membership = vi.fn(async () => "student");
  const response = await GET(
    new Request(`http://localhost/api/classes/${classId}/files`),
    { params: Promise.resolve({ id: classId }) },
    { session, membership },
  );

  expect(response.status).toBe(200);
  expect(membership).toHaveBeenCalledExactlyOnceWith(userId, classId);
  const body = await response.json();
  expect(body).toEqual([
    {
      id: newerId,
      name: "newer.pdf",
      kind: "past_exam",
      status: "pending",
      createdAt: "2026-12-02T00:00:00.000Z",
    },
    {
      id: olderId,
      name: "older.pdf",
      kind: "notes",
      status: "ready",
      createdAt: "2026-12-01T00:00:00.000Z",
    },
  ]);
  expect(JSON.stringify(body)).not.toContain("storagePath");
  expect(JSON.stringify(body)).not.toContain("private/");
});
