import { and, eq } from "drizzle-orm";

import { requireUser, UnauthorizedError } from "@/server/auth";
import { getDb } from "@/server/db";
import { files } from "@/server/db/schema";
import { inngest } from "@/server/inngest/client";
import { ForbiddenError, requireMember } from "@/server/membership";

type User = { id: string };
type OwnedFile = Pick<typeof files.$inferSelect, "id" | "status">;
type FailedOwnedFile = { id: string };

async function findOwnedFile(input: {
  fileId: string;
  classId: string;
  userId: string;
}): Promise<OwnedFile | null> {
  const [file] = await getDb()
    .select({ id: files.id, status: files.status })
    .from(files)
    .where(
      and(
        eq(files.id, input.fileId),
        eq(files.classId, input.classId),
        eq(files.uploadedBy, input.userId),
      ),
    )
    .limit(1);
  return file ?? null;
}

async function findFailedOwnedFile(input: {
  fileId: string;
  classId: string;
  userId: string;
}): Promise<FailedOwnedFile | null> {
  const [file] = await getDb()
    .select({ id: files.id })
    .from(files)
    .where(
      and(
        eq(files.id, input.fileId),
        eq(files.classId, input.classId),
        eq(files.uploadedBy, input.userId),
        eq(files.status, "failed"),
      ),
    )
    .limit(1);
  return file ?? null;
}

async function setFailedFilePending(input: {
  fileId: string;
  classId: string;
  userId: string;
}): Promise<boolean> {
  const [file] = await getDb()
    .update(files)
    .set({ status: "pending" })
    .where(
      and(
        eq(files.id, input.fileId),
        eq(files.classId, input.classId),
        eq(files.uploadedBy, input.userId),
        eq(files.status, "failed"),
      ),
    )
    .returning({ id: files.id });
  return file !== undefined;
}

type RetryFileDependencies = {
  session?: (request: Request) => Promise<User | null>;
  membership?: (userId: string, classId: string) => Promise<unknown>;
  files?: {
    findOwnedFile(input: {
      fileId: string;
      classId: string;
      userId: string;
    }): Promise<OwnedFile | null>;
    findFailedOwnedFile(input: {
      fileId: string;
      classId: string;
      userId: string;
    }): Promise<FailedOwnedFile | null>;
    setFailedFilePending(input: {
      fileId: string;
      classId: string;
      userId: string;
    }): Promise<boolean>;
  };
  eventSender?: {
    send(
      name: "file/ingest.requested",
      data: { fileId: string },
    ): Promise<unknown>;
  };
};

/** Dependencies are passed in so route behavior can be exercised with fakes. */
function createRetryFileHandler(deps: RetryFileDependencies) {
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

    const input = { fileId, classId, userId: user.id };
    let file: OwnedFile | null;
    try {
      file = await (deps.files?.findOwnedFile ?? findOwnedFile)(input);
    } catch {
      return Response.json({ error: "Could not find file" }, { status: 503 });
    }
    if (!file)
      return Response.json({ error: "File not found" }, { status: 404 });
    if (file.status !== "failed")
      return Response.json(
        { error: `File cannot be retried while its status is ${file.status}` },
        { status: 409 },
      );

    try {
      const failedFile = await (
        deps.files?.findFailedOwnedFile ?? findFailedOwnedFile
      )(input);
      if (!failedFile)
        return Response.json(
          { error: "File cannot be retried because its status changed" },
          { status: 409 },
        );

      const updated = await (
        deps.files?.setFailedFilePending ?? setFailedFilePending
      )(input);
      if (!updated)
        return Response.json(
          { error: "File cannot be retried because its status changed" },
          { status: 409 },
        );
    } catch {
      return Response.json({ error: "Could not retry file" }, { status: 503 });
    }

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

/** Optional dependencies let tests use fakes; normal requests use production adapters. */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; fileId: string }> },
  deps: RetryFileDependencies = {},
): Promise<Response> {
  return createRetryFileHandler(deps)(request, context);
}
