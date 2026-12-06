# Conversation history (#69)

Both GET endpoints are implemented with the merged Supabase `requireUser` adapter and the shared `requireMember(db, userId, classId)` primitive:

- `GET /api/classes/{id}/conversations`: only the signed-in user's class conversations, newest first; previews use the first user message capped at 80 Unicode code points.
- `GET /api/conversations/{conversationId}/messages`: oldest-first messages and citations; ownership is filtered before membership lookup. Missing and foreign conversations return the same 404. Former members get 403.

Signed-out requests return 401; unexpected configuration/database failures return a generic 503. Auth and database configuration are read per request, not at module import. Routes require the real Supabase settings and migrations to serve live data.

Citations use `presentCitation`, shared with live chat and retry replay. Classmates' filenames and uploader identities are never returned in citation metadata. Empty conversations return empty previews/lists. Equal timestamps use a stable ID tie-breaker.

Tests exercise real rows with embedded PostgreSQL plus the exported GET adapters with mocked sessions. Real Microsoft sign-in and a local Supabase end-to-end run remain deployment validation steps. The new shared membership primitive implements the helper requested by #65, but does not implement or close that issue's unrelated class routes.

The shared citation formatter was extracted without changing persistence. Separately, #80 aligns chat-store inserts with #47's newly required class_id columns. Its same-class citation foreign keys also require an agreed policy for prerequisite-class citations before live chat can be enabled.

## Draft OpenAPI differences

Issue #69 explicitly requires conversation entries `{ id, createdAt, preview }` and 404 for foreign/missing conversations. The unmerged #75 spec still has conversationId without previews and says 403 for inaccessible conversations; it needs alignment with the newer issue. Message entries use the spec’s messageId field. No source identifiers or ownership fields are exposed.
