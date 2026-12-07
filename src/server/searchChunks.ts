import "server-only";

import { and, cosineDistance, eq, inArray, sql } from "drizzle-orm";

import { rankSources } from "@/lib/rankSources";
import { embedTexts } from "@/server/ai";
import { getDb } from "@/server/db";
import { chunks, files } from "@/server/db/schema";

type Database = ReturnType<typeof getDb>;

export const RETRIEVAL_CANDIDATE_LIMIT = 20;
export const RETRIEVAL_RESULT_LIMIT = 8;

export type SearchChunk = {
  id: string;
  text: string;
  fileId: string;
  fileName: string;
  uploadedBy: string;
  similarity: number;
  kind: (typeof files.kind.enumValues)[number];
  date: Date;
};

/** Find the chunks closest to an embedding within the explicitly allowed classes. */
export async function searchChunks(
  db: Database,
  classIds: readonly string[],
  embedding: number[],
  limit: number,
): Promise<SearchChunk[]> {
  // An empty class list must never broaden this query to all classes.
  if (classIds.length === 0 || limit <= 0) return [];

  const distance = cosineDistance(chunks.embedding, embedding);
  const similarity = sql<number>`greatest(0, least(1, 1 - (${distance})))`
    .mapWith(Number)
    .as("similarity");
  const date =
    sql<Date>`coalesce(${files.taughtOn}::timestamp with time zone, ${files.createdAt})`.as(
      "date",
    );
  return db
    .select({
      id: chunks.id,
      text: chunks.content,
      fileId: chunks.fileId,
      fileName: files.name,
      uploadedBy: files.uploadedBy,
      similarity,
      kind: files.kind,
      date,
    })
    .from(chunks)
    .innerJoin(
      files,
      and(eq(chunks.fileId, files.id), eq(chunks.classId, files.classId)),
    )
    .where(and(inArray(chunks.classId, classIds), eq(files.status, "ready")))
    .orderBy(distance)
    .limit(limit);
}

type EmbedTexts = (texts: string[]) => Promise<number[][]>;
type SearchChunks = (
  db: Database,
  classIds: readonly string[],
  embedding: number[],
  limit: number,
) => Promise<SearchChunk[]>;
type RankSources = (
  candidates: readonly SearchChunk[],
  limit: number,
) => SearchChunk[];

export type RetrieveDependencies = {
  db?: Database;
  embedTexts?: EmbedTexts;
  searchChunks?: SearchChunks;
  rankSources?: RankSources;
};

/** Embed a question, find candidate chunks, then rank the final sources. */
export async function retrieve(
  classIds: readonly string[],
  question: string,
  dependencies: RetrieveDependencies = {},
): Promise<SearchChunk[]> {
  const embed = dependencies.embedTexts ?? embedTexts;
  const search = dependencies.searchChunks ?? searchChunks;
  const rank = dependencies.rankSources ?? rankSources;

  const [embedding] = await embed([question]);
  if (!embedding) {
    throw new Error("Expected one embedding for the question");
  }

  const candidates = await search(
    dependencies.db ?? getDb(),
    classIds,
    embedding,
    RETRIEVAL_CANDIDATE_LIMIT,
  );
  return rank(candidates, RETRIEVAL_RESULT_LIMIT);
}
