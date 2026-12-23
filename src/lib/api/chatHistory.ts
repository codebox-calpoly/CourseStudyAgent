import { z } from "zod";
import { chatRequest } from "./chatTransport";
import { citationSchema } from "./chatStream";
const conversationSchema = z.object({
  id: z.string(),
  createdAt: z.string(),
  preview: z.string(),
});
const messageSchema = z.object({
  messageId: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  createdAt: z.string(),
  citations: z.array(citationSchema),
});
export type Conversation = z.infer<typeof conversationSchema>;
export type HistoryMessage = z.infer<typeof messageSchema>;
export async function listConversations(classId: string, signal?: AbortSignal) {
  return z
    .array(conversationSchema)
    .parse(
      await (
        await chatRequest(
          `/api/classes/${encodeURIComponent(classId)}/conversations`,
          { signal },
        )
      ).json(),
    );
}
export async function loadConversation(id: string, signal?: AbortSignal) {
  return z
    .array(messageSchema)
    .parse(
      await (
        await chatRequest(
          `/api/conversations/${encodeURIComponent(id)}/messages`,
          { signal },
        )
      ).json(),
    );
}
