import { randomUUID } from "node:crypto";

import { inArray } from "drizzle-orm";
import { authUsers } from "drizzle-orm/supabase";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { EMBEDDING_DIMENSIONS } from "@/lib/aiConfig";
import { getDb } from "@/server/db";
import { chunks, classes, files, prerequisites } from "@/server/db/schema";

vi.mock("server-only", () => ({}));

import {
  RETRIEVAL_CANDIDATE_LIMIT,
  RETRIEVAL_RESULT_LIMIT,
  retrieve,
  searchChunks,
  type SearchChunk,
} from "./searchChunks";

it("does not query the database when no classes are allowed", async () => {
  const select = vi.fn();
  const db = { select } as unknown as Parameters<typeof searchChunks>[0];

  await expect(searchChunks(db, [], [1, 0], 5)).resolves.toEqual([]);
  expect(select).not.toHaveBeenCalled();
});

it("does not query the database for a non-positive limit", async () => {
  const select = vi.fn();
  const db = { select } as unknown as Parameters<typeof searchChunks>[0];

  await expect(
    searchChunks(db, [crypto.randomUUID()], [1, 0], 0),
  ).resolves.toEqual([]);
  expect(select).not.toHaveBeenCalled();
});

describe("retrieve", () => {
  it("embeds, searches, and ranks in order using injected fakes", async () => {
    const calls: string[] = [];
    const classIds = [randomUUID(), randomUUID()];
    const question = "How does virtual memory work?";
    const embedding = [0.25, 0.75];
    const db = { marker: "fake database" } as unknown as ReturnType<
      typeof getDb
    >;
    const candidates: SearchChunk[] = [
      {
        id: randomUUID(),
        text: "Virtual memory maps addresses to physical pages.",
        fileId: randomUUID(),
        fileName: "lecture.txt",
        uploadedBy: randomUUID(),
        similarity: 0.9,
        kind: "lecture_notes",
        date: new Date("2026-12-01T00:00:00.000Z"),
      },
    ];
    const ranked = [...candidates];

    const embed = vi.fn(async (texts: string[]) => {
      calls.push("embed");
      expect(texts).toEqual([question]);
      return [embedding];
    });
    const search = vi.fn(
      async (
        receivedDb: typeof db,
        receivedClassIds: readonly string[],
        receivedEmbedding: number[],
        limit: number,
      ) => {
        calls.push("search");
        expect(receivedDb).toBe(db);
        expect(receivedClassIds).toBe(classIds);
        expect(receivedEmbedding).toBe(embedding);
        expect(limit).toBe(RETRIEVAL_CANDIDATE_LIMIT);
        return candidates;
      },
    );
    const rank = vi.fn(
      (receivedCandidates: readonly SearchChunk[], limit: number) => {
        calls.push("rank");
        expect(receivedCandidates).toBe(candidates);
        expect(limit).toBe(RETRIEVAL_RESULT_LIMIT);
        return ranked;
      },
    );

    await expect(
      retrieve(classIds, question, {
        db,
        embedTexts: embed,
        searchChunks: search,
        rankSources: rank,
      }),
    ).resolves.toBe(ranked);
    expect(calls).toEqual(["embed", "search", "rank"]);
    expect(embed).toHaveBeenCalledOnce();
    expect(search).toHaveBeenCalledOnce();
    expect(rank).toHaveBeenCalledOnce();
  });

  it("stops when embedding does not return a question vector", async () => {
    const search = vi.fn();
    const rank = vi.fn();

    await expect(
      retrieve([randomUUID()], "Question", {
        embedTexts: async () => [],
        searchChunks: search,
        rankSources: rank,
      }),
    ).rejects.toThrow("Expected one embedding for the question");
    expect(search).not.toHaveBeenCalled();
    expect(rank).not.toHaveBeenCalled();
  });
});

const databaseUrl = process.env.DATABASE_URL;

