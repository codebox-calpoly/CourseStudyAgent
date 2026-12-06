import { isCalPolyEmail } from "@/lib/email";
import { createAuthClient } from "@/server/auth";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const fail = () => Response.redirect(new URL("/?error=sign_in_failed", url));
  if (!code) return fail();

  const supabase = await createAuthClient();
  let result;
  try {
    result = await supabase.auth.exchangeCodeForSession(code);
  } catch {
    return fail();
  }
  if (result.error || !result.data.user) return fail();

  if (!result.data.user.email || !isCalPolyEmail(result.data.user.email)) {
    await supabase.auth.signOut();
    return Response.redirect(new URL("/?error=not_cal_poly", url));
  }

  const next = url.searchParams.get("next") ?? "/";
  const destination =
    next.startsWith("/") && !next.startsWith("//")
      ? new URL(next, url.origin)
      : new URL("/", url.origin);
  // Backslashes and control characters can also be normalized into an external URL.
  return Response.redirect(
    destination.origin === url.origin ? destination : new URL("/", url.origin),
  );
}
