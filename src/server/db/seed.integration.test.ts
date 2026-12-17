import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ExpiredCodeError, joinClass } from "@/server/classes";
import { searchChunks } from "@/server/searchChunks";
import * as schema from "./schema";

const class1 = "20000000-0000-4000-8000-000000000001";
const class2 = "20000000-0000-4000-8000-000000000002";
const student = "10000000-0000-4000-8000-000000000004";
const databaseUrl = process.env.DATABASE_URL;
if (
  !databaseUrl ||
  !["localhost", "127.0.0.1", "[::1]"].includes(new URL(databaseUrl).hostname)
) {
  throw new Error("Seed integration tests require a local DATABASE_URL");
}
const sql = postgres(databaseUrl, { max: 1 });
const db = drizzle(sql, { schema });
afterAll(() => sql.end({ timeout: 5 }));

describe("local seed", () => {
  it("creates the expected class 1 members through the auth trigger", async () => {
    const rows = await sql`select m.user_id, m.role from public.memberships m
      join public.users u on u.id = m.user_id join auth.users a on a.id = u.id
      where m.class_id = ${class1} order by m.user_id`;
    expect(rows.map(({ user_id, role }) => ({ user_id, role }))).toEqual(
      expect.arrayContaining([
        { user_id: "10000000-0000-4000-8000-000000000001", role: "professor" },
        { user_id: "10000000-0000-4000-8000-000000000002", role: "student" },
        { user_id: "10000000-0000-4000-8000-000000000003", role: "student" },
      ]),
    );
  });

  it("searches the seeded class and excludes its chunks from class 2", async () => {
    const embedding = Array.from({ length: 1536 }, (_, i) => (i === 0 ? 1 : 0));
    const matches = await searchChunks(db, [class1], embedding, 1);
    expect(matches[0]?.similarity).toBeCloseTo(1);
    const class2Results = await searchChunks(db, [class2], embedding, 10);
    const ids = class2Results.map(({ id }) => id);
    if (ids.length > 0) {
      const rows =
        await sql`select id, class_id from public.chunks where id = any(${ids}::uuid[])`;
      expect(rows).toHaveLength(ids.length);
      expect(rows.every(({ class_id }) => class_id === class2)).toBe(true);
    }
  });

  it("rejects the expired join code", async () => {
    await expect(joinClass(db, student, "OLD234")).rejects.toBeInstanceOf(
      ExpiredCodeError,
    );
  });
});
