import { randomUUID } from "node:crypto";
import { authUsers } from "drizzle-orm/supabase";
import { expect, it, vi } from "vitest";
import {
  createGetClassHandler,
  createListClassesHandler,
  createMeHandler,
  createPrerequisitesHandler,
} from "./classRoutes";
import { getDb } from "./db";
import { classes, memberships, prerequisites } from "./db/schema";
import { hasLocalDatabase } from "./db/testDatabase";

vi.mock("server-only", () => ({}));

it.skipIf(!hasLocalDatabase())(
  "reads only the caller's classes and their direct prerequisites from the migrated database",
  async () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "test-api-key");
    vi.stubEnv("AUTH_SECRET", "test-auth-secret");
    const db = getDb();
    const rollback = new Error("Roll back class route fixtures");
    try {
      await expect(
        db.transaction(async (tx) => {
          const user = { id: randomUUID(), email: "student@calpoly.edu" };
          const otherUser = randomUUID();
          const emptyUser = randomUUID();
          await tx
            .insert(authUsers)
            .values([user.id, otherUser, emptyUser].map((id) => ({ id })));
          const details = (course: string) => ({
            classId: randomUUID(),
            course,
            term: "Fall 2026",
            section: "01",
            professor: "Professor Lee",
          });
          const student = details("CSC 101");
          const professor = details("CSC 202");
          const other = details("CSC 203");
          await tx.insert(classes).values(
            [student, professor, other].map(({ classId, ...fields }) => ({
              id: classId,
              ...fields,
            })),
          );
          await tx.insert(memberships).values([
            { userId: user.id, classId: student.classId, role: "student" },
            { userId: user.id, classId: professor.classId, role: "professor" },
            { userId: otherUser, classId: student.classId, role: "professor" },
            { userId: otherUser, classId: other.classId, role: "student" },
          ]);
          await tx.insert(prerequisites).values([
            {
              classId: professor.classId,
              prerequisiteClassId: student.classId,
            },
            { classId: professor.classId, prerequisiteClassId: other.classId },
            { classId: other.classId, prerequisiteClassId: student.classId },
          ]);

          const deps = {
            requireUser: vi.fn(async () => user),
            getDb: () => tx,
          };
          const me = createMeHandler(deps);
          const list = createListClassesHandler(deps);
          const getClass = createGetClassHandler(deps);
          const getPrerequisites = createPrerequisitesHandler(deps);
          const request = new Request("http://localhost");
          const context = (id: string) => ({ params: Promise.resolve({ id }) });
          async function read(response: Response) {
            expect(response.status).toBe(200);
            expect(response.headers.get("cache-control")).toBe(
              "private, no-store",
            );
            return response.json();
          }
          const expected = expect.arrayContaining([
            { ...student, role: "student" },
            { ...professor, role: "professor" },
          ]);
          const profile = await read(await me());
          expect(profile).toEqual({
            user: { email: user.email },
            classes: expected,
          });
          expect(profile.classes).toHaveLength(2);
          const listed = await read(await list());
          expect(listed).toEqual(expected);
          expect(listed).toHaveLength(2);
          for (const course of [student, professor]) {
            expect(
              await read(await getClass(request, context(course.classId))),
            ).toEqual(course);
          }
          const required = await read(
            await getPrerequisites(request, context(professor.classId)),
          );
          expect(required).toEqual(expect.arrayContaining([student, other]));
          expect(required).toHaveLength(2);
          expect(
            await read(
              await getPrerequisites(request, context(student.classId)),
            ),
          ).toEqual([]);
          for (const id of [other.classId, randomUUID()]) {
            for (const handler of [getClass, getPrerequisites]) {
              const denied = await handler(request, context(id));
              expect(denied.status).toBe(403);
              expect(await denied.json()).toEqual({
                error: "Class membership required",
              });
            }
          }
          deps.requireUser.mockResolvedValue({ ...user, id: emptyUser });
          expect(await read(await list())).toEqual([]);
          expect(await read(await me())).toEqual({
            user: { email: user.email },
            classes: [],
          });
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      await db.$client.end({ timeout: 5 });
      vi.unstubAllEnvs();
    }
  },
);
