import { and, desc, eq } from "drizzle-orm";

import { requireUser, UnauthorizedError } from "@/server/auth";
import { getDb } from "@/server/db";
import { files } from "@/server/db/schema";
import { ForbiddenError, requireMember } from "@/server/membership";

type FileSummary = Pick<
  typeof files.$inferSelect,
  "id" | "name" | "kind" | "status" | "createdAt"
>;

type Dependencies = {
  session?: (request: Request) => Promise<{ id: string } | null>;
  membership?: (userId: string, classId: string) => Promise<unknown>;
  database?: {
    listOwnFiles(input: {
      userId: string;
      classId: string;
    }): Promise<FileSummary[]>;
  };
};

async function listOwnFiles({
  userId,
  classId,
}: {
  userId: string;
  classId: string;
}): Promise<FileSummary[]> {
  return getDb()
    .select({
      id: files.id,
      name: files.name,
      kind: files.kind,
      status: files.status,
      createdAt: files.createdAt,
    })
    .from(files)
    .where(and(eq(files.classId, classId), eq(files.uploadedBy, userId)))
    .orderBy(desc(files.createdAt), desc(files.id));
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
  deps: Dependencies = {},
): Promise<Response> {
  let user: { id: string };
  try {
    const signedInUser = await (deps.session?.(request) ?? requireUser());
    if (!signedInUser) throw new UnauthorizedError();
    user = signedInUser;
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof UnauthorizedError
            ? "Sign in required"
            : "Could not verify session",
      },
      { status: error instanceof UnauthorizedError ? 401 : 503 },
    );
  }

  const { id: classId } = await context.params;
  try {
    await (deps.membership?.(user.id, classId) ??
      requireMember(getDb(), user.id, classId));
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof ForbiddenError
            ? "Class membership required"
            : "Could not verify class membership",
      },
      { status: error instanceof ForbiddenError ? 403 : 503 },
    );
  }

  try {
    const ownFiles = await (deps.database?.listOwnFiles ?? listOwnFiles)({
      userId: user.id,
      classId,
    });
    return Response.json(
      ownFiles.map(({ id, name, kind, status, createdAt }) => ({
        id,
        name,
        kind,
        status,
        createdAt,
      })),
    );
  } catch {
    return Response.json({ error: "Could not load files" }, { status: 503 });
  }
}
