import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";
import { parse } from "yaml";
import { startMockServer } from "../scripts/mock-server.mjs";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Reference = { $ref: string };
type Media = {
  example?: Json;
  examples?: Record<string, Reference | { value: Json }>;
};
type ApiResponse = { content: Record<string, Media> };
type Operation = {
  requestBody?: { content: Record<string, Media> };
  responses: Record<string, Reference | ApiResponse>;
};

const specPath = fileURLToPath(new URL("./openapi.yaml", import.meta.url));
const spec = parse(readFileSync(specPath, "utf8")) as {
  paths: Record<string, Record<string, unknown>>;
  security: unknown;
};
const operations = [
  ["get", "/api/me"],
  ["get", "/api/classes"],
  ["post", "/api/classes"],
  ["post", "/api/classes/join"],
  ["get", "/api/classes/{id}"],
  ["post", "/api/classes/{id}/uploads"],
  ["post", "/api/classes/{id}/uploads/{fileId}/complete"],
  ["get", "/api/classes/{id}/files"],
  ["post", "/api/classes/{id}/chat"],
  ["get", "/api/classes/{id}/conversations"],
  ["get", "/api/conversations/{conversationId}/messages"],
  ["post", "/api/classes/{id}/signals"],
  ["get", "/api/classes/{id}/signals"],
  ["put", "/api/signals/{signalId}/vote"],
  ["get", "/api/classes/{id}/prerequisites"],
] as const;
const parameters: Record<string, string> = {
  id: "11111111-1111-4111-8111-111111111111",
  fileId: "33333333-3333-4333-8333-333333333333",
  conversationId: "44444444-4444-4444-8444-444444444444",
  signalId: "77777777-7777-4777-8777-777777777777",
};
const authorization = "Bearer mock-user";
let mock: Awaited<ReturnType<typeof startMockServer>>;

function resolveReference<T>(value: T | Reference): T {
  if (value && typeof value === "object" && "$ref" in value) {
    let resolved: unknown = spec;
    for (const part of value.$ref.replace(/^#\//, "").split("/")) {
      resolved = (resolved as Record<string, unknown>)[
        part.replace(/~1/g, "/").replace(/~0/g, "~")
      ];
    }
    if (resolved === undefined)
      throw new Error(`Unresolved reference: ${value.$ref}`);
    return resolveReference(resolved as T | Reference);
  }
  return value as T;
}

function example(media: Media): Json {
  if (media.example !== undefined) return media.example;
  const first = Object.values(media.examples ?? {})[0];
  if (!first) throw new Error("A documented example is required.");
  return resolveReference<{ value: Json }>(first).value;
}

function operation(method: string, path: string): Operation {
  const result = spec.paths[path]?.[method];
  if (!result) throw new Error(`Missing operation: ${method} ${path}`);
  return result as Operation;
}

function responseExample(op: Operation, status: number): Json {
  return example(
    resolveReference<ApiResponse>(op.responses[status]).content[
      "application/json"
    ],
  );
}

function expectPrivacy(value: Json, allowOwnEmail: boolean) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item) => expectPrivacy(item, allowOwnEmail));
    return;
  }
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

