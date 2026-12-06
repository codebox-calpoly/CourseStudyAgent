import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { authUsers } from "drizzle-orm/supabase";
import { expect, it, vi } from "vitest";

import { getDb } from "@/server/db";
import { classes, files, users } from "@/server/db/schema";

import { createPendingFile, createUploadHandler } from "./route";

vi.mock("server-only", () => ({}));

function hasLocalDatabase() {
  try {
    const url = new URL(process.env.DATABASE_URL ?? "");
    return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

it.skipIf(!hasLocalDatabase())(
  "creates a pending file row for a valid upload request",
  async () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "test-api-key");
    vi.stubEnv("AUTH_SECRET", "test-auth-secret");

    const db = getDb();
    const userId = randomUUID();
    const classId = randomUUID();
    const uploadUrl = "https://storage.example.test/signed-upload";
    let fileId: string | undefined;

    try {
      await db.insert(authUsers).values({ id: userId });
      await db.insert(users).values({ id: userId }).onConflictDoNothing();
      await db.insert(classes).values({
        id: classId,
        course: `upload-${randomUUID()}`,
        term: "Fall 2026",
        section: "001",
        professor: "Integration Test",
      });

      const post = createUploadHandler({
        requireUser: async () => ({ id: userId }),
        isMember: async () => true,
        createPendingFile,
        createSignedUploadUrl: async (path) => {
          expect(path).toMatch(new RegExp(`^${classId}/${userId}/`));
          return uploadUrl;
        },
      });
      const request = new Request(
        `http://localhost/api/classes/${classId}/uploads`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: "lecture.pdf",
            type: "application/pdf",
            size: 1024,
          }),
        },
      );

      const response = await post(request, {
        params: Promise.resolve({ id: classId }),
      });
      const body = (await response.json()) as {
        fileId: string;
        uploadUrl: string;
      };
      fileId = body.fileId;
      const storagePath = `${classId}/${userId}/${fileId}`;
      const [storedFile] = await db
        .select()
        .from(files)
        .where(eq(files.id, fileId));

      expect(response.status).toBe(201);
      expect(body).toEqual({ fileId, uploadUrl });
      expect(storedFile).toMatchObject({
        id: fileId,
        classId,
        uploadedBy: userId,
        name: "lecture.pdf",
        storagePath,
        status: "pending",
      });
    } finally {
      if (fileId) await db.delete(files).where(eq(files.id, fileId));
      await db.delete(classes).where(eq(classes.id, classId));
      await db.delete(users).where(eq(users.id, userId));
      await db.delete(authUsers).where(eq(authUsers.id, userId));
      await db.$client.end({ timeout: 5 });
      vi.unstubAllEnvs();
    }
  },
);
