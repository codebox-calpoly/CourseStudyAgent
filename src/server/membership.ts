import "server-only";
import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { memberships } from "./db/schema";

export class ForbiddenError extends Error {
  constructor() {
    super("Class membership required");
    this.name = "ForbiddenError";
  }
}

/** Shared membership primitive required by #65, #68 and history routes. */
export async function requireMember(
  db: Pick<PgDatabase<PgQueryResultHKT>, "select">,
  userId: string,
  classId: string,
) {
  const [membership] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(
      and(eq(memberships.userId, userId), eq(memberships.classId, classId)),
    )
    .limit(1);
  if (!membership) throw new ForbiddenError();
  return membership.role;
}
