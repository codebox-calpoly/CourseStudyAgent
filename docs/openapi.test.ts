import { fileURLToPath } from "node:url";
import SwaggerParser from "@apidevtools/swagger-parser";
import type { AnySchema } from "ajv";
import Ajv from "ajv-draft-04";
import addFormats from "ajv-formats";
import { afterAll, beforeAll, expect, test } from "vitest";
import { startMockServer } from "../scripts/mock-server.mjs";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Media = {
  schema: AnySchema;
  example?: Json;
  examples?: Record<string, { value: Json }>;
};
type ApiResponse = { content: Record<string, Media> };
type Operation = {
  requestBody?: { content: Record<string, Media> };
  responses: Record<string, ApiResponse>;
};
type Example = { schema: AnySchema; value: Json; location: string };

const specPath = fileURLToPath(new URL("./openapi.yaml", import.meta.url));
let spec: {
  paths: Record<string, Record<string, unknown>>;
  security: unknown;
};
let examples: Example[];
const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);
const operations = [
  ["get", "/api/me", ["200", "401", "500"]],
  ["get", "/api/classes", ["200", "401", "500"]],
  ["post", "/api/classes", ["201", "400", "401", "403", "500"]],
  ["post", "/api/classes/join", ["200", "400", "401", "429", "500"]],
  ["get", "/api/classes/{id}", ["200", "400", "401", "403", "500"]],
  ["post", "/api/classes/{id}/uploads", ["201", "400", "401", "403", "500"]],
  [
    "post",
    "/api/classes/{id}/uploads/{fileId}/complete",
    ["202", "400", "401", "403", "404", "503"],
  ],
  ["get", "/api/classes/{id}/files", ["200", "400", "401", "403", "503"]],
  [
    "delete",
    "/api/classes/{id}/files/{fileId}",
    ["204", "400", "401", "404", "503"],
  ],
  [
    "post",
    "/api/classes/{id}/chat",
    ["200", "400", "401", "403", "409", "429", "503"],
  ],
  [
    "get",
    "/api/classes/{id}/conversations",
    ["200", "400", "401", "403", "503"],
  ],
  [
    "get",
    "/api/conversations/{conversationId}/messages",
    ["200", "401", "403", "404", "503"],
  ],
  [
    "post",
    "/api/classes/{id}/signals",
    ["201", "400", "401", "403", "429", "500"],
  ],
  ["get", "/api/classes/{id}/signals", ["200", "400", "401", "403", "500"]],
  [
    "put",
    "/api/signals/{signalId}/vote",
    ["200", "400", "401", "403", "404", "500"],
  ],
  [
    "get",
    "/api/classes/{id}/prerequisites",
    ["200", "400", "401", "403", "500"],
  ],
] as const;
const classId = "11111111-1111-4111-8111-111111111111";
const sessionCookie = "sb-project-ref-auth-token=mock-user";
let mock: Awaited<ReturnType<typeof startMockServer>>;

function collectExamples(value: unknown, location = "$"): Example[] {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value))
    return value.flatMap((item, index) =>
      collectExamples(item, `${location}[${index}]`),
    );
  const node = value as Record<string, unknown>;
  const schema =
    node.schema ?? (typeof node.type === "string" ? node : undefined);
  const found: Example[] = [];
  if (schema) {
    if ("example" in node)
      found.push({
        schema: schema as AnySchema,
        value: node.example as Json,
        location: `${location}.example`,
      });
    for (const [name, entry] of Object.entries(
      (node.examples ?? {}) as Record<string, { value: Json }>,
    ))
      found.push({
        schema: schema as AnySchema,
        value: entry.value,
        location: `${location}.examples.${name}`,
      });
  }
  for (const [key, child] of Object.entries(node)) {
    // Example payloads are data, not further schema definitions.
    if (key !== "example" && key !== "examples")
      found.push(...collectExamples(child, `${location}.${key}`));
  }
  return found;
}

function operation(method: string, path: string): Operation {
  const result = spec.paths[path]?.[method];
  if (!result) throw new Error(`Missing operation: ${method} ${path}`);
  return result as Operation;
}