function request(
  method: string,
  path: string,
  options: { signedIn?: boolean; status?: number } = {},
) {
  const op = operation(method, path);
  const body = op.requestBody
    ? example(op.requestBody.content["application/json"])
    : undefined;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.signedIn !== false) headers.Authorization = authorization;
  if (options.status) headers.Prefer = `code=${options.status}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const url = path.replace(
    /\{([^}]+)\}/g,
    (_, name: string) => parameters[name],
  );
  return fetch(`${mock.url}${url}`, {
    method: method.toUpperCase(),
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
}

beforeAll(async () => {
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
  expect(spec.security).toEqual([{ bearerAuth: [] }]);
});

test.each(operations)(
  "%s %s returns its documented, privacy-safe example",
  async (method, path) => {
    const op = operation(method, path);
    const status = Number(
      Object.keys(op.responses).find((code) => /^2\d\d$/.test(code)),
    );
    const response = await request(method, path);
    expect(response.status).toBe(status);
    const body = await response.json();
    expect(body).toEqual(responseExample(op, status));
    expectPrivacy(body, path === "/api/me");
  },
);

test.each(operations)(
  "%s %s returns 401 without authentication data",
  async (method, path) => {
    const response = await request(method, path, { signedIn: false });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual(
      responseExample(operation(method, path), 401),
    );
  },
);

const errors = operations.flatMap(([method, path]) =>
  [400, 401, 403, 429, ...(path.endsWith("/chat") ? [409, 503] : [])].map(
    (status) => [method, path, status] as const,
  ),
);
test.each(errors)(
  "%s %s can simulate error %i using the documented error shape",
  async (method, path, status) => {
    const response = await request(method, path, { status });
    const body = await response.json();
    expect(response.status).toBe(status);
    expect(body).toEqual(responseExample(operation(method, path), status));
    expect(Object.keys(body)).toEqual(["error"]);
    expect(typeof body.error).toBe("string");
    expectPrivacy(body, false);
  },
);

test("normalizes malformed JSON into the API error shape", async () => {
  const response = await fetch(`${mock.url}/api/classes`, {
    method: "POST",
    headers: {
      Authorization: authorization,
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
      Authorization: authorization,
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
  ...[
    { message: "Explain recursion." },
    { message: "Explain recursion.", idempotencyKey: "   " },
    { message: "   ", idempotencyKey: "question-1" },
    { message: "x".repeat(20001), idempotencyKey: "question-1" },
    { message: "Explain recursion.", idempotencyKey: "x".repeat(201) },
  ].map(
    (body) =>
      ["/api/classes/11111111-1111-4111-8111-111111111111/chat", body] as const,
  ),
] as const)("rejects invalid input for %s", async (path, body) => {
  const response = await fetch(`${mock.url}${path}`, {
    method: path.endsWith("vote") ? "PUT" : "POST",
    headers: {
      Authorization: authorization,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: expect.any(String) });
});

test("supports browser preflight requests without requiring a real session", async () => {
  const response = await fetch(`${mock.url}/api/classes`, {
    method: "OPTIONS",
    headers: {
      Origin: "http://localhost:3000",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type,prefer",
    },
  });
  expect(response.status).toBe(204);
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
  expect(
    response.headers.get("access-control-allow-headers")?.toLowerCase(),
  ).toContain("authorization");
});

test("provides the documented SSE example without claiming live streaming", async () => {
  const path = "/api/classes/{id}/chat";
  const response = await fetch(
    `${mock.url}/api/classes/${parameters.id}/chat`,
    {
      method: "POST",
      headers: {
        Authorization: authorization,
        Accept: "text/event-stream",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        message: "Explain recursion.",
        idempotencyKey: "recursion-question-1",
      }),
    },
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  const stream = await response.text();
  const op = operation("post", path);
  expect(stream).toBe(
    example(
      resolveReference<ApiResponse>(op.responses[200]).content[
        "text/event-stream"
      ],
    ),
  );
  expect(stream.endsWith("\n\n")).toBe(true);
  const frames = stream.trim().split(/\r?\n\r?\n/);
  expect(frames.map((frame) => frame.split(/\r?\n/)[0])).toEqual([
    "event: message",
    "event: citations",
    "event: done",
  ]);
  const doneData = frames[2]
    .split(/\r?\n/)
    .find((line) => line.startsWith("data: "));
  expect(JSON.parse(doneData!.slice(6))).toEqual({
    conversationId: parameters.conversationId,
  });
  for (const frame of frames) {
    const data = frame.split(/\r?\n/).find((line) => line.startsWith("data: "));
    expectPrivacy(JSON.parse(data!.slice(6)), false);
  }
});
