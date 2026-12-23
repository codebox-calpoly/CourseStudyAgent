import { z } from "zod";
import { ApiError, chatRequest } from "./chatTransport";
export { ApiError } from "./chatTransport";

export const citationSchema = z.object({
  number: z.number().int().positive(),
  label: z.string(),
  date: z.string(),
});
export type ChatCitation = z.infer<typeof citationSchema>;
const schemas = {
  message: z.object({ text: z.string() }),
  citations: z.object({ citations: z.array(citationSchema) }),
  suggestion: z.object({
    content: z.string(),
    topic: z.string(),
    stance: z.enum(["on_exam", "not_on_exam", "info"]),
  }),
  done: z.object({
    conversationId: z.string().min(1),
    label: z.string().optional(),
  }),
};
export type ChatEvent = {
  [K in keyof typeof schemas]: { type: K; data: z.infer<(typeof schemas)[K]> };
}[keyof typeof schemas];
export type ChatInput = {
  classId: string;
  message: string;
  idempotencyKey: string;
  conversationId?: string;
};
export type ChatOptions = {
  signal?: AbortSignal;
  onEvent?: (event: ChatEvent) => void;
};

/** Decode complete SSE frames, including UTF-8 characters and CRLF split across reads. */
export async function sendChat(
  input: ChatInput,
  options: ChatOptions = {},
): Promise<ChatEvent[]> {
  const { classId, ...body } = input;
  const response = await chatRequest(
    `/api/classes/${encodeURIComponent(classId)}/chat`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify(body),
      signal: options.signal,
    },
  );
  if (
    !response.body ||
    !response.headers.get("content-type")?.includes("text/event-stream")
  )
    throw new ApiError(502, "The assistant returned an invalid stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const events: ChatEvent[] = [];
  let buffer = "";
  let phase = 0;
  let completed = false;
  function frame(raw: string) {
    let type = "message";
    const data: string[] = [];
    for (const line of raw.split(/\r\n|\r|\n/)) {
      if (line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
      if (field === "event") type = value;
      if (field === "data") data.push(value);
    }
    if (!data.length || !Object.hasOwn(schemas, type)) return;
    const key = type as keyof typeof schemas;
    const validOrder =
      (key === "message" && phase === 0) ||
      (key === "citations" && phase === 1) ||
      (key === "suggestion" && phase === 2) ||
      (key === "done" && (phase === 2 || phase === 3));
    if (!validOrder)
      throw new ApiError(502, "The assistant returned events out of order.");
    let event: ChatEvent;
    try {
      event = {
        type: key,
        data: schemas[key].parse(JSON.parse(data.join("\n"))),
      } as ChatEvent;
    } catch {
      throw new ApiError(502, "The assistant returned an invalid event.");
    }
    phase = key === "done" ? 4 : phase + 1;
    completed = key === "done";
    events.push(event);
    options.onEvent?.(event);
  }
  try {
    while (!completed) {
      const { value, done } = await reader.read();
      buffer += done
        ? decoder.decode()
        : decoder.decode(value, { stream: true });
      // A bound prevents unbounded buffering of a broken upstream response.
      if (buffer.length > 1_000_000)
        throw new ApiError(502, "The assistant response is too large.");
      let boundary: RegExpExecArray | null;
      while (!completed && (boundary = /\r\n\r\n|\n\n|\r\r/.exec(buffer))) {
        frame(buffer.slice(0, boundary.index));
        buffer = buffer.slice(boundary.index + boundary[0].length);
      }
      if (done) break;
    }
    if (!completed)
      throw new ApiError(502, "The response ended early. Retry your question.");
    return events;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
