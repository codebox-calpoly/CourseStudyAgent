import "server-only";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { predictTopics } from "../lib/predictTopics";
import { examReports, signals, votes } from "./db/schema";
import { requireMember } from "./membership";

export const MAX_TOPICS = 20;

export async function getTopicPredictions(
  db: Pick<PgDatabase<PgQueryResultHKT>, "select">,
  classId: string,
) {
  const tips = await db
    .select({
      topic: sql<string>`${signals.topic}`,
      stance: signals.stance,
      confirms:
        sql`count(*) filter (where ${votes.value} = ${"confirm"})`.mapWith(
          Number,
        ),
      disputes:
        sql`count(*) filter (where ${votes.value} = ${"dispute"})`.mapWith(
          Number,
        ),
    })
    .from(signals)
    .leftJoin(votes, eq(votes.signalId, signals.id))
    .where(and(eq(signals.classId, classId), isNotNull(signals.topic)))
    .groupBy(signals.id, signals.topic, signals.stance);
  const reports = await db
    .select({ topics: examReports.topics })
    .from(examReports)
    .where(eq(examReports.classId, classId));
  return predictTopics(
    tips.filter((tip) => tip.topic.trim().length > 0),
    reports,
  );
}

export async function submitExamReport(
  db: Pick<PgDatabase<PgQueryResultHKT>, "select" | "insert">,
  userId: string,
  classId: string,
  { examName, topics }: { examName: string; topics: readonly string[] },
): Promise<void> {
  await requireMember(db, userId, classId);
  if (topics.length < 1 || topics.length > MAX_TOPICS) {
    throw new Error(`An exam report must contain 1 to ${MAX_TOPICS} topics.`);
  }

  const uniqueTopics = new Map<string, string>();
  for (const topic of topics) {
    const trimmed = topic.trim();
    if (!trimmed) throw new Error("A topic cannot be blank.");
    const key = trimmed.toLowerCase();
    if (!uniqueTopics.has(key)) uniqueTopics.set(key, trimmed);
  }

  const savedTopics = [...uniqueTopics.values()];
  await db
    .insert(examReports)
    .values({ classId, userId, examName, topics: savedTopics })
    .onConflictDoUpdate({
      target: [examReports.classId, examReports.userId, examReports.examName],
      set: { topics: savedTopics },
    });
}
