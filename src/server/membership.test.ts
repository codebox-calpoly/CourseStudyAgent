import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { ForbiddenError, requireMember } from "./membership";
const client = new PGlite();
const db = drizzle(client);
const userId = "11111111-1111-4111-8111-111111111111",
  classId = "22222222-2222-4222-8222-222222222222",
  anotherClass = "33333333-3333-4333-8333-333333333333";
beforeAll(async () => {
  await client.exec(
    "CREATE TABLE memberships (user_id uuid, class_id uuid, role text)",
  );
  await client.query(
    "INSERT INTO memberships VALUES ($1,$2,'student'),($1,$3,'professor')",
    [userId, classId, anotherClass],
  );
});
afterAll(async () => {
  await client.close();
});
it("returns the role for the exact user/class pair", async () => {
  expect(await requireMember(db, userId, classId)).toBe("student");
  expect(await requireMember(db, userId, anotherClass)).toBe("professor");
});
it("rejects someone else's membership and a missing class", async () => {
  await expect(requireMember(db, classId, classId)).rejects.toBeInstanceOf(
    ForbiddenError,
  );
  await expect(requireMember(db, userId, userId)).rejects.toBeInstanceOf(
    ForbiddenError,
  );
});
