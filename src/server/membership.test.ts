import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";
import { ForbiddenError, requireMember } from "./membership";

vi.mock("server-only", () => ({}));

const userId = "00000000-0000-4000-8000-000000000001";
const otherUserId = "00000000-0000-4000-8000-000000000002";
const studentClassId = "11111111-1111-4111-8111-111111111111";
const professorClassId = "22222222-2222-4222-8222-222222222222";
const otherClassId = "33333333-3333-4333-8333-333333333333";
const client = new PGlite();
const db = drizzle(client);

beforeAll(async () => {
  await client.exec(`
    CREATE TABLE memberships (user_id uuid, class_id uuid, role text);
  `);
  await client.query(
    "INSERT INTO memberships (user_id, class_id, role) VALUES ($1, $2, 'student'), ($1, $3, 'professor'), ($4, $5, 'student')",
    [userId, studentClassId, professorClassId, otherUserId, otherClassId],
  );
});

afterEach(() => vi.restoreAllMocks());
afterAll(() => client.close());

test.each([
  [studentClassId, "student"],
  [professorClassId, "professor"],
] as const)("returns the member's %s role as %s", async (classId, role) => {
  await expect(requireMember(db, userId, classId)).resolves.toBe(role);
});

test.each([
  [otherUserId, studentClassId],
  [userId, otherClassId],
])(
  "rejects user %s without membership in class %s",
  async (memberId, classId) => {
    await expect(requireMember(db, memberId, classId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  },
);

test("propagates database failures instead of reporting a membership denial", async () => {
  const error = new Error("Database unavailable");
  vi.spyOn(db, "select").mockImplementationOnce(() => {
    throw error;
  });
  await expect(requireMember(db, userId, studentClassId)).rejects.toBe(error);
});
