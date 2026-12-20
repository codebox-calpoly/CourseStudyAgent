import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { authUsers } from "drizzle-orm/supabase";
import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SupabaseClient } from "@supabase/supabase-js";

import { deleteFile } from "./files";
import { getDb } from "./db";
import { chunks, classes, files, users } from "./db/schema";
import { EMBEDDING_DIMENSIONS } from "../lib/aiConfig";

function hasLocalDatabase() {
  try {
    const url = new URL(process.env.DATABASE_URL ?? "");
    return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

it.skipIf(!hasLocalDatabase())(
  "removes chunks when a file is deleted from the local database",
  async () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "test-api-key");
    vi.stubEnv("AUTH_SECRET", "test-auth-secret");
    const db = getDb();
    const userId = randomUUID();
    const storage = {
      storage: {
        from: vi.fn(() => ({ remove: vi.fn(async () => ({ error: null })) })),
      },
    } as unknown as Pick<SupabaseClient, "storage">;
    let classId: string | undefined;

    try {
      await db.insert(authUsers).values({ id: userId });
      await db.insert(users).values({ id: userId }).onConflictDoNothing();
      const [course] = await db
        .insert(classes)
        .values({
          course: `delete-file-${randomUUID()}`,
          term: "Fall 2026",
          section: "001",
          professor: "Delete File Integration Test",
        })
        .returning();
      classId = course.id;
      const [file] = await db
        .insert(files)
        .values({
          classId,
          uploadedBy: userId,
          name: "delete-me.txt",
          storagePath: `integration/${randomUUID()}`,
        })
        .returning();
      await db.insert(chunks).values({
        fileId: file.id,
        classId,
        content: "A chunk that should cascade away.",
        embedding: Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0),
      });

      await deleteFile(db, storage, userId, classId, file.id);

      await expect(
        db.select().from(chunks).where(eq(chunks.fileId, file.id)),
      ).resolves.toEqual([]);
    } finally {
      if (classId) await db.delete(classes).where(eq(classes.id, classId));
      await db.delete(authUsers).where(eq(authUsers.id, userId));
      await db.$client.end({ timeout: 5 });
    }
  },
);
