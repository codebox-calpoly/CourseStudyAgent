/** In-memory only: this limit is not shared across multiple server instances. */
export function createRateLimiter(
  now: () => number = Date.now,
  limit: number = 20,
  windowMs: number = 60_000,
) {
  const windows = new Map<string, { count: number; expires: number }>();
  return (userId: string): boolean => {
    const time = now();
    for (const [id, window] of windows) {
      if (window.expires <= time) windows.delete(id);
    }
    const window = windows.get(userId) ?? {
      count: 0,
      expires: time + windowMs,
    };
    windows.set(userId, window);
    if (window.count >= limit) return false;
    window.count += 1;
    return true;
  };
}
