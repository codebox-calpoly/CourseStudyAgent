import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient, User } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({
  createServerClient: vi.fn(),
  cookies: vi.fn(),
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: mocks.createServerClient,
}));
vi.mock("next/headers", () => ({ cookies: mocks.cookies }));

import { requireUser, UnauthorizedError } from "./auth";

function fakeClient(user: User | null, error: Error | null = null) {
  return {
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user }, error }) },
  } as unknown as Pick<SupabaseClient, "auth">;
}

describe("requireUser", () => {
  it("uses request cookies and writes refreshed cookies in a route handler", async () => {
    const user = { id: "student", email: "student@calpoly.edu" } as User;
    const cookieStore = {
      getAll: vi.fn().mockReturnValue([{ name: "session", value: "old" }]),
      set: vi.fn(),
    };
    mocks.cookies.mockResolvedValue(cookieStore);
    mocks.createServerClient.mockReturnValue(fakeClient(user));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-key");
    try {
      await expect(requireUser()).resolves.toBe(user);
      const [url, key, options] = mocks.createServerClient.mock.lastCall!;
      expect([url, key]).toEqual(["http://127.0.0.1:54321", "test-key"]);
      expect(options.cookies.getAll()).toEqual([
        { name: "session", value: "old" },
      ]);
      options.cookies.setAll([
        { name: "session", value: "new", options: { path: "/" } },
      ]);
      expect(cookieStore.set).toHaveBeenCalledWith("session", "new", {
        path: "/",
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("returns a signed-in Cal Poly user", async () => {
    const user = { id: "student", email: "student@calpoly.edu" } as User;
    const client = fakeClient(user);
    await expect(requireUser(client)).resolves.toBe(user);
    expect(client.auth.getUser).toHaveBeenCalledOnce();
  });

  it("rejects a missing session", async () => {
    await expect(requireUser(fakeClient(null))).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it("rejects a user outside Cal Poly", async () => {
    const user = { id: "other", email: "student@example.com" } as User;
    await expect(requireUser(fakeClient(user))).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it("rejects users without an email and auth errors", async () => {
    const user = { id: "student" } as User;
    await expect(requireUser(fakeClient(user))).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    await expect(
      requireUser(fakeClient(user, new Error("Invalid session"))),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });
});
