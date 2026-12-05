import "server-only";
import { requireUser, UnauthorizedError } from "../auth";
import { getDb } from "../db";
import { ForbiddenError, requireMember } from "../membership";
import { ChatHttpError } from "../chat/handler";
import { createHistoryHandlers } from "./handlers";

// Auth/configuration/database access happens per request, never during next build.
export function createProductionHistoryHandlers() {
  async function handlers() {
    const user = await requireUser();
    const db = getDb();
    return createHistoryHandlers(
      {
        requireUser: async () => user,
        requireMember: (userId, classId) =>
          historyMembership(db, userId, classId),
      },
      db,
    );
  }
  const failure = (error: unknown) =>
    Response.json(
      {
        error:
          error instanceof UnauthorizedError
            ? "Sign in required"
            : "Could not load conversation history",
      },
      { status: error instanceof UnauthorizedError ? 401 : 503 },
    );
  return {
    async conversations(
      request: Request,
      context: { params: Promise<{ id: string }> },
    ) {
      try {
        return await (await handlers()).conversations(request, context);
      } catch (error) {
        return failure(error);
      }
    },
    async messages(
      request: Request,
      context: { params: Promise<{ conversationId: string }> },
    ) {
      try {
        return await (await handlers()).messages(request, context);
      } catch (error) {
        return failure(error);
      }
    },
  };
}

/** Translate only the known membership error; preserve unexpected failures. */
export async function historyMembership(
  db: ReturnType<typeof getDb>,
  userId: string,
  classId: string,
) {
  try {
    return await requireMember(db, userId, classId);
  } catch (error) {
    if (error instanceof ForbiddenError)
      throw new ChatHttpError(403, error.message);
    throw error;
  }
}
