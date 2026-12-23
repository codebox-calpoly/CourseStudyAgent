# Conversation history (#69)

Both GET endpoints are implemented with the merged Supabase `requireUser` adapter and the shared `requireMember(db, userId, classId)` primitive:

- `GET /api/classes/{id}/conversations`: only the signed-in user's class conversations, newest first; previews use the first user message capped at 80 Unicode code points.
- `GET /api/conversations/{conversationId}/messages`: oldest-first messages and citations; ownership is filtered before membership lookup. Missing and foreign conversations return the same 404. Former members get 403.

Signed-out requests return 401; unexpected configuration/database failures return a generic 503. Auth and database configuration are read per request, not at module import. Routes require the real Supabase settings and migrations to serve live data.

Citations use `presentCitation`, shared with live chat and retry replay. Classmates' filenames and uploader identities are never returned in citation metadata. Empty conversations return empty previews/lists. Equal timestamps use a stable ID tie-breaker.

Tests exercise real rows with embedded PostgreSQL plus the exported GET adapters with mocked sessions. Real Microsoft sign-in and a local Supabase end-to-end run remain deployment validation steps. The new shared membership primitive implements the helper requested by #65, but does not implement or close that issue's unrelated class routes.

The shared citation formatter is used by history and live chat. Store inserts
include the required class_id fields. Migration #83 allows same-class and direct
prerequisite citations while retaining database scope enforcement.

## Response shapes

Conversation entries are `{ id, createdAt, preview }`. Missing and foreign
conversations return 404, while former members receive 403. Message entries use
`messageId`, `role`, `content`, `createdAt`, and `citations`, as documented in
`docs/openapi.yaml`. No source identifiers or ownership fields are exposed.
The frontend reuses its answer renderer for history, including citation markers
whose sources were deleted. Historical messages do not include guardrail labels.

Citation filenames are visible only to the uploader. Other viewers receive a generic classmate/source-kind label, including for professor-released files; release permits content access, not disclosure of identifying filenames. The shared formatter applies this rule to live answers, retries and history.
