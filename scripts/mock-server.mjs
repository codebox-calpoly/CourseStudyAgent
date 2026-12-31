import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createLogger } from "@stoplight/prism-core";
import {
  createInstance,
  getHttpOperationsFromSpec,
} from "@stoplight/prism-http";

const HOST = "127.0.0.1";
const DEFAULT_PORT = 4010;
const MAX_BODY_BYTES = 10 * 1024 * 1024;
const SPEC_PATH = fileURLToPath(
  new URL("../docs/openapi.yaml", import.meta.url),
);

// Keep parser and Prism errors in the API's { error: string } format.
function sendError(response, status, error) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ error }));
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      request.resume();
      throw new Error("Request body is too large.");
    }
    chunks.push(chunk);
  }
  return size ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
}

export async function startMockServer(port = DEFAULT_PORT) {
  const operations = await getHttpOperationsFromSpec(SPEC_PATH);
  const prism = createInstance(
    {
      checkSecurity: true,
      validateRequest: true,
      validateResponse: true,
      errors: false,
      isProxy: false,
      mock: { dynamic: false },
    },
    { logger: createLogger("mock", { level: "silent" }) },
  );

  const server = createServer(async (request, response) => {
    const origin = request.headers.origin;
    if (
      origin &&
      /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin)
    ) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Access-Control-Allow-Credentials", "true");
      response.setHeader("Vary", "Origin");
    }
    response.setHeader("Access-Control-Allow-Headers", "Content-Type, Prefer");
    response.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, DELETE, OPTIONS",
    );
    if (request.method === "OPTIONS") {
      response.writeHead(204);
      response.end();
      return;
    }
    // Mock cookie presence only. Supabase SSR verifies real sessions in the backend.
    const hasSessionCookie = (request.headers.cookie ?? "")
      .split(";")
      .some((cookie) =>
        /^sb-project-ref-auth-token=[^\s;]+$/.test(cookie.trim()),
      );
    if (!hasSessionCookie) {
      request.resume();
      sendError(response, 401, "Sign-in required.");
      return;
    }

    try {
      const url = new URL(request.url, `http://${HOST}`);
      const preference = request.headers.prefer?.match(
        /(?:^|,)\s*code\s*=\s*(\d{3})\s*(?=,|$)/,
      );
      const result = await prism.request(
        {
          method: request.method.toLowerCase(),
          url: {
            path: url.pathname,
            query: Object.fromEntries(url.searchParams),
          },
          headers: request.headers,
          body: await readBody(request),
        },
        operations,
        {
          mock: {
            dynamic: false,
            code: preference ? Number(preference[1]) : undefined,
          },
        },
      )();
      if (result._tag === "Left") {
        const status = result.left.status || 500;
        sendError(
          response,
          status,
          status < 500 ? "Invalid request." : "Mock response unavailable.",
        );
        return;
      }
      const { output } = result.right;
      if (output.statusCode >= 400) {
        sendError(
          response,
          output.statusCode,
          typeof output.body?.error === "string"
            ? output.body.error
            : "Invalid request.",
        );
        return;
      }
      response.writeHead(output.statusCode, output.headers);
      const body =
        typeof output.body === "string"
          ? output.body
          : JSON.stringify(output.body);
      // Prism trims trailing newlines; SSE requires a blank line after the last frame.
      response.end(
        String(response.getHeader("Content-Type")).includes("text/event-stream")
          ? `${body.trimEnd()}\n\n`
          : body,
      );
    } catch {
      sendError(response, 400, "Invalid request. Check the supplied fields.");
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, HOST, resolve);
  });
  return {
    url: `http://${HOST}:${server.address().port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mock = await startMockServer();
  console.log(`Mock server listening on ${mock.url}`);
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => void mock.close().then(() => process.exit(0)));
  }
}
