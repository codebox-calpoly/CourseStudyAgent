# Clove chat draft (#112–#116)

The chat reader is proposed in #118. The screen branch combines it with #81's
production integration so the whole flow can be verified. No changes are made
to the shared class layout, signed-in layout, or `src/components/ui`.

## Implemented

- #112: `sendChat` decodes split UTF-8 and SSE frames, validates event order and
  payloads, retains HTTP status/message, handles 401 in one place, sends cookies,
  and rejects a stream without `done`. `NEXT_PUBLIC_API_BASE_URL` supports the
  existing mock server.
- #113: questions, whole-answer delivery, thinking state, keyboard input,
  disabled duplicate sends, plain-language errors, and retries using the exact
  original request/key. Follow-ups send the conversation ID returned by `done`.
- #114: Markdown and KaTeX, styled code, numbered citation links and source lists.
  Raw HTML and remote Markdown images are not rendered. Extra citation metadata
  is stripped. Missing citations remain text; invalid math falls back to text.
- #115: `done.label` describes the delivered answer, including privacy refusals.
  Hints and refusals get explanatory notes. Unknown labels are neutral. No labels
  are persisted; old history and idempotent replays have no historical policy
  information. Replays send the neutral `answer` display value. The new field,
  replay display behavior and proposed wording need spec approval.
- #116: topic list, selecting history, new chat, URL `?c=...`, refresh/back/forward,
  loading/error/empty states, and 404 feedback. Switching topics cancels pending
  loads/answers and ignores stale results. React Strict Mode refresh is tested.

## Remaining shared integration

The user explicitly approved building this isolated draft while #95, #106,
#107 and #109 remain unimplemented. These are integration dependencies, not
claims that the shared shell has been completed.

1. #95: provide `<div id="chat-personal-topics" />` under Personal, or agree on
   an equivalent slot API. The chat uses a portal when this slot is present.
   Otherwise the draft displays its own topic-only rail. The class header,
   Shared count, Files link, prerequisites and Back to lobby remain owned by
   #95; this draft does not invent those shared controls.
2. #107: replace the scoped draft styles/native controls with the shared theme,
   Button, Textarea and status components once available. Figma Midfi V8/V9 was
   inspected; final visual approval with the complete class shell is pending.
   `brand.ts` holds the single `Clove` name for these components and page title.
3. #109: consolidate `chatTransport.ts` and `chatHistory.ts` into the shared
   API client. The temporary boundary matches the requested status/message
   `ApiError`, cookie, base-URL and 401 redirect behavior.
4. #106: the component tests opt into jsdom per file, using the exact four test
   dependencies requested by #106. No server-test environment was changed.
   Consolidate setup with the shared test infrastructure when it lands.

## Dependencies and tests

Runtime additions are exactly #114's four packages: `react-markdown`,
`remark-math`, `rehype-katex`, `katex`. Development-only additions are
`@testing-library/react`, `@testing-library/user-event`,
`@testing-library/jest-dom`, and `jsdom` for the approved isolated test setup.
No component or syntax-highlighting library was added.

Run `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm format:check` and
`pnpm build`. The repository's DB tests need local Supabase; GitHub CI provides
it. Component/stream tests use fake services and require no real AI keys.

For browser testing, use the README's mock-cookie instructions, `pnpm mock`,
and `NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:4010 pnpm dev`. Keep the browser
and mock on the same hostname so the mock session cookie is sent. Open
`/classes/11111111-1111-4111-8111-111111111111/chat`. The mock is static and does
not persist newly typed questions. Use the seeded Supabase session for actual
persistence checks. No mock authentication route is included in the app.

Browser verification covered question/answer delivery, citation navigation,
refresh restoring history, opening topics, New chat, and narrow-screen layout.
A temporary component fixture verified math/code and all guardrail notes; it
was removed after capture. These screenshots show mock data, not live AI output.

![Desktop chat](screenshots/clove-chat-desktop.jpg)

![Narrow-screen chat](screenshots/clove-chat-mobile.jpg)

![Math, code and guardrail notes — temporary test fixture](screenshots/clove-answer-states.jpg)
