import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { authUsers } from "drizzle-orm/supabase";
import { expect, it, vi } from "vitest";
import { getDb } from "./db";
import { classes, examReports, memberships, signals, votes } from "./db/schema";
import { hasLocalDatabase } from "./db/testDatabase";
import { getTopicPredictions, submitExamReport } from "./examReports";
import {
  createGetTopicPredictionsHandler,
  createPostExamReportHandler,
} from "./examReportRoutes";
import { ForbiddenError } from "./membership";

vi.mock("server-only", () => ({}));

it.skipIf(!hasLocalDatabase())(
  "accepts only members and replaces only the submitting student's topics",
  async () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "test-api-key");
    vi.stubEnv("AUTH_SECRET", "test-auth-secret");
    const db = getDb();
    const rollback = new Error("Roll back exam report fixtures");
    try {
      await expect(
        db.transaction(async (tx) => {
          const first = randomUUID(),
            second = randomUUID();
          await tx.insert(authUsers).values([{ id: first }, { id: second }]);
          const [{ id: classId }] = await tx
            .insert(classes)
            .values({
              course: "CSC 101",
              term: "Fall",
              section: "01",
              professor: "Professor Lee",
            })
            .returning({ id: classes.id });
          const submit = (userId: string, topics: string[]) =>
            submitExamReport(tx, userId, classId, {
              examName: "Midterm 1",
              topics,
            });
          const read = () =>
            tx
              .select({ id: examReports.id, topics: examReports.topics })
              .from(examReports)
              .where(eq(examReports.classId, classId));
          await expect(submit(first, ["Recursion"])).rejects.toBeInstanceOf(
            ForbiddenError,
          );
          expect(await read()).toEqual([]);
          await tx.insert(memberships).values(
            [first, second].map((userId) => ({
              userId,
              classId,
              role: "student" as const,
            })),
          );
          await expect(
            submit(first, [" Recursion ", "recursion"]),
          ).resolves.toBeUndefined();
          const [original] = await read();
          expect(original.topics).toEqual(["Recursion"]);
          await submit(second, ["Trees"]);
          await submit(first, ["Graphs"]);
          const updated = await read();
          expect(updated).toHaveLength(2);
          expect(updated).toEqual(
            expect.arrayContaining([
              { id: original.id, topics: ["Graphs"] },
              { id: expect.any(String), topics: ["Trees"] },
            ]),
          );
          expect(await getTopicPredictions(tx, randomUUID())).toEqual([]);
          const third = randomUUID();
          await tx.insert(authUsers).values({ id: third });
          const [tip] = await tx
            .insert(signals)
            .values([
              {
                classId,
                authorId: first,
                content: "Graphs are likely",
                topic: "Graphs",
                stance: "on_exam" as const,
              },
              {
                classId,
                authorId: first,
                content: "Recursion may appear",
                topic: "Recursion",
                stance: "on_exam" as const,
              },
              {
                classId,
                authorId: first,
                content: "No categorized topic",
                topic: null,
                stance: "on_exam" as const,
              },
              ...["", " \t\n ", "\u00a0"].map((topic) => ({
                classId,
                authorId: first,
                content: "Blank topic",
                topic,
                stance: "on_exam" as const,
              })),
            ])
            .returning({ id: signals.id });
          await tx.insert(votes).values([
            { signalId: tip.id, userId: first, value: "confirm" },
            { signalId: tip.id, userId: second, value: "confirm" },
            { signalId: tip.id, userId: third, value: "dispute" },
          ]);
          const [{ id: elsewhere }] = await tx
            .insert(classes)
            .values({
              course: "Other class",
              term: "Fall",
              section: "01",
              professor: "Professor Lee",
            })
            .returning({ id: classes.id });
          await tx.insert(examReports).values({
            classId: elsewhere,
            userId: first,
            examName: "Midterm",
            topics: ["Foreign topic"],
          });
          await tx.insert(signals).values({
            classId: elsewhere,
            authorId: first,
            content: "Unrelated tip",
            topic: "Foreign topic",
            stance: "on_exam",
          });
          const predictions = await getTopicPredictions(tx, classId);
          expect(predictions).toEqual([
            { topic: "Graphs", score: 0.6, reportCount: 1, signalCount: 1 },
            { topic: "Trees", score: 0.5, reportCount: 1, signalCount: 0 },
            { topic: "Recursion", score: 0.25, reportCount: 0, signalCount: 1 },
          ]);
          // Exercise the public route contract against the real unique constraint.
          const dependencies = {
            requireUser: async () => ({ id: first }),
            getDb: () => tx,
          };
          const post = createPostExamReportHandler(dependencies);
          const get = createGetTopicPredictionsHandler(dependencies);
          const context = { params: Promise.resolve({ id: classId }) };
          const response = await post(
            new Request("http://localhost", {
              method: "POST",
              body: JSON.stringify({
                examName: "Midterm 1",
                topics: [" Lists ", "lists"],
              }),
            }),
            context,
          );
          expect(response.status).toBe(204);
          expect(await response.text()).toBe("");
          const afterRoute = await read();
          expect(afterRoute).toEqual(
            expect.arrayContaining([
              { id: original.id, topics: ["Lists"] },
              { id: expect.any(String), topics: ["Trees"] },
            ]),
          );
          expect(afterRoute).toHaveLength(2);
          const predictionResponse = await get(
            new Request("http://localhost"),
            context,
          );
          expect(predictionResponse.status).toBe(200);
          const routePredictions = await predictionResponse.json();
          expect(routePredictions).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ topic: "Lists", reportCount: 1 }),
              expect.objectContaining({ topic: "Trees", reportCount: 1 }),
            ]),
          );
          for (const prediction of routePredictions) {
            expect(Object.keys(prediction).sort()).toEqual([
              "reportCount",
              "score",
              "signalCount",
              "topic",
            ]);
          }
          expect(JSON.stringify(routePredictions)).not.toContain(first);
          expect(JSON.stringify(routePredictions)).not.toContain(second);
          expect(JSON.stringify(routePredictions)).not.toContain(third);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      await db.$client.end({ timeout: 5 });
      vi.unstubAllEnvs();
    }
  },
);
