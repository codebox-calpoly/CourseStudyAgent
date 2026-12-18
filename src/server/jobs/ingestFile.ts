import { chunkText } from "@/lib/chunk";
import { EMBEDDING_DIMENSIONS } from "@/lib/aiConfig";
import { embedTexts as defaultEmbedTexts } from "@/server/ai";
import { getDb } from "@/server/db";
import { chunks as chunksTable, files as filesTable } from "@/server/db/schema";
import { inngest } from "@/server/inngest/client";
import { createStorageClient, downloadFile } from "@/server/storage";
import { detectFileType } from "@/server/upload/detectFileType";
import { extractText } from "@/server/upload/extractText";
import { eq } from "drizzle-orm";
import { Inngest, NonRetriableError } from "inngest";

export const CHUNK_SIZE = 1000;
export const CHUNK_OVERLAP = 150;

/** Nonzero vectors for local ingestion smoke checks; they carry no semantic meaning. */
export async function mockEmbedTexts(texts: string[]): Promise<number[][]> {
  return texts.map(() => {
    const vector = Array<number>(EMBEDDING_DIMENSIONS).fill(0);
    vector[0] = 1;
    return vector;
  });
}

export function selectIngestEmbedder(
  env: NodeJS.ProcessEnv = process.env,
): typeof defaultEmbedTexts {
  return env.NODE_ENV === "development" &&
    env.INNGEST_DEV === "1" &&
    env.MOCK_INGEST_EMBEDDINGS === "1"
    ? mockEmbedTexts
    : defaultEmbedTexts;
}

export type FileStatus = "pending" | "ready" | "failed";

export type IngestibleFile = {
  id: string;
  classId: string;
  storagePath: string;
  status: FileStatus;
};

export type ChunkToSave = {
  fileId: string;
  classId: string;
  content: string;
  embedding: number[];
};

export type IngestFileDatabase = {
  loadFile(fileId: string): Promise<IngestibleFile | null>;

  /**
   * Atomically replace the chunks for this file. Replacing instead of blindly
   * inserting makes this write safe to repeat after a timeout or duplicate
   * event.
   */
  replaceFileChunks(fileId: string, chunks: ChunkToSave[]): Promise<void>;

  setFileStatus(fileId: string, status: FileStatus): Promise<void>;
};

export type IngestFileDependencies = {
  inngest: Inngest;
  database: IngestFileDatabase;
  downloadFile(storagePath: string): Promise<Uint8Array>;
  embedTexts?: typeof defaultEmbedTexts;
};

function readFileId(data: unknown): string {
  if (
    typeof data !== "object" ||
    data === null ||
    !("fileId" in data) ||
    typeof data.fileId !== "string" ||
    data.fileId.length === 0
  ) {
    throw new NonRetriableError("The ingest event must contain a fileId");
  }

  return data.fileId;
}

/** Create the background job with replaceable database, storage, and AI dependencies. */
export function createIngestFile({
  inngest,
  database,
  downloadFile,
  embedTexts = defaultEmbedTexts,
}: IngestFileDependencies) {
  return inngest.createFunction(
    {
      id: "ingest-file",
      triggers: { event: "file/ingest.requested" },
      // Inngest counts retries after the initial attempt.
      retries: 2,
      concurrency: {
        limit: 1,
        key: "event.data.fileId",
      },
      onFailure: async ({ event, step }) => {
        const fileId = readFileId(event.data.event.data);

        await step.run("mark-file-failed", () =>
          database.setFileStatus(fileId, "failed"),
        );
      },
    },
    async ({ event, step }) => {
      const fileId = readFileId(event.data);

      return step.run("process-file", async () => {
        const file = await database.loadFile(fileId);

        if (file === null) {
          throw new NonRetriableError(`File ${fileId} does not exist`);
        }

        if (file.status === "ready") {
          return { status: "already-ready" as const };
        }

        const bytes = await downloadFile(file.storagePath);
        const mimeType = await detectFileType(bytes);

        if (mimeType === null) {
          throw new NonRetriableError("Unsupported file type");
        }

        const sections = await extractText(bytes, mimeType);
        const texts = sections.flatMap(({ text }) =>
          chunkText(text, CHUNK_SIZE, CHUNK_OVERLAP),
        );

        if (texts.length === 0) {
          throw new NonRetriableError("The file contains no searchable text");
        }

        const embeddings = await embedTexts(texts);

        if (embeddings.length !== texts.length) {
          throw new Error("Expected one embedding per chunk");
        }

        const chunks = texts.map((content, index) => ({
          fileId: file.id,
          classId: file.classId,
          content,
          embedding: embeddings[index],
        }));

        await database.replaceFileChunks(file.id, chunks);
        await database.setFileStatus(file.id, "ready");

        return { status: "ready" as const, chunkCount: chunks.length };
      });
    },
  );
}

const database: IngestFileDatabase = {
  async loadFile(fileId) {
    const file = await getDb().query.files.findFirst({
      columns: {
        id: true,
        classId: true,
        storagePath: true,
        status: true,
      },
      where: eq(filesTable.id, fileId),
    });

    return file ?? null;
  },
  async replaceFileChunks(fileId, chunksToSave) {
    await getDb().transaction(async (transaction) => {
      await transaction
        .delete(chunksTable)
        .where(eq(chunksTable.fileId, fileId));

      if (chunksToSave.length > 0) {
        await transaction.insert(chunksTable).values(chunksToSave);
      }
    });
  },
  async setFileStatus(fileId, status) {
    await getDb()
      .update(filesTable)
      .set({ status })
      .where(eq(filesTable.id, fileId));
  },
};

export const ingestFile = createIngestFile({
  inngest,
  database,
  downloadFile: (path) => downloadFile(createStorageClient(), path),
  embedTexts: selectIngestEmbedder(),
});
