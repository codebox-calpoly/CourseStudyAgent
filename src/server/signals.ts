import "server-only";
import { and, eq, ne, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { memberships, signals, votes } from "./db/schema";

// Provisional tip-length limit; change this value once the team agrees on a limit.
export const MAX_SIGNAL_CONTENT_LENGTH = 2_000;

type SignalDatabase = Pick<PgDatabase<PgQueryResultHKT>, "select" | "insert">;

export class SignalNotFoundError extends Error {
  constructor() {
    super("You must be a class member to vote on this tip.");
    this.name = "SignalNotFoundError";
  }
}

export class SelfVoteError extends Error {
  constructor() {
    super("You cannot vote on your own tip.");
    this.name = "SelfVoteError";
  }
}

export async function createSignal(
  db: SignalDatabase,
  userId: string,
  classId: string,
  content: string,
  topic?: (typeof signals.$inferInsert)["topic"],
  stance?: (typeof signals.$inferInsert)["stance"],
) {
  if (content.length > MAX_SIGNAL_CONTENT_LENGTH) {
    throw new Error(
      `Tip content must be ${MAX_SIGNAL_CONTENT_LENGTH} characters or fewer.`,
    );
  }
  if (!content.trim()) {
    throw new Error("Tip content must not be empty.");
  }

  const [membership] = await db
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(eq(memberships.userId, userId), eq(memberships.classId, classId)),
    )
    .limit(1);

  if (!membership) {
    throw new Error("You must be a class member to share a tip.");
  }

  const [signal] = await db
    .insert(signals)
    .values({ authorId: userId, classId, content, topic, stance })
    // Keep the author in the table, but never include it in the shared result.
    .returning({
      id: signals.id,
      classId: signals.classId,
      content: signals.content,
      createdAt: signals.createdAt,
    });

  return signal;
}

export async function voteOnSignal(
  db: SignalDatabase,
  userId: string,
  signalId: string,
  value: (typeof votes.$inferInsert)["value"],
): Promise<void> {
  const [signal] = await db
    .select({ authorId: signals.authorId })
    .from(signals)
    .innerJoin(
      memberships,
      and(
        eq(memberships.classId, signals.classId),
        eq(memberships.userId, userId),
      ),
    )
    .where(eq(signals.id, signalId))
    .limit(1);

  if (!signal) {
    throw new SignalNotFoundError();
  }
  if (signal.authorId === userId) {
    throw new SelfVoteError();
  }

  await db
    .insert(votes)
    .values({ signalId, userId, value })
    .onConflictDoUpdate({
      target: [votes.signalId, votes.userId],
      set: { value },
      setWhere: ne(votes.value, value),
    });
}

export async function getSignalCounts(db: SignalDatabase, signalId: string) {
  const [counts] = await db
    .select({
      confirms:
        sql`count(*) filter (where ${votes.value} = ${"confirm"})`.mapWith(
          Number,
        ),
      disputes:
        sql`count(*) filter (where ${votes.value} = ${"dispute"})`.mapWith(
          Number,
        ),
    })
    .from(votes)
    .where(eq(votes.signalId, signalId));

  return counts;
}
