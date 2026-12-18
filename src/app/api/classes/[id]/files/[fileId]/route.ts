import { z } from "zod";

import {
  createAuthClient,
  requireUser,
  UnauthorizedError,
} from "@/server/auth";
import { getDb } from "@/server/db";
import { deleteFile, FileNotFoundError } from "@/server/files";
import { createStorageClient } from "@/server/storage";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string; fileId: string }> },
) {
  try {
    const { id: classId, fileId } = await context.params;
    if (
      !z.uuid().safeParse(classId).success ||
      !z.uuid().safeParse(fileId).success
    )
      return Response.json({ error: "Invalid ID" }, { status: 400 });

    const supabase = await createAuthClient();
    const user = await requireUser(supabase);
    await deleteFile(getDb(), createStorageClient(), user.id, classId, fileId);

    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof UnauthorizedError)
      return Response.json({ error: "Sign in required" }, { status: 401 });
    if (error instanceof FileNotFoundError)
      return Response.json({ error: "File not found" }, { status: 404 });
    return Response.json({ error: "Could not delete file" }, { status: 503 });
  }
}
