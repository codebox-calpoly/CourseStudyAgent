import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { adaptChatDatabase, createMessageStore } from "./store";
import { createProductionChatHandler } from "./production";
import * as schema from "../db/schema";

// Use the explicit chat URL or CI/local Supabase DATABASE_URL. All tables below
// are connection-local temporary tables, not the application's real tables.
const url = process.env.CHAT_TEST_DATABASE_URL ?? process.env.DATABASE_URL;
it.skipIf(!url)(
  "PostgreSQL rolls back a failed citation and serializes duplicate requests",
  async () => {
    if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(url!).hostname)) {
      throw new Error("Chat integration tests require a local database");
    }
    const client = postgres(url!, { max: 1 });
    const db = drizzle(client, { schema });
    try {
      await db.execute(
        sql`create temporary table conversations (id uuid primary key default gen_random_uuid(), class_id uuid not null, user_id uuid not null, unique(id, class_id))`,
      );
      await db.execute(
        sql`create temporary table messages (id uuid primary key default gen_random_uuid(), created_at timestamptz default now(), conversation_id uuid, class_id uuid not null, role text, content text, idempotency_key text, unique(conversation_id, idempotency_key), unique(id, class_id), foreign key(conversation_id,class_id) references conversations(id,class_id))`,
      );
      await db.execute(
        sql`create temporary table files (id uuid primary key, name text, kind text, taught_on date, created_at timestamptz default now(), uploaded_by uuid, professor_released boolean)`,
      );
      await db.execute(
        sql`create temporary table chunks (id uuid primary key, file_id uuid references files(id), class_id uuid not null, unique(id,class_id))`,
      );
      await db.execute(
        sql`create temporary table message_citations (message_id uuid, chunk_id uuid, class_id uuid not null, citation_number integer, unique(message_id,citation_number), foreign key(message_id,class_id) references messages(id,class_id), foreign key(chunk_id,class_id) references chunks(id,class_id))`,
      );
      const input = {
        userId: randomUUID(),
        classId: randomUUID(),
        message: "Explain recursion",
        idempotencyKey: "retry-key",
      };
      const chunkId = randomUUID();
      const fileId = randomUUID();
      const result = {
        text: "A concept [1]",
        citations: [
          { chunkId, number: 1, label: "own.pdf", date: "2026-11-01" },
        ],
      };
      const store = createMessageStore(adaptChatDatabase(db));
      await expect(store(input, async () => result)).rejects.toThrow();
      expect(await db.execute(sql`select * from messages`)).toHaveLength(0);
      expect(await db.execute(sql`select * from conversations`)).toHaveLength(
        0,
      );
      await db.execute(
        sql`insert into files (id,name,kind,taught_on,uploaded_by,professor_released) values (${fileId},'own.pdf','notes','2026-11-01',${input.userId},false)`,
      );
      await db.execute(
        sql`insert into chunks (id,file_id,class_id) values (${chunkId},${fileId},${input.classId})`,
      );
      const respond = vi.fn(async () => result);
      const [first, second] = await Promise.all([
        store(input, respond),
        store(input, respond),
      ]);
      expect(first).toEqual(second);
      expect(respond).toHaveBeenCalledTimes(1);
      expect(await db.execute(sql`select * from messages`)).toHaveLength(2);
      expect(
        await db.execute(sql`select * from message_citations`),
      ).toHaveLength(1);
      const otherUser = randomUUID();
      await db.execute(
        sql`update files set uploaded_by = ${otherUser} where id = ${fileId}`,
      );
      const handler = createProductionChatHandler({
        requireUser: async () => ({ id: input.userId }),
        isMember: async () => true,
        checkRateLimit: () => true,
        getClassScope: async () => [input.classId],
        retrieve: async () => [
          {
            id: chunkId,
            text: "Private source text",
            fileId,
            fileName: "own.pdf",
            uploadedBy: otherUser,
            professorReleased: false,
            kind: "notes",
            date: new Date("2026-11-01"),
            similarity: 0.9,
          },
        ],
        classify: async () => "answer",
        answer: async () => ({
          text: "A concept [1]",
          inputTokens: 1,
          outputTokens: 1,
        }),
        detectSignal: async () => null,
        saveMessage: store,
        logUsage: () => {},
        primaryModel: "fake/primary",
        backupModel: "fake/backup",
        estimateCost: () => null,
      });
      const response = await handler(
        new Request("http://localhost/chat", {
          method: "POST",
          body: JSON.stringify({
            message: "Explain recursion",
            idempotencyKey: "route-key",
          }),
        }),
        { params: Promise.resolve({ id: input.classId }) },
      );
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).toContain("event: done");
      expect(body).toContain("a classmate's notes");
      expect(body).toContain("2026-11-01");
      expect(body).not.toContain("own.pdf");
      expect(await db.execute(sql`select * from messages`)).toHaveLength(4);
      expect(
        await db.execute(sql`select * from message_citations`),
      ).toHaveLength(2);
    } finally {
      await client.end({ timeout: 5 });
    }
  },
);
