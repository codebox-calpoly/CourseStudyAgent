import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  exchange: vi.fn(),
  signOut: vi.fn(),
  createClient: vi.fn(),
}));
vi.mock("@/server/auth", () => ({ createAuthClient: mocks.createClient }));
import { GET } from "./route";

const request = (query: string) =>
  new Request(`http://localhost:3000/auth/callback${query}`);
const location = (response: Response) => response.headers.get("location");

beforeEach(() => {
  vi.resetAllMocks();
  mocks.createClient.mockResolvedValue({
    auth: { exchangeCodeForSession: mocks.exchange, signOut: mocks.signOut },
  });
  mocks.exchange.mockResolvedValue({
    data: { user: { email: "student@calpoly.edu" } },
    error: null,
  });
  mocks.signOut.mockResolvedValue({ error: null });
});

describe("authentication callback", () => {
  it("exchanges the code and redirects to a safe next path", async () => {
    expect(
      location(await GET(request("?code=valid&next=%2Fclasses%3Ftab%3Dmine"))),
    ).toBe("http://localhost:3000/classes?tab=mine");
    expect(mocks.exchange).toHaveBeenCalledWith("valid");
  });
  it.each(["https://evil.example", "//evil.example", "/\\evil.example"])(
    "rejects unsafe next %s",
    async (next) => {
      expect(
        location(
          await GET(request(`?code=valid&next=${encodeURIComponent(next)}`)),
        ),
      ).toBe("http://localhost:3000/");
    },
  );
  it("rejects a missing code without creating a client", async () => {
    expect(location(await GET(request("")))).toBe(
      "http://localhost:3000/?error=sign_in_failed",
    );
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
  it("rejects a failed code exchange", async () => {
    mocks.exchange.mockResolvedValue({
      data: { user: null },
      error: new Error("bad code"),
    });
    expect(location(await GET(request("?code=bad")))).toBe(
      "http://localhost:3000/?error=sign_in_failed",
    );
  });
  it.each(["student@example.com", undefined])(
    "signs out a user without a Cal Poly email",
    async (email) => {
      mocks.exchange.mockResolvedValue({
        data: { user: { email } },
        error: null,
      });
      expect(location(await GET(request("?code=valid")))).toBe(
        "http://localhost:3000/?error=not_cal_poly",
      );
      expect(mocks.signOut).toHaveBeenCalledOnce();
    },
  );
});
