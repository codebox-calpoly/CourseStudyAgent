import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { authUsers } from "drizzle-orm/supabase";
import { expect, it, vi } from "vitest";
import { createClass } from "../classes";
import { getDb } from "./index";
import { memberships, users } from "./schema";

function hasLocalDatabase() {
  try {
    return ["localhost", "127.0.0.1", "[::1]"].includes(
      new URL(process.env.DATABASE_URL ?? "").hostname,
    );
  } catch {
    return false;
  }
}

it.skipIf(!hasLocalDatabase())(
  "provisions auth users idempotently and allows them to create a class",
  async () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "test-api-key");
    vi.stubEnv("AUTH_SECRET", "test-auth-secret");
    const db = getDb();
    const rollback = new Error("Roll back provisioning fixtures.");
    try {
      await expect(
        db.transaction(async (tx) => {
          // A second invocation exercises the trigger's conflict handling on the real schema.
          await tx.execute(
            sql`create trigger test_duplicate_provision after insert on auth.users for each row execute function public.handle_new_user()`,
          );
          const userId = randomUUID();
          await tx.insert(authUsers).values({ id: userId });
          expect(
            await tx
              .select({ id: users.id })
              .from(users)
              .where(eq(users.id, userId)),
          ).toEqual([{ id: userId }]);
          const result = await createClass(
            tx as unknown as ReturnType<typeof getDb>,
            userId,
            {
              course: "CSC 101",
              term: "Fall 2026",
              section: "01",
              professor: "Professor",
            },
          );
          expect(
            await tx
              .select({
                userId: memberships.userId,
                classId: memberships.classId,
                role: memberships.role,
              })
              .from(memberships)
              .where(eq(memberships.userId, userId)),
          ).toEqual([{ userId, classId: result.classId, role: "professor" }]);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      await db.$client.end({ timeout: 5 });
      vi.unstubAllEnvs();
    }
  },
);
