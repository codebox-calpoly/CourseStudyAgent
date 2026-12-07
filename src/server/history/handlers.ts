import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import { getDb } from "../db";
import {
  chunks,
  conversations,
  files,
  messageCitations,
  messages,
} from "../db/schema";
import { ChatHttpError } from "../chat/handler";
import { presentCitation } from "../chat/citations";

type HistoryDependencies = {
  requireUser: (request: Request) => Promise<{ id: string } | null>;
  /** Adapter for #65: map ForbiddenError to ChatHttpError(403). */
  requireMember: (userId: string, classId: string) => Promise<unknown>;
};
type Database = Pick<PgDatabase<PgQueryResultHKT>, "select">;
const responseError = (error: unknown) =>
  error instanceof ChatHttpError
    ? Response.json({ error: error.message }, { status: error.status })
    : Response.json(
        { error: "Could not load conversation history" },
        { status: 503 },
      );

/** Compose with the real #41/#65 adapters when they merge; no fake production auth. */
export function createHistoryHandlers(
  deps: HistoryDependencies,
  db: Database = getDb(),
) {
  async function requireUser(request: Request) {
    const user = await deps.requireUser(request);
    if (!user) throw new ChatHttpError(401, "Sign in required");
    return user;
  }
  return {
    async conversations(
      request: Request,
      context: { params: Promise<{ id: string }> },
    ) {
      try {
        const user = await requireUser(request);
        const { id } = await context.params;
        if (!z.uuid().safeParse(id).success)
          throw new ChatHttpError(400, "Invalid class ID");
        await deps.requireMember(user.id, id);
        const owned = await db
          .select({ id: conversations.id, createdAt: conversations.createdAt })
          .from(conversations)
          .where(
            and(
              eq(conversations.userId, user.id),
              eq(conversations.classId, id),
            ),
          )
          .orderBy(desc(conversations.createdAt), desc(conversations.id));
        if (!owned.length) return Response.json([]);
        const questions = await db
          .select({
            conversationId: messages.conversationId,
            content: messages.content,
          })
          .from(messages)
          .where(
            and(
              inArray(
                messages.conversationId,
                owned.map((row) => row.id),
              ),
              eq(messages.role, "user"),
            ),
          )
          .orderBy(asc(messages.createdAt), asc(messages.id));
        const previews = new Map<string, string>();
        for (const question of questions)
          if (!previews.has(question.conversationId))
            previews.set(
              question.conversationId,
              Array.from(question.content).slice(0, 80).join(""),
            );
        return Response.json(
          owned.map((row) => ({ ...row, preview: previews.get(row.id) ?? "" })),
        );
      } catch (error) {
        return responseError(error);
      }
    },
    async messages(
      request: Request,
      context: { params: Promise<{ conversationId: string }> },
    ) {
      try {
        const user = await requireUser(request);
        const { conversationId } = await context.params;
        if (!z.uuid().safeParse(conversationId).success)
          throw new ChatHttpError(404, "Conversation not found");
        // Filter ownership in the query before any membership lookup to avoid leaking existence.
        const [owned] = await db
          .select({ id: conversations.id, classId: conversations.classId })
          .from(conversations)
          .where(
            and(
              eq(conversations.id, conversationId),
              eq(conversations.userId, user.id),
            ),
          )
          .limit(1);
        if (!owned) throw new ChatHttpError(404, "Conversation not found");
        await deps.requireMember(user.id, owned.classId);
        const rows = await db
          .select({
            id: messages.id,
            role: messages.role,
            content: messages.content,
            createdAt: messages.createdAt,
          })
          .from(messages)
          .where(eq(messages.conversationId, owned.id))
          .orderBy(asc(messages.createdAt), asc(messages.id));
        if (!rows.length) return Response.json([]);
        const sources = await db
          .select({
            messageId: messageCitations.messageId,
            number: messageCitations.citationNumber,
            fileName: files.name,
            uploadedBy: files.uploadedBy,
            professorReleased: files.professorReleased,
            kind: files.kind,
            taughtOn: files.taughtOn,
            createdAt: files.createdAt,
          })
          .from(messageCitations)
          .innerJoin(chunks, eq(chunks.id, messageCitations.chunkId))
          .innerJoin(files, eq(files.id, chunks.fileId))
          .where(
            inArray(
              messageCitations.messageId,
              rows.map((row) => row.id),
            ),
          )
          .orderBy(asc(messageCitations.citationNumber));
        return Response.json(
          rows.map((row) => ({
            messageId: row.id,
            role: row.role,
            content: row.content,
            createdAt: row.createdAt,
            citations: sources
              .filter((source) => source.messageId === row.id)
              .map((source) =>
                presentCitation(
                  { ...source, date: source.taughtOn ?? source.createdAt },
                  user.id,
                ),
              ),
          })),
        );
      } catch (error) {
        return responseError(error);
      }
    },
  };
}
