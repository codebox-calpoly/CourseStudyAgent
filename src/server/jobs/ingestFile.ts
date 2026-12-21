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
  replaceFileChunks(fileId: string, chunks: ChunkToSave[]): Promise<boolean>;

  setFileStatus(fileId: string, status: FileStatus): Promise<boolean>;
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

        if (file === null) return { status: "deleted" as const };

        if (file.status === "ready") {
          return { status: "already-ready" as const };
        }

        const fileWasDeleted = async () =>
          (await database.loadFile(fileId)) === null;

        try {
          const bytes = await downloadFile(file.storagePath);
          if (await fileWasDeleted()) return { status: "deleted" as const };

          const mimeType = await detectFileType(bytes);

          if (mimeType === null) {
            throw new NonRetriableError("Unsupported file type");
          }

          const sections = await extractText(bytes, mimeType);
          if (await fileWasDeleted()) return { status: "deleted" as const };

          const texts = sections.flatMap(({ text }) =>
            chunkText(text, CHUNK_SIZE, CHUNK_OVERLAP),
          );

          if (texts.length === 0) {
            throw new NonRetriableError("The file contains no searchable text");
          }

          const embeddings = await embedTexts(texts);
          if (await fileWasDeleted()) return { status: "deleted" as const };

          if (embeddings.length !== texts.length) {
            throw new Error("Expected one embedding per chunk");
          }

          const chunks = texts.map((content, index) => ({
            fileId: file.id,
            classId: file.classId,
            content,
            embedding: embeddings[index],
          }));

          const chunksReplaced = await database.replaceFileChunks(
            file.id,
            chunks,
          );
          if (!chunksReplaced) return { status: "deleted" as const };

          const markedReady = await database.setFileStatus(fileId, "ready");
          if (!markedReady) return { status: "deleted" as const };

          return { status: "ready" as const, chunkCount: chunks.length };
        } catch (error) {
          if (await fileWasDeleted()) return { status: "deleted" as const };
          throw error;
        }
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
    return getDb().transaction(async (transaction) => {
      const [file] = await transaction
        .select({ id: filesTable.id })
        .from(filesTable)
        .where(eq(filesTable.id, fileId))
        .for("update")
        .limit(1);

      if (!file) return false;

      await transaction
        .delete(chunksTable)
        .where(eq(chunksTable.fileId, fileId));

      if (chunksToSave.length > 0) {
        await transaction.insert(chunksTable).values(chunksToSave);
      }
      return true;
    });
  },
  async setFileStatus(fileId, status) {
    const updated = await getDb()
      .update(filesTable)
      .set({ status })
      .where(eq(filesTable.id, fileId))
      .returning({ id: filesTable.id });
    return updated.length > 0;
  },
};

export const ingestFile = createIngestFile({
  inngest,
  database,
  downloadFile: (path) => downloadFile(createStorageClient(), path),
  embedTexts: selectIngestEmbedder(),
});
