import { and, eq } from "drizzle-orm";

import { MAX_FILE_SIZE_BYTES } from "@/lib/validateUpload";
import { requireUser, UnauthorizedError } from "@/server/auth";
import { getDb } from "@/server/db";
import { files } from "@/server/db/schema";
import { inngest } from "@/server/inngest/client";
import { ForbiddenError, requireMember } from "@/server/membership";

type User = { id: string };
type PendingOwnedFile = { id: string; storagePath: string };

async function findPendingOwnedFile(input: {
  fileId: string;
  classId: string;
  userId: string;
}): Promise<PendingOwnedFile | null> {
  const [file] = await getDb()
    .select({ id: files.id, storagePath: files.storagePath })
    .from(files)
    .where(
      and(
        eq(files.id, input.fileId),
        eq(files.classId, input.classId),
        eq(files.uploadedBy, input.userId),
        eq(files.status, "pending"),
      ),
    )
    .limit(1);
  return file ?? null;
}

/** Dependencies are passed in so route behavior can be exercised with fakes. */
type CompleteUploadDependencies = {
  /** Resolves the signed-in user from the request session, or null if signed out. */
  session?: (request: Request) => Promise<User | null>;
  membership?: (userId: string, classId: string) => Promise<unknown>;
  files?: {
    findPendingOwnedFile(input: {
      fileId: string;
      classId: string;
      userId: string;
    }): Promise<PendingOwnedFile | null>;
  };
  // TODO(#43): Wire getObjectSize, scoped to the course-files bucket.
  storage?: {
    /** Returns the storage-reported byte size, or null when the object is absent. */
    getObjectSize(storagePath: string): Promise<number | null>;
  };
  eventSender?: {
    send(
      name: "file/ingest.requested",
      data: { fileId: string },
    ): Promise<unknown>;
  };
};

/**
 * Build the completion endpoint around session, membership, database, storage,
 * and event adapters. Keep the ownership and pending predicates in the file
 * lookup so a missing, foreign, or already-processed file has the same 404.
 */
function createCompleteUploadHandler(deps: CompleteUploadDependencies) {
  return async function POST(
    request: Request,
    context: { params: Promise<{ id: string; fileId: string }> },
  ): Promise<Response> {
    let user: User;
    try {
      const sessionUser = await (deps.session?.(request) ?? requireUser());
      if (!sessionUser) throw new UnauthorizedError();
      user = sessionUser;
    } catch (error) {
      if (error instanceof UnauthorizedError)
        return Response.json({ error: "Sign in required" }, { status: 401 });
      return Response.json(
        { error: "Could not verify session" },
        { status: 503 },
      );
    }

    const { id: classId, fileId } = await context.params;

    try {
      await (deps.membership?.(user.id, classId) ??
        requireMember(getDb(), user.id, classId));
    } catch (error) {
      if (error instanceof ForbiddenError)
        return Response.json(
          { error: "Class membership required" },
          { status: 403 },
        );
      return Response.json(
        { error: "Could not verify class membership" },
        { status: 503 },
      );
    }

    let file: PendingOwnedFile | null;
    try {
      file = await (deps.files?.findPendingOwnedFile ?? findPendingOwnedFile)({
        fileId,
        classId,
        userId: user.id,
      });
    } catch {
      return Response.json({ error: "Could not find upload" }, { status: 503 });
    }
    if (!file)
      return Response.json({ error: "File not found" }, { status: 404 });

    // TODO(#43): Remove this setup fallback after production storage is wired.
    if (!deps.storage)
      return Response.json(
        { error: "Upload completion is not configured" },
        { status: 503 },
      );

    let sizeBytes: number | null;
    try {
      sizeBytes = await deps.storage.getObjectSize(file.storagePath);
    } catch {
      return Response.json(
        { error: "Could not verify uploaded file" },
        { status: 503 },
      );
    }
    if (sizeBytes === null)
      return Response.json(
        { error: "Uploaded file not found" },
        { status: 400 },
      );
    if (sizeBytes > MAX_FILE_SIZE_BYTES)
      return Response.json(
        { error: "Uploaded file exceeds the 25 MB limit" },
        { status: 400 },
      );

    try {
      await (deps.eventSender?.send("file/ingest.requested", { fileId }) ??
        inngest.send({ name: "file/ingest.requested", data: { fileId } }));
    } catch {
      return Response.json(
        { error: "Could not start file processing" },
        { status: 503 },
      );
    }

    return new Response(null, { status: 202 });
  };
}

/**
 * The storage adapter is being added separately. The optional third argument
 * keeps this route's behavior directly testable with fakes while allowing
 * Next.js to call it with its normal two arguments.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; fileId: string }> },
  // TODO(#43): Supply the production storage adapter by default.
  deps: CompleteUploadDependencies = {},
): Promise<Response> {
  return createCompleteUploadHandler(deps)(request, context);
}