describe.skipIf(!databaseUrl)("searchChunks database integration", () => {
  let db: ReturnType<typeof getDb>;
  const uploaderId = randomUUID();
  const classAId = randomUUID();
  const prerequisiteClassId = randomUUID();
  const classBId = randomUUID();
  const classIds = [classAId, prerequisiteClassId, classBId];

  const classAClosestChunkId = randomUUID();
  const classAFartherChunkId = randomUUID();
  const prerequisiteChunkId = randomUUID();
  const classBChunkId = randomUUID();
  const pendingChunkId = randomUUID();
  const failedChunkId = randomUUID();

  const queryEmbedding = Array(EMBEDDING_DIMENSIONS).fill(0) as number[];
  queryEmbedding[0] = 1;

  function embedding(first: number, second: number): number[] {
    const value = Array(EMBEDDING_DIMENSIONS).fill(0) as number[];
    value[0] = first;
    value[1] = second;
    return value;
  }

  beforeAll(async () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "test-api-key");
    vi.stubEnv("AUTH_SECRET", "test-auth-secret");
    db = getDb();

    await db.insert(authUsers).values({ id: uploaderId });
    await db.insert(classes).values([
      {
        id: classAId,
        course: `search-a-${classAId}`,
        term: "Fall 2026",
        section: "001",
        professor: "Integration Test",
      },
      {
        id: prerequisiteClassId,
        course: `search-prerequisite-${prerequisiteClassId}`,
        term: "Fall 2026",
        section: "001",
        professor: "Integration Test",
      },
      {
        id: classBId,
        course: `search-b-${classBId}`,
        term: "Fall 2026",
        section: "001",
        professor: "Integration Test",
      },
    ]);
    await db.insert(prerequisites).values({
      classId: classAId,
      prerequisiteClassId,
    });

    const classAFileId = randomUUID();
    const prerequisiteFileId = randomUUID();
    const classBFileId = randomUUID();
    const pendingFileId = randomUUID();
    const failedFileId = randomUUID();

    await db.insert(files).values([
      {
        id: classAFileId,
        classId: classAId,
        uploadedBy: uploaderId,
        name: "class-a.txt",
        storagePath: `integration/${classAFileId}`,
        kind: "notes",
        status: "ready",
      },
      {
        id: prerequisiteFileId,
        classId: prerequisiteClassId,
        uploadedBy: uploaderId,
        name: "prerequisite.txt",
        storagePath: `integration/${prerequisiteFileId}`,
        kind: "lecture_notes",
        status: "ready",
      },
      {
        id: classBFileId,
        classId: classBId,
        uploadedBy: uploaderId,
        name: "class-b.txt",
        storagePath: `integration/${classBFileId}`,
        kind: "notes",
        status: "ready",
      },
      {
        id: pendingFileId,
        classId: classAId,
        uploadedBy: uploaderId,
        name: "pending.txt",
        storagePath: `integration/${pendingFileId}`,
        kind: "notes",
        status: "pending",
      },
      {
        id: failedFileId,
        classId: classAId,
        uploadedBy: uploaderId,
        name: "failed.txt",
        storagePath: `integration/${failedFileId}`,
        kind: "notes",
        status: "failed",
      },
    ]);

    await db.insert(chunks).values([
      {
        id: classAClosestChunkId,
        fileId: classAFileId,
        classId: classAId,
        content: "Closest material from class A",
        embedding: embedding(1, 0),
      },
      {
        id: classAFartherChunkId,
        fileId: classAFileId,
        classId: classAId,
        content: "Farther material from class A",
        embedding: embedding(0, 1),
      },
      {
        id: prerequisiteChunkId,
        fileId: prerequisiteFileId,
        classId: prerequisiteClassId,
        content: "Material from the prerequisite",
        embedding: embedding(0.8, 0.6),
      },
      {
        id: classBChunkId,
        fileId: classBFileId,
        classId: classBId,
        content: "Equally close material from class B",
        embedding: embedding(1, 0),
      },
      {
        id: pendingChunkId,
        fileId: pendingFileId,
        classId: classAId,
        content: "Pending material from class A",
        embedding: embedding(1, 0),
      },
      {
        id: failedChunkId,
        fileId: failedFileId,
        classId: classAId,
        content: "Failed material from class A",
        embedding: embedding(1, 0),
      },
    ]);
  });

  afterAll(async () => {
    await db.delete(classes).where(inArray(classes.id, classIds));
    await db.delete(authUsers).where(inArray(authUsers.id, [uploaderId]));
    await db.$client.end({ timeout: 5 });
    vi.unstubAllEnvs();
  });

  it("never returns chunks from class B when searching class A", async () => {
    const results = await searchChunks(db, [classAId], queryEmbedding, 10);

    expect(results.map(({ id }) => id)).toEqual([
      classAClosestChunkId,
      classAFartherChunkId,
    ]);
    expect(results.map(({ id }) => id)).not.toContain(classBChunkId);
  });

  it("excludes chunks from pending and failed files", async () => {
    const results = await searchChunks(db, [classAId], queryEmbedding, 10);
    const resultIds = results.map(({ id }) => id);

    expect(resultIds).not.toContain(pendingChunkId);
    expect(resultIds).not.toContain(failedChunkId);
  });

  it("respects a positive limit and returns the closest chunk first", async () => {
    const allResults = await searchChunks(db, [classAId], queryEmbedding, 10);
    const limitedResults = await searchChunks(
      db,
      [classAId],
      queryEmbedding,
      1,
    );

    expect(allResults.map(({ id }) => id)).toEqual([
      classAClosestChunkId,
      classAFartherChunkId,
    ]);
    expect(allResults[0].similarity).toBeGreaterThan(allResults[1].similarity);
    expect(limitedResults.map(({ id }) => id)).toEqual([classAClosestChunkId]);
  });

  it("searches a class and its prerequisite without including other classes", async () => {
    const results = await searchChunks(
      db,
      [classAId, prerequisiteClassId],
      queryEmbedding,
      10,
    );
    const resultIds = results.map(({ id }) => id);

    expect(resultIds).toEqual([
      classAClosestChunkId,
      prerequisiteChunkId,
      classAFartherChunkId,
    ]);
    expect(resultIds).not.toContain(classBChunkId);
  });
});
