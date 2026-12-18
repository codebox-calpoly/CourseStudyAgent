import { randomUUID } from "node:crypto";

import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
vi.mock("server-only", () => ({}));
import type { SupabaseClient } from "@supabase/supabase-js";

import { deleteFile, FileNotFoundError } from "./files";
import { createHistoryHandlers } from "./history/handlers";
import type { getDb } from "./db";

const client = new PGlite();
const db = drizzle(client);
const uploaderId = randomUUID();
const professorId = randomUUID();
const classmateId = randomUUID();
const classId = randomUUID();
const otherClassId = randomUUID();
const fileId = randomUUID();
const path = `integration/${fileId}`;
const storage = {
  storage: {
    from: vi.fn(() => ({ remove: vi.fn(async () => ({ error: null })) })),
  },
} as unknown as Pick<SupabaseClient, "storage">;

const functionDb = db as unknown as ReturnType<typeof getDb>;

beforeAll(async () => {
  await client.exec(`
    CREATE TABLE files (
      id uuid PRIMARY KEY,
      class_id uuid NOT NULL,
      uploaded_by uuid NOT NULL,
      storage_path text NOT NULL,
      name text NOT NULL DEFAULT 'lecture-notes.pdf',
      kind text NOT NULL DEFAULT 'notes',
      taught_on date,
      created_at timestamptz NOT NULL DEFAULT now(),
      professor_released boolean NOT NULL DEFAULT false,
      UNIQUE (id, class_id)
    );
    CREATE TABLE memberships (
      user_id uuid NOT NULL,
      class_id uuid NOT NULL,
      role text NOT NULL,
      UNIQUE (user_id, class_id)
    );
    CREATE TABLE chunks (
      id uuid PRIMARY KEY,
      file_id uuid NOT NULL,
      class_id uuid NOT NULL,
      UNIQUE (id, class_id),
      FOREIGN KEY (file_id, class_id)
        REFERENCES files (id, class_id) ON DELETE CASCADE
    );
    CREATE TABLE conversations (
      id uuid PRIMARY KEY,
      created_at timestamptz NOT NULL DEFAULT now(),
      class_id uuid NOT NULL,
      user_id uuid NOT NULL,
      UNIQUE (id, class_id)
    );
    CREATE TABLE messages (
      id uuid PRIMARY KEY,
      created_at timestamptz NOT NULL DEFAULT now(),
      conversation_id uuid NOT NULL,
      class_id uuid NOT NULL,
      role text NOT NULL,
      content text NOT NULL,
      UNIQUE (id, class_id),
      FOREIGN KEY (conversation_id, class_id)
        REFERENCES conversations (id, class_id) ON DELETE CASCADE
    );
    CREATE TABLE message_citations (
      id uuid PRIMARY KEY,
      message_id uuid NOT NULL,
      chunk_id uuid NOT NULL,
      class_id uuid NOT NULL,
      citation_number integer NOT NULL,
      FOREIGN KEY (message_id, class_id)
        REFERENCES messages (id, class_id) ON DELETE CASCADE,
      FOREIGN KEY (chunk_id, class_id)
        REFERENCES chunks (id, class_id) ON DELETE CASCADE
    );
  `);
});

beforeEach(async () => {
  vi.clearAllMocks();
  await client.exec(
    "TRUNCATE message_citations, messages, conversations, chunks, memberships, files",
  );
  await client.query(
    "INSERT INTO files (id, class_id, uploaded_by, storage_path) VALUES ($1, $2, $3, $4)",
    [fileId, classId, uploaderId, path],
  );
});

afterAll(async () => {
  await client.close();
});

