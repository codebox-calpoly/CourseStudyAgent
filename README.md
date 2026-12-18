# Shared Course Study Agent

A shared AI study agent for Cal Poly classes, built by CodeBox.

## Overview

### Purpose

General AI chatbots don't know what your professor actually tests. This project aims to give each class its own agent. It learns from what students share: notes, lab rubrics, released exams and tips from lecture. Students get answers that come with sources, practice exams written like their professor's, and better predictions after every exam. Each student's own chats stay private.

### Team

- [Isaiah Rivera](https://www.linkedin.com/in/rivera-isaiah/) - Project Manager
- [Snehil Kakani](https://www.linkedin.com/in/snehilkakani) - Tech Lead
- [First Last](https://www.linkedin.com/) - Tech Lead
- [First Last](https://www.linkedin.com/) - Tech Lead
- [First Last](https://www.linkedin.com/) - Designer
- [First Last](https://www.linkedin.com/) - Developer
- [Kayla McCulloch](www.linkedin.com/in/kmccul) - Developer
- [Ishika Jain](https://www.linkedin.com/in/ishika-jain-973686215/) - Designer
- [Aanya Chauhan](https://www.linkedin.com/in/aanya-v-chauhan/) - Developer
- [Harold Huynh](https://www.linkedin.com/in/haroldhuynh) - Developer

- [Namit Jain](https://github.com/NamitJain421) - Developer

## Contributing

Visit [contributing.md](docs/contributing.md) on info for how to contribute to this repo.

## Getting Started

Requires Node 22+ and [pnpm](https://pnpm.io/installation).

```bash
pnpm install
cp .env.example .env.local   # ask a tech lead for values
pnpm dev                     # http://localhost:3000
```

Before opening a PR: `pnpm lint && pnpm typecheck && pnpm test && pnpm format`. CI runs lint, format check, typecheck and tests.

Layout: `src/app` (routes), `src/components` (UI), `src/lib` (shared helpers), `src/server` (backend-only code: db, parsing, retrieval).

### Local Inngest

Add `INNGEST_DEV=1` to `.env.local`, then run the app and Inngest Dev Server
in separate terminals:

```bash
pnpm dev
```

```bash
npx --ignore-scripts=false inngest-cli@latest dev -u http://localhost:3000/api/inngest
```

Open `http://localhost:8288` to inspect registered functions, events, and
runs. If Next.js uses a different port, change `3000` in the Inngest command.
Local development does not require `INNGEST_EVENT_KEY` or
`INNGEST_SIGNING_KEY`; use real keys in production.

For a local PDF ingestion check without AI Gateway, also set
`MOCK_INGEST_EMBEDDINGS=1` in `.env.local` before starting `pnpm dev`. In
development with `INNGEST_DEV=1`, the job stores fixed, nonzero 1536-dimensional
vectors and can reach `ready` without `AI_GATEWAY_API_KEY`. These vectors only
exercise the upload and ingestion flow; they do not provide meaningful search
results. Leave the mock setting unset for real embeddings.

### API mock

After `pnpm install`, run `pnpm mock` to serve the examples in
[`docs/openapi.yaml`](docs/openapi.yaml) at `http://127.0.0.1:4010`.
No database, Supabase account, AI key, or real session is needed.
Stop it with Ctrl+C; restart it after editing the specification.

The backend uses Supabase session cookies, matching #62. Same-origin browser
requests send those automatically; do not add an Authorization header. Supabase
manages the real cookie names and values.

For the mock, send `Cookie: sb-project-ref-auth-token=mock-user` and
`Accept: application/json`. This is an illustrative cookie name and fake value,
not a real Supabase session. POST and PUT bodies also need `Content-Type: application/json`.
A missing or empty mock session cookie returns 401, and an Authorization header
alone is not accepted. The mock does not verify real sessions or class membership.
Use `Prefer: code=403` to simulate a forbidden response,
or select another documented error with `code=400`, `code=401`, or `code=429`.
Chat also supports `code=409` for a retry-key conflict and `code=503` for an unavailable backend.
Errors use `{ error: string }`, including malformed JSON requests.
The small wrapper around Prism preserves that error format. The bare Prism CLI
returns an object inside `error` for malformed JSON, which differs from this API's contract.

For example, open the mock origin `http://127.0.0.1:4010` in a browser and run
this in that page's console to set a fake cookie and fetch the examples:

```js
document.cookie = "sb-project-ref-auth-token=mock-user; Path=/; SameSite=Lax";
const response = await fetch("http://127.0.0.1:4010/api/classes", {
  credentials: "include",
  headers: { Accept: "application/json" },
});
const classes = await response.json();
```

For a frontend on another port, use the same hostname (`127.0.0.1` for both)
and `credentials: "include"` so the browser can send the fake cookie. The mock
permits credentialed requests from localhost and 127.0.0.1 development origins.
Browsers manage the Cookie header; frontend fetch code cannot set it directly.

Responses are fixed examples. Creating classes or voting does not persist data,
upload URLs do not accept bytes, and upload statuses do not advance over time.
Chat requests require `{ message, idempotencyKey, conversationId? }`. Use a new
key for each question and reuse it unchanged on retries. The stateless mock
does not save keys or detect conflicts; use `Prefer: code=409` to simulate one.
Its default JSON response is a mock-only convenience. With `Accept: text/event-stream`,
it sends static `message`, `citations`, and `done` events matching the #44 draft.
The backend draft buffers validated answers rather than streaming live tokens;
its public route currently returns 503 while integrations are pending. The API
contract remains a draft pending review.

### Environment validation

Call `getEnv()` from `src/lib/env.ts` when server-side configuration is needed.
It validates `DATABASE_URL`, `AI_GATEWAY_API_KEY`, and `AUTH_SECRET`, reporting all
missing or empty values together without including secrets in errors. Validation
runs only when called, not at import time. Next.js loads `.env.local`; the helper
itself does not read files. Unit tests pass sample values directly and need no
real credentials.

### Local database

For a fresh clone, install [Docker Desktop](https://www.docker.com/products/docker-desktop/)
and the [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started),
then start Docker. After `pnpm install`, run:

```bash
pnpm db:start
```

`pnpm db:start` applies every committed migration in `supabase/migrations`, so
a fresh local database gets all application tables and pgvector before the
`chunks.embedding` column is created. Copy the local `DATABASE_URL` from
`.env.example` to `.env.local`. Use `pnpm db:generate` after schema changes,
`pnpm db:reset` to recreate the local database and reapply every migration, and
`pnpm db:stop` when finished. The migration files are for local Supabase only;
this repository does not link to a hosted Supabase project.

`pnpm db:reset` also loads `supabase/seed.sql` with fictional local fixtures:

| Class                                                    | ID                                     | Members                       |
| -------------------------------------------------------- | -------------------------------------- | ----------------------------- |
| Fictional Studies 201 (class 1)                          | `20000000-0000-4000-8000-000000000001` | professor, student1, student2 |
| Fictional Studies 101 (class 2, prerequisite of class 1) | `20000000-0000-4000-8000-000000000002` | student3                      |

The accounts are `professor@calpoly.edu` (`10000000-0000-4000-8000-000000000001`),
`student1@calpoly.edu` (`10000000-0000-4000-8000-000000000002`),
`student2@calpoly.edu` (`10000000-0000-4000-8000-000000000003`), and
`student3@calpoly.edu` (`10000000-0000-4000-8000-000000000004`). These
are fictional local fixtures. Class 1 has join code `STUDY2` (expires December 31, 2030 UTC) and expired
code `OLD234` (expired January 1, 2020 UTC). It also has files of each kind,
ready chunks with fixed unit-vector embeddings, two tips and student votes.
The seeded file records have no storage objects, so downloading them fails.

To call authenticated routes as a seeded user without Azure, start the local
Supabase stack and run the app on `http://127.0.0.1:3000` with
`NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321` and the local
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` from `supabase status`. Then run:

```bash
node scripts/seed-session.mjs student1
```

Choose `professor`, `student1`, `student2`, or `student3`. The script verifies a
one-hour local session and prints a browser-console command and a curl cookie.
Paste the browser command on `http://127.0.0.1:3000`, or use the printed `-b`
argument with curl. The script signs tokens using the local Supabase JWT secret;
these sessions do not refresh, so rerun it after expiry. Treat the printed
cookie as a credential and use it only with your local stack. Normal sign-in
still uses Azure.

The private local `course-files` bucket limits uploads to 25 MiB and the MIME
types in `src/lib/validateUpload.ts`. To check its settings after starting or
resetting Supabase, query `storage.buckets` in Studio's SQL editor:

```sql
select id, public, file_size_limit, allowed_mime_types
from storage.buckets where id = 'course-files';
```

The expected limit is `26214400` bytes and `public` is false.

The RLS isolation tests require the local database and fail if `DATABASE_URL`
is missing or the database is unavailable. Export the local URL in your shell
before running `pnpm test` (the test runner does not load `.env.local`):

```bash
export DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
pnpm test
```

The migration creates a private `course-files` storage bucket. File objects
are readable only when their object name matches an authorized file's
`storage_path`. Storage paths must be unique; the migration will fail if
existing file rows have duplicate paths. Client database writes are denied;
trusted server operations use the service role.

`chunks.embedding` has an HNSW index using `vector_cosine_ops` for cosine
distance. Retrieval should order by `embedding <=> query_vector` ascending and
use a `LIMIT`; cosine similarity is `1 - distance`. Other distance operators
need their own matching indexes. HNSW is approximate: it trades recall for
speed, and costs additional storage, build time, and insert/update work.
When PostgreSQL uses HNSW, filtering by class can leave fewer than the requested
number of matches because the filter is applied to the index's candidates. With
pgvector 0.8.0 or later, `SET LOCAL hnsw.iterative_scan = 'strict_order'` inside
the search transaction lets the index scan more candidates when needed while
preserving distance order. Increasing `hnsw.ef_search` can also improve recall;
both settings can increase query work and latency, and iterative scans remain
subject to scan limits. Measure result counts, recall, and performance on
representative data, and use exact search when necessary. PostgreSQL may instead
choose an exact filtered plan, so inspect `EXPLAIN` when evaluating a query.
Cosine indexes omit zero vectors, so embeddings and query vectors must be
nonzero for indexed retrieval. The migration creates the index non-concurrently,
which can block writes while it builds on an existing table.

### AI helpers

`src/server/ai.ts` uses AI SDK v7 through AI Gateway. For live calls, set
`AI_GATEWAY_API_KEY` and the tech-lead-selected Gateway model ID in `CHAT_MODEL`.
There is no default chat model until that choice is made. Missing `CHAT_MODEL`
fails only when a default chat call is requested, not when importing helpers.
Model configuration is read and Zod-validated on each default call.
Both helpers accept an optional final `{ abortSignal }` argument and enforce a
30-second request timeout; answers are capped at 2048 output tokens.
`embedTexts` uses `openai/text-embedding-3-small` and checks for 1536 finite values
per vector. `answerQuestion` uses the prompt builder and returns source mappings
alongside any invalid citation numbers; citations are references, not proof that
an answer is supported. Tests inject SDK mock models and need no API key.

Citations use individual `[n]` references. Grouped `[1, 2]` and range `[1-3]`
forms are explicitly prohibited by the prompt and are not parsed.

### Manual local Storage check

Start local Supabase with `pnpm db:start` and apply the current migrations. The
25 MiB bucket limit is supplied by issue #71 (PR #91); include that migration
when checking the limit. Set `NEXT_PUBLIC_SUPABASE_URL` and
`SUPABASE_SERVICE_ROLE_KEY` in `.env.local` from `supabase status`. Keep the
service role key server-side and never commit it.

With the application running and a signed-in class member, send a `POST` to
`/api/classes/<class-id>/uploads` with JSON containing the small file's `name`,
MIME `type`, and byte `size`. Upload the file bytes with an HTTP `PUT` to the
returned `uploadUrl`, using the matching content type. From a server-only
script, call `downloadFile(createStorageClient(), storagePath)` for the
pending file's stored path and compare the bytes with the original. Remove the
test file and pending database record afterwards. This checks Storage; the
completion route and ingestion event depend on issue #67.
