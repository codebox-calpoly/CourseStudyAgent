import { readFile } from "node:fs/promises";

import { Inngest, NonRetriableError } from "inngest";
import { describe, expect, it, vi } from "vitest";

import {
  createIngestFile,
  ingestFile,
  mockEmbedTexts,
  selectIngestEmbedder,
  type ChunkToSave,
  type FileStatus,
  type IngestFileDatabase,
  type IngestibleFile,
} from "./ingestFile";
import { embedTexts } from "@/server/ai";
import { EMBEDDING_DIMENSIONS } from "@/lib/aiConfig";

vi.mock("server-only", () => ({}));

type Step = {
  run<T>(id: string, handler: () => T | Promise<T>): Promise<T>;
};

type Handler = (context: {
  event: { data: { fileId: string } };
  step: Step;
}) => Promise<unknown>;

type FailureHandler = (context: {
  event: { data: { event: { data: { fileId: string } } } };
  step: Step;
}) => Promise<unknown>;

const step: Step = {
  run: async (_id, handler) => handler(),
};

function createRecordingStep() {
  const ids: string[] = [];
  const results: unknown[] = [];
  const recordingStep: Step = {
    run: async (id, handler) => {
      ids.push(id);
      const result = await handler();
      results.push(result);
      return result;
    },
  };

  return { step: recordingStep, ids, results };
}

function createDatabase(file: IngestibleFile) {
  const savedChunks: ChunkToSave[] = [];
  let currentFile: IngestibleFile | null = file;
  const database: IngestFileDatabase = {
    loadFile: vi.fn(async () => currentFile),
    replaceFileChunks: vi.fn(async (_fileId, chunks) => {
      if (!currentFile) return false;
      savedChunks.splice(0, savedChunks.length, ...chunks);
      return true;
    }),
    setFileStatus: vi.fn(async (_fileId, status) => {
      if (!currentFile) return false;
      currentFile.status = status;
      return true;
    }),
  };

  return {
    database,
    savedChunks,
    deleteFile: () => {
      currentFile = null;
    },
  };
}

function createJob(
  database: IngestFileDatabase,
  overrides: {
    downloadFile?: () => Promise<Uint8Array>;
    embedTexts?: (texts: string[]) => Promise<number[][]>;
  } = {},
) {
  const job = createIngestFile({
    inngest: new Inngest({ id: "ingest-file-test" }),
    database,
    downloadFile:
      overrides.downloadFile ??
      (async () => new TextEncoder().encode("searchable course material")),
    embedTexts:
      overrides.embedTexts ??
      (async (texts) => texts.map(() => [0.1, 0.2, 0.3])),
  });

  return {
    handler: (job as unknown as { fn: Handler }).fn,
    failureHandler: job.opts.onFailure as FailureHandler,
    options: job.opts,
  };
}

function pendingFile(): IngestibleFile {
  return {
    id: "file-1",
    classId: "class-1",
    storagePath: "classes/class-1/file-1.txt",
    status: "pending",
  };
}