describe("deleteFile", () => {
  it("allows the uploader to delete their file", async () => {
    await expect(
      deleteFile(functionDb, storage, uploaderId, classId, fileId),
    ).resolves.toBeUndefined();
    await expect(
      client.query("SELECT id FROM files WHERE id = $1", [fileId]),
    ).resolves.toMatchObject({ rows: [] });
  });

  it("allows a professor in the file's class to delete it", async () => {
    await client.query(
      "INSERT INTO memberships (user_id, class_id, role) VALUES ($1, $2, 'professor')",
      [professorId, classId],
    );

    await expect(
      deleteFile(functionDb, storage, professorId, classId, fileId),
    ).resolves.toBeUndefined();
    await expect(
      client.query("SELECT id FROM files WHERE id = $1", [fileId]),
    ).resolves.toMatchObject({ rows: [] });
  });

  it("returns not found when a classmate tries to delete the file", async () => {
    await client.query(
      "INSERT INTO memberships (user_id, class_id, role) VALUES ($1, $2, 'student')",
      [classmateId, classId],
    );

    await expect(
      deleteFile(functionDb, storage, classmateId, classId, fileId),
    ).rejects.toBeInstanceOf(FileNotFoundError);
    await expect(
      client.query("SELECT id FROM files WHERE id = $1", [fileId]),
    ).resolves.toMatchObject({ rows: [{ id: fileId }] });
  });

  it("returns not found when the user's professor role is in another class", async () => {
    await client.query(
      "INSERT INTO memberships (user_id, class_id, role) VALUES ($1, $2, 'professor')",
      [professorId, otherClassId],
    );

    await expect(
      deleteFile(functionDb, storage, professorId, classId, fileId),
    ).rejects.toBeInstanceOf(FileNotFoundError);
    await expect(
      client.query("SELECT id FROM files WHERE id = $1", [fileId]),
    ).resolves.toMatchObject({ rows: [{ id: fileId }] });
  });

  it("reports success and logs the storage path if object removal fails", async () => {
    const storageError = new Error("storage unavailable");
    const remove = vi.fn(async () => ({ error: storageError }));
    const failingStorage = {
      storage: { from: vi.fn(() => ({ remove })) },
    } as unknown as Pick<SupabaseClient, "storage">;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(
      deleteFile(functionDb, failingStorage, uploaderId, classId, fileId),
    ).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      "deleteFile: could not remove stored file",
      { storagePath: path, error: storageError },
    );
    await expect(
      client.query("SELECT id FROM files WHERE id = $1", [fileId]),
    ).resolves.toMatchObject({ rows: [] });
  });

  it("keeps past answer text and omits its citation from history after file deletion", async () => {
    const conversationId = randomUUID();
    const answerId = randomUUID();
    const chunkId = randomUUID();
    const citationId = randomUUID();
    const answerText = "Recursion needs a base case. [1]";

    await client.query(
      "INSERT INTO conversations (id, class_id, user_id) VALUES ($1, $2, $3)",
      [conversationId, classId, uploaderId],
    );
    await client.query(
      "INSERT INTO messages (id, conversation_id, class_id, role, content) VALUES ($1, $2, $3, 'assistant', $4)",
      [answerId, conversationId, classId, answerText],
    );
    await client.query(
      "INSERT INTO chunks (id, file_id, class_id) VALUES ($1, $2, $3)",
      [chunkId, fileId, classId],
    );
    await client.query(
      "INSERT INTO message_citations (id, message_id, chunk_id, class_id, citation_number) VALUES ($1, $2, $3, $4, 1)",
      [citationId, answerId, chunkId, classId],
    );

    await deleteFile(functionDb, storage, uploaderId, classId, fileId);

    const handlers = createHistoryHandlers(
      {
        requireUser: async () => ({ id: uploaderId }),
        requireMember: async () => ({ role: "student" }),
      },
      db,
    );
    const response = await handlers.messages(
      new Request("http://localhost/history"),
      { params: Promise.resolve({ conversationId }) },
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual([
      expect.objectContaining({
        messageId: answerId,
        role: "assistant",
        content: answerText,
        citations: [],
      }),
    ]);
    await expect(
      client.query("SELECT id FROM message_citations WHERE id = $1", [
        citationId,
      ]),
    ).resolves.toMatchObject({ rows: [] });
  });
});