function expectPrivacy(value: Json, allowOwnEmail: boolean) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item) => expectPrivacy(item, allowOwnEmail));
    return;
  }
  if (value.mine === true) expect(value.myVote).toBeNull();
  for (const [key, nested] of Object.entries(value)) {
    expect(key).not.toMatch(
      /^(user_?id|author(?:_?id)?|uploader(?:_?id)?|uploaded_?by)$/i,
    );
    if (key === "email") expect(allowOwnEmail).toBe(true);
    if (key === "citations" && Array.isArray(nested))
      for (const citation of nested)
        expect(Object.keys(citation as object).sort()).toEqual([
          "date",
          "label",
          "number",
        ]);
    expectPrivacy(nested, allowOwnEmail);
  }
}

beforeAll(async () => {
  spec = (await SwaggerParser.validate(specPath, {
    resolve: { external: false },
    dereference: { circular: false },
  })) as unknown as typeof spec;
  examples = collectExamples(spec);
  mock = await startMockServer(0);
}, 30000);

afterAll(async () => {
  await mock?.close();
});

test("declares exactly the assigned routes and requires authentication", () => {
  const actual = Object.entries(spec.paths).flatMap(([path, item]) =>
    Object.keys(item)
      .filter((method) =>
        /^(get|post|put|patch|delete|head|options|trace)$/.test(method),
      )
      .map((method) => `${method} ${path}`),
  );
  expect(actual.sort()).toEqual(
    operations.map(([method, path]) => `${method} ${path}`).sort(),
  );
  expect(spec.security).toEqual([{ sessionCookie: [] }]);
  for (const [method, path, expectedResponses] of operations) {
    const op = operation(method, path);
    expect(Object.keys(op.responses).sort(), `${method} ${path}`).toEqual(
      [...expectedResponses].sort(),
    );
    const contents = [
      op.requestBody?.content,
      ...Object.values(op.responses).map((response) => response.content),
    ];
    for (const content of contents)
      for (const media of Object.values(content ?? {}))
        expect(
          media.example !== undefined ||
            Object.keys(media.examples ?? {}).length > 0,
          `${method} ${path} is missing an example`,
        ).toBe(true);
  }
});

test("validates every documented example against its schema", () => {
  expect(examples.length).toBeGreaterThan(0);
  for (const { schema, value, location } of examples) {
    const validate = ajv.compile(schema);
    expect(
      validate(value),
      `${location}: ${ajv.errorsText(validate.errors)}`,
    ).toBe(true);
  }
});

test("keeps response examples free of classmates' identities", () => {
  const responses = examples.filter(({ location }) =>
    location.includes(".responses."),
  );
  expect(responses.length).toBeGreaterThan(0);
  for (const { value, location } of responses)
    expectPrivacy(value, location.startsWith("$.paths./api/me."));
});
test.each<Record<string, string>>([
  {},
  { Authorization: "Bearer mock-user" },
  { Cookie: "theme=dark" },
  { Cookie: "sb-project-ref-auth-token=" },
  { Cookie: "sb-project-ref-auth-token=   " },
])("rejects headers without a nonempty session cookie: %j", async (headers) => {
  const response = await fetch(`${mock.url}/api/classes`, { headers });
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error: "Sign-in required." });
});

test("accepts the mock session among other cookies with local browser credentials", async () => {
  const response = await fetch(`${mock.url}/api/classes`, {
    headers: {
      Cookie: `theme=dark; ${sessionCookie}; preference=compact`,
      Origin: "http://127.0.0.1:3000",
      Accept: "application/json",
    },
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("access-control-allow-origin")).toBe(
    "http://127.0.0.1:3000",
  );
  expect(response.headers.get("access-control-allow-credentials")).toBe("true");
});

test("does not allow credentialed browser access from an unrelated origin", async () => {
  const response = await fetch(`${mock.url}/api/classes`, {
    headers: { Cookie: sessionCookie, Origin: "https://example.invalid" },
  });
  expect(response.headers.get("access-control-allow-origin")).toBeNull();
  expect(response.headers.get("access-control-allow-credentials")).toBeNull();
});

test("simulates a documented error using the API error format", async () => {
  const response = await fetch(`${mock.url}/api/classes/${classId}`, {
    headers: { Cookie: sessionCookie, Prefer: "code=403" },
  });
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: expect.any(String) });
});

