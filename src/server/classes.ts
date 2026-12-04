import { eq } from "drizzle-orm";

import {
  generateJoinCode,
  isExpired,
  normalizeJoinCode,
} from "../lib/joinCode";
import type { getDb } from "./db";
import { classes, joinCodes, memberships } from "./db/schema";

type Database = ReturnType<typeof getDb>;
type ClassDetails = Pick<
  typeof classes.$inferInsert,
  "course" | "term" | "section" | "professor"
>;

export class InvalidCodeError extends Error {
  constructor() {
    super("Invalid join code");
    this.name = "InvalidCodeError";
  }
}

export class ExpiredCodeError extends Error {
  constructor() {
    super("Expired join code");
    this.name = "ExpiredCodeError";
  }
}

export async function createClass(
  db: Database,
  userId: string,
  details: ClassDetails,
): Promise<{ classId: string; code: string }> {
  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(classes)
      .values(details)
      .returning({ id: classes.id });
    const code = generateJoinCode();
    await tx.insert(memberships).values({
      userId,
      classId: created.id,
      role: "professor",
    });
    await tx.insert(joinCodes).values({
      classId: created.id,
      code,
      expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
    });
    return { classId: created.id, code };
  });
}

export async function joinClass(
  db: Database,
  userId: string,
  code: string,
): Promise<{ classId: string }> {
  const [joinCode] = await db
    .select({ classId: joinCodes.classId, expiresAt: joinCodes.expiresAt })
    .from(joinCodes)
    .where(eq(joinCodes.code, normalizeJoinCode(code)))
    .limit(1);

  if (!joinCode) throw new InvalidCodeError();
  if (isExpired(joinCode.expiresAt)) throw new ExpiredCodeError();

  await db
    .insert(memberships)
    .values({ userId, classId: joinCode.classId, role: "student" })
    .onConflictDoNothing({ target: [memberships.userId, memberships.classId] });
  return { classId: joinCode.classId };
}
