import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { ForbiddenError } from "@/server/membership";
import { GET } from "./route";

const userId = "11111111-1111-4111-8111-111111111111";
const classId = "22222222-2222-4222-8222-222222222222";
const otherUserId = "33333333-3333-4333-8333-333333333333";
const otherClassId = "44444444-4444-4444-8444-444444444444";
const createdAt = new Date("2026-12-01T00:00:00.000Z");
const request = new Request(`http://localhost/api/classes/${classId}/files`);
const context = { params: Promise.resolve({ id: classId }) };

function setup() {
  const session = vi.fn(async (): Promise<{ id: string } | null> => ({
    id: userId,
  }));
  const membership = vi.fn(async () => "student");
  const rows = [
    {
      id: "own",
      classId,
      uploadedBy: userId,
      name: "mine.pdf",
      kind: "notes" as const,
      status: "ready" as const,
      createdAt,
      storagePath: "private/own",
    },
    {
      id: "classmate",
      classId,
      uploadedBy: otherUserId,
      name: "classmate.pdf",
      kind: "notes" as const,
      status: "ready" as const,
      createdAt,
      storagePath: "private/classmate",
    },
    {
      id: "other-class",
      classId: otherClassId,
      uploadedBy: userId,
      name: "elsewhere.pdf",
      kind: "notes" as const,
      status: "pending" as const,
      createdAt,
      storagePath: "private/elsewhere",
    },
  ];
  const database = {
    listOwnFiles: vi.fn(
      async ({
        userId: owner,
        classId: course,
      }: {
        userId: string;
        classId: string;
      }) =>
        rows.filter(
          (row) => row.uploadedBy === owner && row.classId === course,
        ),
    ),
  };
  return {
    deps: { session, membership, database },
    session,
    membership,
    database,
    rows,
  };
}

describe("GET class files", () => {
  it("returns the user's files with only the allowed fields", async () => {
    const { deps, database } = setup();
    const response = await GET(request, context, deps);

    expect(response.status).toBe(200);
    expect(database.listOwnFiles).toHaveBeenCalledExactlyOnceWith({
      userId,
      classId,
    });
    const body = await response.json();
    expect(body).toEqual([
      {
        id: "own",
        name: "mine.pdf",
        kind: "notes",
        status: "ready",
        createdAt: createdAt.toISOString(),
      },
    ]);
    expect(body[0]).not.toHaveProperty("storagePath");
    expect(JSON.stringify(body)).not.toContain("private/own");
  });

  it("excludes a classmate's files", async () => {
    const { deps } = setup();
    const body = await (await GET(request, context, deps)).json();
    expect(body.map((file: { id: string }) => file.id)).not.toContain(
      "classmate",
    );
    expect(JSON.stringify(body)).not.toContain("classmate.pdf");
  });

  it("excludes the user's files from another class", async () => {
    const { deps } = setup();
    const body = await (await GET(request, context, deps)).json();
    expect(body.map((file: { id: string }) => file.id)).not.toContain(
      "other-class",
    );
  });

  it("returns an empty list when the user has no files in the class", async () => {
    const { deps, database } = setup();
    database.listOwnFiles.mockResolvedValue([]);
    expect(await (await GET(request, context, deps)).json()).toEqual([]);
  });

  it("returns 401 before querying membership or files when signed out", async () => {
    const { deps, session, membership, database } = setup();
    session.mockResolvedValue(null);
    expect((await GET(request, context, deps)).status).toBe(401);
    expect(membership).not.toHaveBeenCalled();
    expect(database.listOwnFiles).not.toHaveBeenCalled();
  });

  it("returns 403 before querying files when membership is absent", async () => {
    const { deps, membership, database } = setup();
    membership.mockRejectedValue(new ForbiddenError());
    expect((await GET(request, context, deps)).status).toBe(403);
    expect(database.listOwnFiles).not.toHaveBeenCalled();
  });
});