test("normalizes malformed JSON into the API error shape", async () => {
  const response = await fetch(`${mock.url}/api/classes`, {
    method: "POST",
    headers: {
      Cookie: sessionCookie,
      "Content-Type": "application/json",
    },
    body: "{",
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: expect.any(String) });
});

test("rejects oversized bodies with a JSON error", async () => {
  const response = await fetch(`${mock.url}/api/classes`, {
    method: "POST",
    headers: {
      Cookie: sessionCookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ course: "x".repeat(10 * 1024 * 1024) }),
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: expect.any(String) });
});

test.each([
  [
    "/api/classes/11111111-1111-4111-8111-111111111111/uploads",
    { name: "notes.pdf", type: "application/pdf", size: 0 },
  ],
  [
    "/api/signals/77777777-7777-4777-8777-777777777777/vote",
    { value: "invalid" },
  ],
  [
    "/api/classes/11111111-1111-4111-8111-111111111111/chat",
    { message: "Explain recursion." },
  ],
] as const)("rejects invalid input for %s", async (path, body) => {
  const response = await fetch(`${mock.url}${path}`, {
    method: path.endsWith("vote") ? "PUT" : "POST",
    headers: {
      Cookie: sessionCookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: expect.any(String) });
});

test.each(["POST", "DELETE"])(
  "supports %s browser preflight without a real session",
  async (method) => {
    const response = await fetch(`${mock.url}/api/classes`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
        "Access-Control-Request-Method": method,
        "Access-Control-Request-Headers": "content-type,prefer",
      },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(
      "http://localhost:3000",
    );
    expect(response.headers.get("access-control-allow-credentials")).toBe(
      "true",
    );
    expect(
      response.headers.get("access-control-allow-methods")?.split(/,\s*/),
    ).toContain(method);
    expect(
      response.headers.get("access-control-allow-headers")?.toLowerCase(),
    ).toContain("content-type");
  },
);

test("provides the documented SSE example without claiming live streaming", async () => {
  const response = await fetch(`${mock.url}/api/classes/${classId}/chat`, {
    method: "POST",
    headers: {
      Cookie: sessionCookie,
      Accept: "text/event-stream",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message: "Explain recursion.",
      idempotencyKey: "recursion-question-1",
    }),
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  const stream = await response.text();
  expect(stream.endsWith("\n\n")).toBe(true);
  const frames = stream.trim().split(/\r?\n\r?\n/);
  expect(frames.map((frame) => frame.split(/\r?\n/)[0])).toEqual([
    "event: message",
    "event: citations",
    "event: suggestion",
    "event: done",
  ]);
  const doneData = frames[3]
    .split(/\r?\n/)
    .find((line) => line.startsWith("data: "));
  expect(JSON.parse(doneData!.slice(6))).toEqual({
    conversationId: expect.any(String),
  });
  for (const frame of frames) {
    const data = frame.split(/\r?\n/).find((line) => line.startsWith("data: "));
    expectPrivacy(JSON.parse(data!.slice(6)), false);
  }
});

test("exposes the merged history list shape and documents hidden conversations as 404", async () => {
  const response = await fetch(
    `${mock.url}/api/classes/${classId}/conversations`,
    { headers: { Cookie: sessionCookie, Accept: "application/json" } },
  );
  expect(response.status).toBe(200);
  const rows = (await response.json()) as {
    id: string;
    createdAt: string;
    preview: string;
  }[];
  expect(rows.length).toBeGreaterThan(0);
  expect(Object.keys(rows[0]).sort()).toEqual(["createdAt", "id", "preview"]);
  expect(Array.from(rows[0].preview).length).toBeLessThanOrEqual(80);
  expect(
    operation("get", "/api/conversations/{conversationId}/messages").responses,
  ).toHaveProperty("404");
});
