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
    CREATE TABLE message_citations (
      id uuid PRIMARY KEY,
      chunk_id uuid NOT NULL,
      class_id uuid NOT NULL,
      FOREIGN KEY (chunk_id, class_id)
        REFERENCES chunks (id, class_id) ON DELETE CASCADE
    );
  `);
});

beforeEach(async () => {
  vi.clearAllMocks();
  await client.exec("TRUNCATE message_citations, chunks, memberships, files");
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
});
