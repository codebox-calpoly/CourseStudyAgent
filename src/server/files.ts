import "server-only";

import { and, eq, or } from "drizzle-orm";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { getDb } from "./db";
import { files, memberships } from "./db/schema";

type Database = ReturnType<typeof getDb>;

/** The file is missing or is not visible to the requesting user. */
export class FileNotFoundError extends Error {
  constructor() {
    super("File not found");
    this.name = "FileNotFoundError";
  }
}

/** Delete a class file and then remove its stored object from Supabase Storage. */
export async function deleteFile(
  db: Database,
  storage: Pick<SupabaseClient, "storage">,
  userId: string,
  classId: string,
  fileId: string,
): Promise<void> {
  const storagePath = await db.transaction(async (tx) => {
    const [file] = await tx
      .select({ storagePath: files.storagePath })
      .from(files)
      .leftJoin(
        memberships,
        and(
          eq(memberships.classId, files.classId),
          eq(memberships.userId, userId),
        ),
      )
      .where(
        and(
          eq(files.id, fileId),
          eq(files.classId, classId),
          or(eq(files.uploadedBy, userId), eq(memberships.role, "professor")),
        ),
      )
      .limit(1);

    if (!file) throw new FileNotFoundError();

    const [deletedFile] = await tx
      .delete(files)
      .where(and(eq(files.id, fileId), eq(files.classId, classId)))
      .returning({ storagePath: files.storagePath });

    if (!deletedFile) throw new FileNotFoundError();
    return deletedFile.storagePath;
  });

  try {
    const { error } = await storage.storage
      .from("course-files")
      .remove([storagePath]);
    if (error) throw error;
  } catch (error) {
    console.warn("deleteFile: could not remove stored file", {
      storagePath,
      error,
    });
  }
}
