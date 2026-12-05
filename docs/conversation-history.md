# Conversation history (#69)

The query and HTTP-handler logic is implemented in `src/server/history/handlers.ts`, with database-backed tests using embedded PostgreSQL. It filters ownership before checking membership, so missing and foreign conversations return the same 404. A former member gets 403. Citations use the shared `presentCitation` function also used by live chat and retry replay.

Production endpoint wiring is pending the real `requireUser` (#41) and `requireMember` (#65) modules. This is a draft and does not yet claim that the two public GET routes are available. Once those merge, compose the handlers with adapters mapping UnauthorizedError to ChatHttpError(401) and ForbiddenError to ChatHttpError(403), then export:

- `handlers.conversations` as GET from `src/app/api/classes/[id]/conversations/route.ts`.
- `handlers.messages` as GET from `src/app/api/conversations/[conversationId]/messages/route.ts`.

Lists are newest first and previews contain the first user message, capped at 80 Unicode code points. Messages are oldest first, with stable ID tie-breaking for equal timestamps. Responses contain no source ownership or private filenames. An empty conversation has an empty preview/message list. The error shape is `{ error: string }`.

The chat store's citation presentation was extracted without changing persistence. Separately, the merged #47 migration now requires `class_id` on messages and citations. The #68 integration must fix those insert statements and verify the final schema before enabling chat. Its same-class citation foreign keys also mean prerequisite-class citations need an agreed storage policy; do not relax those constraints silently.
