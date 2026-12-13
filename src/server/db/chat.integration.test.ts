import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { authUsers } from "drizzle-orm/supabase";
import { expect, it, vi } from "vitest";

import { EMBEDDING_DIMENSIONS } from "../../lib/aiConfig";
import { getDb } from "./index";
import {
  chunks,
  classes,
  conversations,
  files,
  messageCitations,
  messages,
  prerequisites,
  users,
} from "./schema";

function hasLocalDatabase() {
  try {
    const url = new URL(process.env.DATABASE_URL ?? "");
    return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

it.skipIf(!hasLocalDatabase())(
  "enforces chat constraints, file status, and cascading deletion in PostgreSQL",
  async () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "test-api-key");
    vi.stubEnv("AUTH_SECRET", "test-auth-secret");
    const db = getDb();
    const rollback = new Error("Roll back chat integration fixtures.");

    try {
      await expect(
        db.transaction(async (tx) => {
          const userId = randomUUID();
          await tx.insert(authUsers).values({ id: userId });
          await tx.insert(users).values({ id: userId }).onConflictDoNothing();
          const [course] = await tx
            .insert(classes)
            .values({
              course: `chat-${randomUUID()}`,
              term: "Fall 2026",
              section: "001",
              professor: "Integration Test",
            })
            .returning();
          const [file] = await tx
            .insert(files)
            .values({
              classId: course.id,
              uploadedBy: userId,
              name: "lecture.txt",
              storagePath: `integration/${randomUUID()}`,
            })
            .returning();
          expect(file.status).toBe("pending");
          for (const status of ["ready", "failed"] as const) {
            const [updated] = await tx
              .update(files)
              .set({ status })
              .where(eq(files.id, file.id))
              .returning();
            expect(updated.status).toBe(status);
          }
          const [chunk] = await tx
            .insert(chunks)
            .values({
              fileId: file.id,
              classId: course.id,
              content: "Recursion requires a base case.",
              embedding: Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0),
            })
            .returning();
          const [conversation, otherConversation] = await tx
            .insert(conversations)
            .values([
              { classId: course.id, userId },
              { classId: course.id, userId },
            ])
            .returning();
          const question = {
            conversationId: conversation.id,
            classId: course.id,
            role: "user" as const,
            content: "Explain recursion.",
            idempotencyKey: "request-1",
          };
          await tx.insert(messages).values(question);
          await expect(
            tx.transaction((savepoint) =>
              savepoint.insert(messages).values(question),
            ),
          ).rejects.toMatchObject({ cause: { code: "23505" } });
          await tx
            .insert(messages)
            .values({ ...question, conversationId: otherConversation.id });
          const unkeyedMessages = await tx
            .insert(messages)
            .values([
              { ...question, idempotencyKey: null },
              { ...question, idempotencyKey: null },
            ])
            .returning();
          expect(unkeyedMessages).toHaveLength(2);
          const [answer] = await tx
            .insert(messages)
            .values({
              conversationId: conversation.id,
              classId: course.id,
              role: "assistant",
              content: "Recursion requires a base case. [1]",
            })
            .returning();
          const citationValues = {
            classId: course.id,
            messageId: answer.id,
            chunkId: chunk.id,
            citationNumber: 1,
          };
          const [citation] = await tx
            .insert(messageCitations)
            .values(citationValues)
            .returning();
          expect(citation).toMatchObject({
            messageId: answer.id,
            chunkId: chunk.id,
            citationNumber: 1,
          });

          const [secondChunk] = await tx
            .insert(chunks)
            .values({
              fileId: file.id,
              classId: course.id,
              content: "Each recursive call works toward the base case.",
              embedding: chunk.embedding,
            })
            .returning();
          await expect(
            tx.transaction((savepoint) =>
              savepoint.insert(messageCitations).values({
                ...citationValues,
                chunkId: secondChunk.id,
              }),
            ),
          ).rejects.toMatchObject({
            cause: {
              code: "23505",
              constraint_name:
                "message_citations_message_id_citation_number_unique",
            },
          });
          const [secondCitation] = await tx
            .insert(messageCitations)
            .values({
              ...citationValues,
              chunkId: secondChunk.id,
              citationNumber: 2,
            })
            .returning();
          expect(secondCitation.citationNumber).toBe(2);
          const [otherAnswer] = await tx
            .insert(messages)
            .values({ ...question, role: "assistant", idempotencyKey: null })
            .returning();
          const [otherCitation] = await tx
            .insert(messageCitations)
            .values({ ...citationValues, messageId: otherAnswer.id })
            .returning();
          expect(otherCitation.citationNumber).toBe(1);
          await expect(
            tx.transaction((savepoint) =>
              savepoint
                .update(messageCitations)
                .set({ citationNumber: 1 })
                .where(eq(messageCitations.id, secondCitation.id)),
            ),
          ).rejects.toMatchObject({ cause: { code: "23505" } });

          const [otherClass] = await tx
            .insert(classes)
            .values({
              course: `other-${randomUUID()}`,
              term: "Fall 2026",
              section: "001",
              professor: "Integration Test",
            })
            .returning();
          const [otherFile] = await tx
            .insert(files)
            .values({
              classId: otherClass.id,
              uploadedBy: userId,
              name: "other-lecture.txt",
              storagePath: `integration/${randomUUID()}`,
            })
            .returning();
          const [otherChunk] = await tx
            .insert(chunks)
            .values({
              fileId: otherFile.id,
              classId: otherClass.id,
              content: "Material from another class.",
              embedding: Array.from({ length: EMBEDDING_DIMENSIONS }, () => 0),
            })
            .returning();

          const [transitiveClass] = await tx
            .insert(classes)
            .values({
              course: `transitive-${randomUUID()}`,
              term: "Fall 2026",
              section: "001",
              professor: "Integration Test",
            })
            .returning();
          const [transitiveFile] = await tx
            .insert(files)
            .values({
              classId: transitiveClass.id,
              uploadedBy: userId,
              name: "transitive.txt",
              storagePath: `integration/${randomUUID()}`,
            })
            .returning();
          const [transitiveChunk] = await tx
            .insert(chunks)
            .values({
              fileId: transitiveFile.id,
              classId: transitiveClass.id,
              content: "Transitive material",
              embedding: chunk.embedding,
            })
            .returning();
          await tx.insert(prerequisites).values([
            { classId: course.id, prerequisiteClassId: otherClass.id },
            { classId: otherClass.id, prerequisiteClassId: transitiveClass.id },
          ]);
          const [prerequisiteCitation] = await tx
            .insert(messageCitations)
            .values({
              ...citationValues,
              chunkId: otherChunk.id,
              citationNumber: 4,
            })
            .returning();
          await tx
            .update(messageCitations)
            .set({ chunkId: otherChunk.id })
            .where(eq(messageCitations.id, citation.id));
          await tx
            .update(messageCitations)
            .set({ chunkId: chunk.id })
            .where(eq(messageCitations.id, citation.id));
          for (const chunkId of [transitiveChunk.id]) {
            await expect(
              tx.transaction((savepoint) =>
                savepoint
                  .insert(messageCitations)
                  .values({ ...citationValues, chunkId, citationNumber: 5 }),
              ),
            ).rejects.toMatchObject({ cause: { code: "23503" } });
            await expect(
              tx.transaction((savepoint) =>
                savepoint
                  .update(messageCitations)
                  .set({ chunkId })
                  .where(eq(messageCitations.id, citation.id)),
              ),
            ).rejects.toMatchObject({ cause: { code: "23503" } });
          }
          await tx
            .delete(prerequisites)
            .where(eq(prerequisites.classId, course.id));
          expect(
            await tx
              .select()
              .from(messageCitations)
              .where(eq(messageCitations.id, prerequisiteCitation.id)),
          ).toHaveLength(1);
          await tx
            .update(messageCitations)
            .set({ citationNumber: 6, chunkId: otherChunk.id })
            .where(eq(messageCitations.id, prerequisiteCitation.id));

          // Neither the conversation's class nor the chunk's class can disguise a mismatch.
          for (const classId of [course.id, otherClass.id]) {
            await expect(
              tx.transaction((savepoint) =>
                savepoint.insert(messageCitations).values({
                  classId,
                  messageId: answer.id,
                  chunkId: otherChunk.id,
                  citationNumber: 3,
                }),
              ),
            ).rejects.toMatchObject({ cause: { code: "23503" } });
          }
          await expect(
            tx.transaction((savepoint) =>
              savepoint.insert(messages).values({
                ...question,
                classId: otherClass.id,
                idempotencyKey: null,
              }),
            ),
          ).rejects.toMatchObject({ cause: { code: "23503" } });

          // Existing records cannot be moved to another class to bypass the insert checks.
          const mismatchedUpdates = [
            sql`update ${messageCitations} set chunk_id = ${otherChunk.id} where id = ${citation.id}`,
            sql`update ${messages} set class_id = ${otherClass.id} where id = ${answer.id}`,
            sql`update ${conversations} set class_id = ${otherClass.id} where id = ${conversation.id}`,
            sql`update ${chunks} set class_id = ${otherClass.id}, file_id = ${otherFile.id} where id = ${chunk.id}`,
          ];
          for (const update of mismatchedUpdates) {
            await expect(
              tx.transaction((savepoint) => savepoint.execute(update)),
            ).rejects.toMatchObject({ cause: { code: "23503" } });
          }
          await expect(
            tx.transaction((savepoint) =>
              savepoint.execute(
                sql`update ${messages} set content = null where id = ${answer.id}`,
              ),
            ),
          ).rejects.toMatchObject({ cause: { code: "23502" } });
          await expect(
            tx.transaction((savepoint) =>
              savepoint.execute(
                sql`update ${messageCitations} set citation_number = ${"1.5"} where id = ${citation.id}`,
              ),
            ),
          ).rejects.toMatchObject({ cause: { code: "22P02" } });
          await expect(
            tx.transaction((savepoint) =>
              savepoint.execute(
                sql`update ${messages} set role = ${"system"} where id = ${answer.id}`,
              ),
            ),
          ).rejects.toMatchObject({ cause: { code: "22P02" } });
          await expect(
            tx.transaction((savepoint) =>
              savepoint.execute(
                sql`update ${files} set status = ${"processing"} where id = ${file.id}`,
              ),
            ),
          ).rejects.toMatchObject({ cause: { code: "22P02" } });

          await tx.delete(classes).where(eq(classes.id, course.id));
          expect(
            await tx
              .select()
              .from(conversations)
              .where(eq(conversations.id, conversation.id)),
          ).toEqual([]);
          expect(
            await tx.select().from(messages).where(eq(messages.id, answer.id)),
          ).toEqual([]);
          expect(
            await tx
              .select()
              .from(messageCitations)
              .where(eq(messageCitations.id, citation.id)),
          ).toEqual([]);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      await db.$client.end({ timeout: 5 });
      vi.unstubAllEnvs();
    }
  },
);
