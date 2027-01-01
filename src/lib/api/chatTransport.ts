// Shared transport for JSON endpoints and the chat stream.
// A status of 0 means the request failed before receiving an HTTP response.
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

export async function apiRequest(path: string, init?: RequestInit) {
  const base = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").replace(/\/$/, "");
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      ...init,
      credentials: "include",
    });
  } catch (error) {
    // Cancellation is intentional and must remain distinguishable from a failure.
    if (init?.signal?.aborted) throw error;
    throw new ApiError(0, "Could not connect to the server.");
  }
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

export const chatRequest = apiRequest;
