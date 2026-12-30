import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/inngest/client", () => ({
  inngest: { send: vi.fn(async () => undefined) },
}));

import { inngest } from "@/server/inngest/client";
import { POST } from "./route";

const userId = "11111111-1111-4111-8111-111111111111";
const otherUserId = "22222222-2222-4222-8222-222222222222";
const classId = "33333333-3333-4333-8333-333333333333";
const fileId = "44444444-4444-4444-8444-444444444444";
const request = new Request(
  `http://localhost/api/classes/${classId}/uploads/${fileId}/retry`,
  { method: "POST" },
);
const context = { params: Promise.resolve({ id: classId, fileId }) };

function setup() {
  const session = vi.fn(async (): Promise<{ id: string } | null> => ({
    id: userId,
  }));
  const membership = vi.fn(async () => "student");
  const row: {
    id: string;
    classId: string;
    uploadedBy: string;
    status: "pending" | "ready" | "failed";
  } = { id: fileId, classId, uploadedBy: userId, status: "failed" };
  const files = {
    findOwnedFile: vi.fn(
      async ({
        fileId: requestedFileId,
        classId: requestedClassId,
        userId: requestedUserId,
      }: {
        fileId: string;
        classId: string;
        userId: string;
      }) =>
        row.id === requestedFileId &&
        row.classId === requestedClassId &&
        row.uploadedBy === requestedUserId
          ? { id: row.id, status: row.status }
          : null,
    ),
    findFailedOwnedFile: vi.fn(
      async ({
        fileId: requestedFileId,
        classId: requestedClassId,
        userId: requestedUserId,
      }: {
        fileId: string;
        classId: string;
        userId: string;
      }) =>
        row.id === requestedFileId &&
        row.classId === requestedClassId &&
        row.uploadedBy === requestedUserId &&
        row.status === "failed"
          ? { id: row.id }
          : null,
    ),
    setFailedFilePending: vi.fn(
      async ({
        fileId: requestedFileId,
        classId: requestedClassId,
        userId: requestedUserId,
      }: {
        fileId: string;
        classId: string;
        userId: string;
      }) => {
        if (
          row.id !== requestedFileId ||
          row.classId !== requestedClassId ||
          row.uploadedBy !== requestedUserId ||
          row.status !== "failed"
        )
          return false;
        row.status = "pending";
        return true;
      },
    ),
  };
  const eventSender = { send: vi.fn(async () => undefined) };
  const deps = { session, membership, files, eventSender };
  return { deps, row, session, membership, files, eventSender };
}

describe("POST file retry", () => {
  it("sets a failed file to pending and sends one ingest event", async () => {
    const { deps, row, membership, files, eventSender } = setup();

    expect((await POST(request, context, deps)).status).toBe(202);
    expect(row.status).toBe("pending");
    expect(membership).toHaveBeenCalledExactlyOnceWith(userId, classId);
    expect(files.findOwnedFile).toHaveBeenCalledExactlyOnceWith({
      fileId,
      classId,
      userId,
    });
    expect(files.findFailedOwnedFile).toHaveBeenCalledExactlyOnceWith({
      fileId,
      classId,
      userId,
    });
    expect(files.setFailedFilePending).toHaveBeenCalledExactlyOnceWith({
      fileId,
      classId,
      userId,
    });
    expect(eventSender.send).toHaveBeenCalledExactlyOnceWith(
      "file/ingest.requested",
      { fileId },
    );
  });

  it.each(["pending", "ready"] as const)(
    "returns 409 and sends no event when the file is %s",
    async (status) => {
      const { deps, row, files, eventSender } = setup();
      row.status = status;

      const response = await POST(request, context, deps);

      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        error: `File cannot be retried while its status is ${status}`,
      });
      expect(files.findFailedOwnedFile).not.toHaveBeenCalled();
      expect(files.setFailedFilePending).not.toHaveBeenCalled();
      expect(eventSender.send).not.toHaveBeenCalled();
    },
  );

  it("returns 404 and sends no event for another user's file", async () => {
    const { deps, row, files, eventSender } = setup();
    row.uploadedBy = otherUserId;

    expect((await POST(request, context, deps)).status).toBe(404);
    expect(files.findOwnedFile).toHaveBeenCalledExactlyOnceWith({
      fileId,
      classId,
      userId,
    });
    expect(files.findFailedOwnedFile).not.toHaveBeenCalled();
    expect(files.setFailedFilePending).not.toHaveBeenCalled();
    expect(eventSender.send).not.toHaveBeenCalled();
  });

  it("returns 404 and sends no event when the file is missing", async () => {
    const { deps, row, files, eventSender } = setup();
    row.id = "55555555-5555-4555-8555-555555555555";

    expect((await POST(request, context, deps)).status).toBe(404);
    expect(files.findFailedOwnedFile).not.toHaveBeenCalled();
    expect(files.setFailedFilePending).not.toHaveBeenCalled();
    expect(eventSender.send).not.toHaveBeenCalled();
  });

  it("returns 401 before checking membership when signed out", async () => {
    const { deps, session, membership, files, eventSender } = setup();
    session.mockResolvedValue(null);

    expect((await POST(request, context, deps)).status).toBe(401);
    expect(membership).not.toHaveBeenCalled();
    expect(files.findOwnedFile).not.toHaveBeenCalled();
    expect(eventSender.send).not.toHaveBeenCalled();
  });

  it("uses the shared Inngest client when no event sender is injected", async () => {
    const { session, membership, files } = setup();
    vi.mocked(inngest.send).mockClear();

    expect(
      (await POST(request, context, { session, membership, files })).status,
    ).toBe(202);
    expect(inngest.send).toHaveBeenCalledExactlyOnceWith({
      name: "file/ingest.requested",
      data: { fileId },
    });
  });
});
