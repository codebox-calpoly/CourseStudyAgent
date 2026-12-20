import { randomUUID } from "node:crypto";
import { authUsers } from "drizzle-orm/supabase";
import { expect, it, vi } from "vitest";
import { getDb } from "./db";
import { classes, memberships, signals } from "./db/schema";
import { hasLocalDatabase } from "./db/testDatabase";
import {
  createListSignalsHandler,
  createPostSignalHandler,
  createVoteSignalHandler,
} from "./signalRoutes";

vi.mock("server-only", () => ({}));

it.skipIf(!hasLocalDatabase())(
  "shares, lists and replaces votes using migrated Supabase tables without exposing identities",
  async () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "test");
    vi.stubEnv("AUTH_SECRET", "test");
    const db = getDb();
    const rollback = new Error("Roll back tip route fixtures");
    try {
      await expect(
        db.transaction(async (tx) => {
          const [author, voter, secondVoter, outsider, classId, otherClass] =
            Array.from({ length: 6 }, () => randomUUID());
          await tx
            .insert(authUsers)
            .values(
              [author, voter, secondVoter, outsider].map((id) => ({ id })),
            );
          await tx.insert(classes).values(
            [classId, otherClass].map((id) => ({
              id,
              course: "TIP TEST",
              term: "test",
              section: "1",
              professor: "test",
            })),
          );
          await tx.insert(memberships).values(
            [author, voter, secondVoter].map((userId) => ({
              userId,
              classId,
              role: "student" as const,
            })),
          );
          const requireUser = vi.fn(async () => ({ id: author }));
          const deps = { requireUser, getDb: () => tx };
          const post = createPostSignalHandler({
            ...deps,
            checkRateLimit: () => true,
          });
          const get = createListSignalsHandler(deps);
          const put = createVoteSignalHandler(deps);
          const classContext = { params: Promise.resolve({ id: classId }) };
          const request = (method: string, body?: unknown) =>
            new Request("http://localhost", {
              method,
              ...(body ? { body: JSON.stringify(body) } : {}),
            });
          const content = "Review recursion for the exam";
          const created = await post(
            request("POST", { content, topic: "recursion", stance: "on_exam" }),
            classContext,
          );
          expect(created.status).toBe(201);
          const shared = await created.json();
          expect(shared).toMatchObject({
            content,
            topic: "recursion",
            stance: "on_exam",
            score: 0.5,
            mine: true,
            myVote: null,
          });
          const voteContext = {
            params: Promise.resolve({ signalId: shared.id }),
          };
          expect(
            (await put(request("PUT", { value: "confirm" }), voteContext))
              .status,
          ).toBe(403);
          await tx.insert(signals).values([
            { classId, authorId: author, content: "Legacy tip" },
            {
              classId: otherClass,
              authorId: outsider,
              content: "Other class tip",
            },
          ]);
          async function readFeed() {
            const response = await get(request("GET"), classContext);
            expect(response.status).toBe(200);
            const body = await response.json();
            const serialized = JSON.stringify(body);
            for (const id of [author, voter, secondVoter, outsider])
              expect(serialized).not.toContain(id);
            expect(serialized).not.toMatch(/author_?id|user_?id|voter_?id/i);
            expect(body).toHaveLength(2);
            expect(
              body.find(
                (tip: { content: string }) => tip.content === "Legacy tip",
              ),
            ).toMatchObject({
              topic: null,
              stance: "info",
              confirms: 0,
              disputes: 0,
              score: 0.5,
            });
            return body.find((tip: { id: string }) => tip.id === shared.id);
          }
          requireUser.mockResolvedValue({ id: voter });
          expect(await readFeed()).toMatchObject({
            mine: false,
            myVote: null,
            confirms: 0,
            disputes: 0,
          });
          for (const value of ["confirm", "confirm", "dispute"]) {
            const voted = await put(request("PUT", { value }), voteContext);
            expect(voted.status).toBe(200);
            expect(await voted.json()).toEqual({ signalId: shared.id, value });
            expect(await readFeed()).toMatchObject({
              myVote: value,
              confirms: value === "confirm" ? 1 : 0,
              disputes: value === "dispute" ? 1 : 0,
              score: value === "confirm" ? 2 / 3 : 1 / 3,
            });
          }
          requireUser.mockResolvedValue({ id: secondVoter });
          expect(
            (await put(request("PUT", { value: "confirm" }), voteContext))
              .status,
          ).toBe(200);
          expect(await readFeed()).toMatchObject({
            confirms: 1,
            disputes: 1,
            score: 0.5,
            myVote: "confirm",
          });
          requireUser.mockResolvedValue({ id: author });
          expect(await readFeed()).toMatchObject({ mine: true, myVote: null });
          expect(
            (
              await put(request("PUT", { value: "confirm" }), {
                params: Promise.resolve({ signalId: randomUUID() }),
              })
            ).status,
          ).toBe(404);
          requireUser.mockResolvedValue({ id: outsider });
          expect(
            (await put(request("PUT", { value: "confirm" }), voteContext))
              .status,
          ).toBe(404);
          expect((await get(request("GET"), classContext)).status).toBe(403);
          expect(
            (
              await post(
                request("POST", {
                  content,
                  topic: "recursion",
                  stance: "info",
                }),
                classContext,
              )
            ).status,
          ).toBe(403);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      await db.$client.end({ timeout: 5 });
      vi.unstubAllEnvs();
    }
  },
);