describe("ingestFile", () => {
  it("uses valid local vectors only when the explicit dev setting is enabled", async () => {
    const enabled = {
      NODE_ENV: "development",
      INNGEST_DEV: "1",
      MOCK_INGEST_EMBEDDINGS: "1",
    } as const;
    expect(selectIngestEmbedder(enabled)).toBe(mockEmbedTexts);
    expect(selectIngestEmbedder({ ...enabled, NODE_ENV: "production" })).toBe(
      embedTexts,
    );
    expect(
      selectIngestEmbedder({ ...enabled, MOCK_INGEST_EMBEDDINGS: "0" }),
    ).toBe(embedTexts);

    const vectors = await mockEmbedTexts(["first", "second"]);
    expect(vectors).toHaveLength(2);
    expect(vectors[0]).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(vectors[0][0]).toBe(1);
    expect(vectors[0].slice(1).every((value) => value === 0)).toBe(true);
    expect(vectors[1]).toEqual(vectors[0]);
    expect(vectors[1]).not.toBe(vectors[0]);
  });

  it("exports the registered Inngest function", () => {
    expect(ingestFile.id()).toBe("ingest-file");
  });

  it("saves chunks with the class id and marks a good file ready", async () => {
    const file = pendingFile();
    const { database, savedChunks } = createDatabase(file);
    const { handler } = createJob(database);

    await handler({ event: { data: { fileId: file.id } }, step });

    expect(file.status).toBe("ready");
    expect(savedChunks).toEqual([
      {
        fileId: file.id,
        classId: file.classId,
        content: "searchable course material",
        embedding: [0.1, 0.2, 0.3],
      },
    ]);
  });

  it("processes the bundled PDF to ready with local mock embeddings", async () => {
    const file = pendingFile();
    const { database, savedChunks } = createDatabase(file);
    const bytes = new Uint8Array(
      await readFile(
        new URL("../upload/fixtures/known-text.pdf", import.meta.url),
      ),
    );
    const { handler } = createJob(database, {
      downloadFile: async () => bytes,
      embedTexts: mockEmbedTexts,
    });

    await handler({ event: { data: { fileId: file.id } }, step });

    expect(file.status).toBe("ready");
    expect(savedChunks.length).toBeGreaterThan(0);
    expect(
      savedChunks.every(
        (chunk) => chunk.embedding.length === EMBEDDING_DIMENSIONS,
      ),
    ).toBe(true);
  });

  it("processes the maximum 25MB file without returning its contents from the step", async () => {
    const file = pendingFile();
    const { database } = createDatabase(file);
    const maximumFile = new Uint8Array(25 * 1024 * 1024).fill(0x61);
    const downloadFile = vi.fn(async () => maximumFile);
    const { handler } = createJob(database, {
      downloadFile,
      embedTexts: async (texts) => texts.map(() => [0.1]),
    });
    const recording = createRecordingStep();

    await handler({
      event: { data: { fileId: file.id } },
      step: recording.step,
    });

    expect(recording.ids).toEqual(["process-file"]);
    expect(downloadFile).toHaveBeenCalledOnce();
    expect(file.status).toBe("ready");
    expect(
      Buffer.byteLength(JSON.stringify(recording.results[0])),
    ).toBeLessThan(4 * 1024 * 1024);
  });

  it("does not save chunks again when the file is already ready", async () => {
    const file = pendingFile();
    const { database } = createDatabase(file);
    const { handler } = createJob(database);
    const context = { event: { data: { fileId: file.id } }, step };

    await handler(context);
    await handler(context);

    expect(database.replaceFileChunks).toHaveBeenCalledTimes(1);
  });

  it("stops quietly without retrying or marking the file failed when it is deleted during download", async () => {
    const file = pendingFile();
    const { database, savedChunks, deleteFile } = createDatabase(file);
    const downloadFile = vi.fn(async () => {
      deleteFile();
      throw new Error("storage object was removed");
    });
    const { handler } = createJob(database, { downloadFile });

    await expect(
      handler({ event: { data: { fileId: file.id } }, step }),
    ).resolves.toEqual({ status: "deleted" });

    expect(downloadFile).toHaveBeenCalledOnce();
    expect(database.replaceFileChunks).not.toHaveBeenCalled();
    expect(database.setFileStatus).not.toHaveBeenCalled();
    expect(savedChunks).toEqual([]);
  });

  it("configures three total attempts and marks an exhausted job failed", async () => {
    const file = pendingFile();
    const { database } = createDatabase(file);
    const { handler, failureHandler, options } = createJob(database, {
      embedTexts: async () => {
        throw new Error("embedding service unavailable");
      },
    });

    expect(options.retries).toBe(2);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(
        handler({ event: { data: { fileId: file.id } }, step }),
      ).rejects.toThrow("embedding service unavailable");
    }

    await failureHandler({
      event: { data: { event: { data: { fileId: file.id } } } },
      step,
    });

    expect(file.status satisfies FileStatus).toBe("failed");
  });

  it("rejects an unsupported real type and marks the file failed", async () => {
    const file = pendingFile();
    const { database } = createDatabase(file);
    const { handler, failureHandler } = createJob(database, {
      downloadFile: async () => new Uint8Array([0, 1, 2, 3]),
    });

    await expect(
      handler({ event: { data: { fileId: file.id } }, step }),
    ).rejects.toBeInstanceOf(NonRetriableError);

    await failureHandler({
      event: { data: { event: { data: { fileId: file.id } } } },
      step,
    });

    expect(file.status).toBe("failed");
    expect(database.replaceFileChunks).not.toHaveBeenCalled();
  });
});
