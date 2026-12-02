ALTER TABLE "message_citations" DROP CONSTRAINT "message_citations_message_id_messages_id_fk";
--> statement-breakpoint
ALTER TABLE "message_citations" DROP CONSTRAINT "message_citations_chunk_id_chunks_id_fk";
--> statement-breakpoint
ALTER TABLE "messages" DROP CONSTRAINT "messages_conversation_id_conversations_id_fk";
--> statement-breakpoint
-- Backfill existing rows before requiring class IDs. Existing cross-class citations fail validation below.
ALTER TABLE "messages" ADD COLUMN "class_id" uuid;--> statement-breakpoint
UPDATE "messages" SET "class_id" = "conversations"."class_id"
FROM "conversations" WHERE "messages"."conversation_id" = "conversations"."id";--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "class_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "message_citations" ADD COLUMN "class_id" uuid;--> statement-breakpoint
UPDATE "message_citations" SET "class_id" = "messages"."class_id"
FROM "messages" WHERE "message_citations"."message_id" = "messages"."id";--> statement-breakpoint
ALTER TABLE "message_citations" ALTER COLUMN "class_id" SET NOT NULL;--> statement-breakpoint
-- PostgreSQL requires the referenced unique constraints before adding these foreign keys.
ALTER TABLE "chunks" ADD CONSTRAINT "chunks_id_class_id_unique" UNIQUE("id","class_id");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_id_class_id_unique" UNIQUE("id","class_id");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_id_class_id_unique" UNIQUE("id","class_id");--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_class_id_conversations_id_class_id_fk" FOREIGN KEY ("conversation_id","class_id") REFERENCES "public"."conversations"("id","class_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_citations" ADD CONSTRAINT "message_citations_message_id_class_id_messages_id_class_id_fk" FOREIGN KEY ("message_id","class_id") REFERENCES "public"."messages"("id","class_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_citations" ADD CONSTRAINT "message_citations_chunk_id_class_id_chunks_id_class_id_fk" FOREIGN KEY ("chunk_id","class_id") REFERENCES "public"."chunks"("id","class_id") ON DELETE cascade ON UPDATE no action;
