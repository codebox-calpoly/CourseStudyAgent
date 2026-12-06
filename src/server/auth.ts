import "server-only";

import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { isCalPolyEmail } from "../lib/email";

/** Catch this error in a route handler to return a 401 response. */
export class UnauthorizedError extends Error {
  constructor() {
    super("Authentication required");
    this.name = "UnauthorizedError";
  }
}

export async function createAuthClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key)
    throw new Error("Supabase URL and publishable key are required");

  const cookieStore = await cookies();
  return createServerClient(url, key, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (cookiesToSet) => {
        cookiesToSet.forEach(({ name, value, options }) =>
          cookieStore.set(name, value, options),
        );
      },
    },
  });
}

/** Call from a route handler, where refreshed session cookies can be written. */
export async function requireUser(client?: Pick<SupabaseClient, "auth">) {
  const supabase = client ?? (await createAuthClient());
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user?.email || !isCalPolyEmail(data.user.email)) {
    throw new UnauthorizedError();
  }
  return data.user;
}
