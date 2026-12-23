// Temporary compatibility boundary until #109 provides the shared API client.
// Keep status/message and signed-out behavior aligned with that contract.
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function redirectSignedOut() {
  // Auth failures deliberately discard client state; this transport is outside React.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  if (typeof window !== "undefined") window.location.assign("/");
}

export async function chatRequest(path: string, init?: RequestInit) {
  const base = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").replace(/\/$/, "");
  const response = await fetch(`${base}${path}`, {
    ...init,
    credentials: "include",
  });
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const message =
      body &&
      typeof body === "object" &&
      "error" in body &&
      typeof body.error === "string"
        ? body.error
        : "The request could not be completed.";
    if (response.status === 401) redirectSignedOut();
    throw new ApiError(response.status, message);
  }
  return response;
}
