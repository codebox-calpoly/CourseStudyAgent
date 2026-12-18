// Local development only: mint a short-lived session for a seeded user.
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServerClient } from "@supabase/ssr";

const users = {
  professor: "10000000-0000-4000-8000-000000000001",
  student1: "10000000-0000-4000-8000-000000000002",
  student2: "10000000-0000-4000-8000-000000000003",
  student3: "10000000-0000-4000-8000-000000000004",
};
const name = process.argv[2];
if (!Object.hasOwn(users, name ?? "")) {
  console.error(
    "Usage: node scripts/seed-session.mjs professor|student1|student2|student3",
  );
  process.exit(1);
}

const status = execFileSync("supabase", ["status", "-o", "env"], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "ignore"],
});
const settings = Object.fromEntries(
  status
    .trim()
    .split("\n")
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i), line.slice(i + 1).replace(/^"|"$/g, "")];
    }),
);
const url = new URL(settings.API_URL);
if (
  url.protocol !== "http:" ||
  url.hostname !== "127.0.0.1" ||
  url.port !== "54321"
) {
  throw new Error(
    "This helper only supports the local Supabase stack at 127.0.0.1:54321",
  );
}
const now = Math.floor(Date.now() / 1000);
const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const payload = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({
  aud: "authenticated",
  role: "authenticated",
  sub: users[name],
  email: `${name}@calpoly.edu`,
  iat: now,
  exp: now + 3600,
  iss: `${url.origin}/auth/v1`,
})}`;
const token = `${payload}.${createHmac("sha256", settings.JWT_SECRET).update(payload).digest("base64url")}`;
const cookieName = "sb-127-auth-token";
const cookieValue = `base64-${encode({ access_token: token, refresh_token: "local-only", expires_at: now + 3600, expires_in: 3600, token_type: "bearer" })}`;

// Verify through the same Supabase SSR client and getUser call as the app.
const client = createServerClient(url.origin, settings.PUBLISHABLE_KEY, {
  cookies: {
    getAll: () => [{ name: cookieName, value: cookieValue }],
    setAll: () => {},
  },
});
const { data, error } = await client.auth.getUser();
if (error || data.user?.id !== users[name]) {
  throw new Error(
    `Local session verification failed: ${error?.message ?? "unexpected user"}`,
  );
}
console.log(
  `Verified local session for ${name}@calpoly.edu (expires in one hour).`,
);
console.log("In a browser on http://127.0.0.1:3000, run this in the console:");
console.log(
  `document.cookie = ${JSON.stringify(`${cookieName}=${cookieValue}; Path=/; SameSite=Lax`)};`,
);
console.log("Or send this cookie with curl:");
console.log(`-b '${cookieName}=${cookieValue}'`);
