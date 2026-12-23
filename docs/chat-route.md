# Chat integration (#68)

This integration branch replaces the placeholder POST with the composed production handler. It includes the pending suggestion implementation from #78 for combined verification. The approved primary model is `openai/gpt-4o-mini`, with `openai/gpt-4.1-mini` as backup. Live calls require `AI_GATEWAY_API_KEY`.

## Integration checklist

- [x] Connect merged class scope and Supabase authentication; UnauthorizedError maps to 401.
- [x] Use shared requireMember from the history PR; ForbiddenError maps to 403. This is the helper portion of #65, not its unrelated class routes.
- [x] Align store inserts with #47's final required class_id fields and retain compound foreign keys (#80).
- [x] Connect merged #49 retrieval (#64). Enrich professorReleased from the trusted files table and validate class scope.
- [x] Connect the contextual classifier from #76 and optional suggestions from #78.
- [x] Export the composed POST and test it with fake external providers; test actual PostgreSQL-backed persistence using PGlite.
- [x] Implement per-token cost calculation with named constants. Unknown prices return null, never zero.
- [x] Configure the models and pricing approved in #68: primary $0.15/$0.60 and backup $0.40/$1.60 per million input/output tokens.
- [ ] Complete review and merging of the combined chat/suggestion implementation (#81 and #78). Issue #74 depends on #68; the other implementation dependencies have merged.
- [x] Approve the optional suggestion SSE event: Snehil approved #79, which merged on December 11, 2026.
- [x] Enable direct prerequisite citations after #83 merged. The database enforces same-class or direct-prerequisite scope and rejects unrelated/transitive classes.
- [x] Run the Supabase acceptance tests with fake session/model adapters in GitHub CI.
- [ ] Validate the real signed-in end-to-end flow after deployment with a live AI Gateway key.

## Contracts for teammate review

`retrieve(classIds: string[], question: string): Promise<Source[]>`, where each source contains `id`, `text`, `fileId`, `fileName`, `uploadedBy`, `professorReleased`, `kind`, `date: Date`, and `similarity`. IDs/ownership are server-only. `date` should prefer the lecture date and fall back to upload date. The retrieval implementation must enforce the supplied class filter.

`classify({ message, recentMessages, files })` uses #44's exact shape, returning `answer`, `hint_only`, `embargoed`, or `confidential`. Files contain only the requesting student's retrieved uploads, with `{ name, kind?, professorReleased, excerpt }`; excerpts are capped at 1,000 characters. `professorReleased` is copied from trusted database metadata, never from request fields or student claims. History is limited to the last ten messages in the authorized conversation.

POST body: `{ message, idempotencyKey, conversationId? }`. Omit `conversationId` for a new conversation and reuse the returned ID for follow-ups. Use a fresh idempotency key for every new question; reuse it unchanged on a retry. Keys are scoped to the user and class. Reusing a key with another message or conversation returns 409.

Errors use `{ error: string }`: 400 malformed input, 401 signed out, 403 nonmember/foreign conversation, 409 key conflict, 429 rate limit, 503 unavailable model/storage/integration.

Successful response is `text/event-stream` in this order: `message`, `citations`, an optional `suggestion`, then `done`. The example below includes a suggestion; it may be absent.

```text
event: message
data: {"text":"Start with a base case. [1]"}

event: citations
data: {"citations":[{"number":1,"label":"a classmate's notes","date":"2026-11-01"}]}

event: suggestion
data: {"content":"The exam skips chapter 4, according to the professor.","topic":"Chapter 4","stance":"not_on_exam"}

event: done
data: {"conversationId":"...","label":"answer"}
```

The optional `suggestion` has `{ content, topic, stance }`, with stance `on_exam`, `not_on_exam` or `info`. It is offered privately after the answer and citations are saved; it is never saved or shared automatically. Only the student's explicit sharing action through `POST /api/classes/{id}/signals` may publish it. Detection is skipped for `embargoed`/`confidential` requests, rejected private-text output, and idempotent replays whose original guardrail result is not stored. The answer and citation frames arrive before detection; a three-second deadline, detector failure, or no tip simply omits `suggestion` and still sends `done`. This event is documented in `docs/openapi.yaml` and was approved in merged PR #79.

Model output is buffered until privacy checks and the database commit. This is SSE delivery of a validated answer, **not live token-by-token generation**. This tradeoff needs review: streaming raw tokens would release unsafe text before it can be rejected and would complicate retries. No partial model answer is emitted on failure.

## Privacy and persistence decisions to review

Private filenames and text are withheld from the answer model; numbered source slots remain intact. Only own/professor-released source text reaches that model. Confidential/embargoed results are replaced with fixed refusals even if a fake model tries to disclose private content. An additional verbatim-overlap check rejects leaked private passages and filenames. That check is not a semantic paraphrase detector; withholding private text is the conservative defense. It limits the ability to learn from classmates' notes and should be reviewed before enabling the route. Fake tests do not prove real-model homework judgments.

The store holds a PostgreSQL transaction and user/class advisory lock during generation to serialize concurrent retries without adding tables beyond #47. It saves the user message, assistant response and citations in that transaction. Citation failure rolls everything back. Model attempts each time out after 30 seconds; primary gets one retry, then backup gets one attempt. Retrieval/classification time is additional. A future durable processing-state design could avoid holding a DB connection during generation. In-memory rate limits apply per process only.

Usage logs cover answer, retrieval-embedding, classifier and tip-detector attempts. SDK callbacks supply known token counts; failed/cancelled attempts may not expose counts and remain null. Approved model prices are converted to per-token USD constants; unknown model overrides still produce null costs.

## Validation

The unit tests use fake dependencies and a transactional database fake to test orchestration, privacy, retry timing, deduplication and rollback contracts. `store.integration.test.ts` additionally exercises actual PostgreSQL foreign-key rollback and duplicate requests when `CHAT_TEST_DATABASE_URL` points to a disposable local database. It also accepts the local `DATABASE_URL` configured in CI, uses temporary tables, and is skipped without a local database URL. The database integration suite checks #83 against the migrated schema. Real sign-in, retrieval, classification and database migration compatibility remain integration checks, not claims made by the unit tests.

## Optional tip suggestion (#74, spec approved)

After the answer and citations commit, eligible new requests may receive one additional SSE event between `citations` and `done`:

```text
event: suggestion
data: {"content":"The exam skips chapter 4, according to the professor.","topic":"Chapter 4","stance":"not_on_exam"}
```

The handler sends the answer and citation frames before waiting for detection. The detector has a three-second deadline; failure, timeout or no detected tip yields no suggestion, and `done` still follows. Detection is skipped for embargoed/confidential results and any answer rejected by the private-text check. Idempotent replays skip detection because the original guardrail label is not stored. Detector usage is logged separately; unknown counts/cost remain null. Suggestions never write to `signals`; only the student's explicit sharing action through #70 may do that.

The corresponding OpenAPI change was approved and merged in #79. Production integration and the approved model configuration were merged in #81, completing #68. Live-provider validation still requires configured deployment credentials.

## Guardrail display (#115, proposed for approval)

The `done` payload includes `label`: `answer`, `hint_only`, `embargoed` or
`confidential`. It reflects the final response, including privacy refusals.
Labels are not stored. Old history shows no note; idempotent replays send
`answer` as the neutral display state because their original label is unknown.
Unknown frontend labels also use the neutral display state. This does not
reclassify old messages or change backend enforcement.

Proposed UI copy (for Snehil's review): "Hints only — This looks like graded
work, so I'll help you work through it without giving the solution.";
"Exam content unavailable — I can't discuss exam contents before the exam
window closes."; "Private material — I can't share another student's private
notes. I can still help explain a concept."
