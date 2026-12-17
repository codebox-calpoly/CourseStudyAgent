import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createMessageStore, type ChatDatabase } from "./store";
import { createProductionChatHandler } from "./production";
import type { ChatDependencies } from "./types";

const client = new PGlite();
const dialect = new PgDialect();
const classId = randomUUID(),
  userId = randomUUID(),
  chunkId = randomUUID(),
  foreignChunkId = randomUUID(),
  fileId = randomUUID();
const db: ChatDatabase = {
  transaction: (work) =>
    client.transaction((tx) =>
      work({
        execute: async <T extends Record<string, unknown>>(statement: SQL) => {
          const { sql, params } = dialect.sqlToQuery(statement);
          const result = await tx.query<T>(sql, params);
          return result.rows;
        },
      }),
    ),
};
const store = createMessageStore(db);
beforeAll(async () => {
  // Relevant columns and constraints from #47's final migration, not the old draft.
  await client.exec(`
    CREATE TABLE conversations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), class_id uuid NOT NULL, user_id uuid NOT NULL, UNIQUE(id,class_id));
    CREATE TABLE messages (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), created_at timestamptz DEFAULT now(), conversation_id uuid NOT NULL, class_id uuid NOT NULL, role text, content text, idempotency_key text, UNIQUE(conversation_id,idempotency_key), UNIQUE(id,class_id), FOREIGN KEY(conversation_id,class_id) REFERENCES conversations(id,class_id));
    CREATE TABLE files (id uuid PRIMARY KEY, name text, kind text, taught_on date, created_at timestamptz DEFAULT now(), uploaded_by uuid, professor_released boolean);
    CREATE TABLE chunks (id uuid PRIMARY KEY, file_id uuid REFERENCES files(id), class_id uuid NOT NULL, UNIQUE(id,class_id));
    CREATE TABLE prerequisites (class_id uuid NOT NULL, prerequisite_class_id uuid NOT NULL);
    CREATE TABLE message_citations (message_id uuid NOT NULL, chunk_id uuid NOT NULL REFERENCES chunks(id), class_id uuid NOT NULL, citation_number integer, UNIQUE(message_id,citation_number), FOREIGN KEY(message_id,class_id) REFERENCES messages(id,class_id));
  `);
  // Exercise the actual scope trigger from the generated migration.
  const migration = readFileSync(
    "supabase/migrations/20261207064025_jazzy_secret_warriors.sql",
    "utf8",
  );
  for (const statement of migration.split("--> statement-breakpoint")) {
    if (
      statement.includes("CREATE FUNCTION public.validate_citation_scope()") ||
      statement.includes("CREATE TRIGGER validate_citation_scope")
    ) {
      await client.exec(statement);
    }
  }
  await client.query(
    "INSERT INTO files VALUES ($1,'private.pdf','notes','2026-11-01',now(),$2,false)",
    [fileId, randomUUID()],
  );
  await client.query("INSERT INTO chunks VALUES ($1,$2,$3),($4,$2,$5)", [
    chunkId,
    fileId,
    classId,
    foreignChunkId,
    randomUUID(),
  ]);
});
beforeEach(async () => {
  await client.exec("TRUNCATE message_citations, messages, conversations");
});
afterAll(async () => {
  await client.close();
});
const input = {
  userId,
  classId,
  message: "Explain recursion",
  idempotencyKey: "once",
};
const answer = {
  text: "Concept [1]",
  citations: [
    { number: 1, chunkId, label: "a classmate's notes", date: "2026-11-01" },
  ],
};

it("saves and replays against the required class-id constraints", async () => {
  const respond = vi.fn(async () => answer);
  const [first, second] = await Promise.all([
    store(input, respond),
    store(input, respond),
  ]);
  expect(first).toEqual(second);
  expect(respond).toHaveBeenCalledTimes(1);
  expect((await client.query("SELECT class_id FROM messages")).rows).toEqual([
    { class_id: classId },
    { class_id: classId },
  ]);
  expect(
    (await client.query("SELECT class_id FROM message_citations")).rows,
  ).toEqual([{ class_id: classId }]);
});
it("rolls back the answer and student message when a citation belongs to another class", async () => {
  await expect(
    store(input, async () => ({
      ...answer,
      citations: [{ ...answer.citations[0], chunkId: foreignChunkId }],
    })),
  ).rejects.toThrow();
  expect((await client.query("SELECT * FROM messages")).rows).toEqual([]);
  expect((await client.query("SELECT * FROM conversations")).rows).toEqual([]);
});
it("delivers SSE and stores both messages and private citations with fake auth/model adapters", async () => {
  const deps: ChatDependencies = {
    requireUser: async () => ({ id: userId }),
    isMember: async () => true,
    checkRateLimit: () => true,
    getClassScope: async () => [classId],
    classify: async () => "answer",
    retrieve: async () => [
      {
        id: chunkId,
        text: "Private unique material",
        fileId,
        fileName: "private.pdf",
        uploadedBy: "classmate",
        professorReleased: false,
        kind: "notes",
        date: new Date("2026-11-01"),
        similarity: 0.9,
      },
    ],
    answer: async () => ({
      text: "Concept [1]",
      inputTokens: 1,
      outputTokens: 1,
    }),
    saveMessage: store,
    logUsage: vi.fn(),
    detectSignal: async () => null,
    primaryModel: "fake/primary",
    backupModel: "fake/backup",
    estimateCost: () => null,
  };
  const response = await createProductionChatHandler(deps)(
    new Request("http://localhost/chat", {
      method: "POST",
      body: JSON.stringify({
        message: input.message,
        idempotencyKey: input.idempotencyKey,
      }),
    }),
    { params: Promise.resolve({ id: classId }) },
  );
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(text).toContain("a classmate's notes");
  expect(text).toContain("2026-11-01");
  expect(text).not.toContain("private.pdf");
  expect((await client.query("SELECT * FROM messages")).rows).toHaveLength(2);
  expect(
    (await client.query("SELECT * FROM message_citations")).rows,
  ).toHaveLength(1);
});
