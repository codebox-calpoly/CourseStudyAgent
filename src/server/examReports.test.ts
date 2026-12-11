import { expect, test, vi } from "vitest";
import { submitExamReport } from "./examReports";

vi.mock("server-only", () => ({}));
vi.mock("./membership", () => ({ requireMember: async () => "student" }));

test.each([
  { topics: [] },
  { topics: Array<string>(21).fill("Recursion") },
  { topics: ["  "] },
])("rejects invalid topic entries before writing", async ({ topics }) => {
  const insert = vi.fn();
  await expect(
    submitExamReport({ select: vi.fn(), insert }, "user", "class", {
      examName: "Midterm",
      topics,
    }),
  ).rejects.toThrow();
  expect(insert).not.toHaveBeenCalled();
});
