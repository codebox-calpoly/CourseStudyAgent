import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/inngest/client", () => ({
  inngest: { send: vi.fn(async () => undefined) },
}));
vi.mock("@/server/storage", () => ({
  createStorageClient: vi.fn(() => ({})),
  getObjectSize: vi.fn(async () => 1),
}));

import { inngest } from "@/server/inngest/client";
import { ForbiddenError } from "@/server/membership";
import { createStorageClient, getObjectSize } from "@/server/storage";
import { POST } from "./route";

const userId = "11111111-1111-4111-8111-111111111111";
const otherUserId = "22222222-2222-4222-8222-222222222222";
const classId = "33333333-3333-4333-8333-333333333333";
const fileId = "44444444-4444-4444-8444-444444444444";
const storagePath = `${classId}/${userId}/${fileId}`;
const request = new Request(
  `http://localhost/api/classes/${classId}/uploads/${fileId}/complete`,
  { method: "POST" },
);
const context = { params: Promise.resolve({ id: classId, fileId }) };

function setup() {
  const session = vi.fn(async (): Promise<{ id: string } | null> => ({
    id: userId,
  }));
  const membership = vi.fn(async () => "student");
  const row = {
    id: fileId,
    classId,
    uploadedBy: userId,
    status: "pending",
    storagePath,
  };
  const files = {
    findPendingOwnedFile: vi.fn(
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
        row.status === "pending"
          ? { id: row.id, storagePath: row.storagePath }
          : null,
    ),
  };
  const storage = {
    getObjectSize: vi.fn(async (): Promise<number | null> => 1),
  };
  const eventSender = { send: vi.fn(async () => undefined) };
  const deps = { session, membership, files, storage, eventSender };
  return { deps, row, session, membership, files, storage, eventSender };
}

describe("POST upload completion", () => {
  it("returns 401 before checking membership for a signed-out user", async () => {
    const { deps, session, membership, files, storage, eventSender } = setup();
    session.mockResolvedValue(null);

    expect((await POST(request, context, deps)).status).toBe(401);
    expect(membership).not.toHaveBeenCalled();
    expect(files.findPendingOwnedFile).not.toHaveBeenCalled();
    expect(storage.getObjectSize).not.toHaveBeenCalled();
    expect(eventSender.send).not.toHaveBeenCalled();
  });

  it("returns 403 for a user who is not a class member", async () => {
    const { deps, membership, files, storage, eventSender } = setup();
    membership.mockRejectedValue(new ForbiddenError());

    expect((await POST(request, context, deps)).status).toBe(403);
    expect(membership).toHaveBeenCalledExactlyOnceWith(userId, classId);
    expect(files.findPendingOwnedFile).not.toHaveBeenCalled();
    expect(storage.getObjectSize).not.toHaveBeenCalled();
    expect(eventSender.send).not.toHaveBeenCalled();
  });

  it("returns 404 for another user's file", async () => {
    const { deps, row, files, storage, eventSender } = setup();
    row.uploadedBy = otherUserId;

    expect((await POST(request, context, deps)).status).toBe(404);
    expect(files.findPendingOwnedFile).toHaveBeenCalledExactlyOnceWith({
      fileId,
      classId,
      userId,
    });
    expect(storage.getObjectSize).not.toHaveBeenCalled();
    expect(eventSender.send).not.toHaveBeenCalled();
  });

  it("returns 404 for a file that is no longer pending", async () => {
    const { deps, row, storage, eventSender } = setup();
    row.status = "ready";

    expect((await POST(request, context, deps)).status).toBe(404);
    expect(storage.getObjectSize).not.toHaveBeenCalled();
    expect(eventSender.send).not.toHaveBeenCalled();
  });

  it("returns 400 when storage cannot find the object", async () => {
    const { deps, storage, eventSender } = setup();
    storage.getObjectSize.mockResolvedValue(null);

    expect((await POST(request, context, deps)).status).toBe(400);
    expect(storage.getObjectSize).toHaveBeenCalledExactlyOnceWith(storagePath);
    expect(eventSender.send).not.toHaveBeenCalled();
  });

  it("sends one ingest event and returns 202 for a valid upload", async () => {
    const { deps, session, membership, storage, eventSender } = setup();

    expect((await POST(request, context, deps)).status).toBe(202);
    expect(session).toHaveBeenCalledOnce();
    expect(membership).toHaveBeenCalledExactlyOnceWith(userId, classId);
    expect(storage.getObjectSize).toHaveBeenCalledExactlyOnceWith(storagePath);
    expect(eventSender.send).toHaveBeenCalledExactlyOnceWith(
      "file/ingest.requested",
      { fileId },
    );
  });

  it("uses the shared Inngest client when no event sender is injected", async () => {
    const { session, membership, files, storage } = setup();
    vi.mocked(inngest.send).mockClear();

    expect(
      (await POST(request, context, { session, membership, files, storage }))
        .status,
    ).toBe(202);
    expect(inngest.send).toHaveBeenCalledExactlyOnceWith({
      name: "file/ingest.requested",
      data: { fileId },
    });
  });

  it("checks storage through getObjectSize when no storage fake is injected", async () => {
    const { session, membership, files, eventSender } = setup();
    vi.mocked(createStorageClient).mockClear();
    vi.mocked(getObjectSize).mockClear();

    expect(
      (
        await POST(request, context, {
          session,
          membership,
          files,
          eventSender,
        })
      ).status,
    ).toBe(202);
    expect(createStorageClient).toHaveBeenCalledOnce();
    expect(getObjectSize).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      storagePath,
    );
    expect(eventSender.send).toHaveBeenCalledExactlyOnceWith(
      "file/ingest.requested",
      { fileId },
    );
  });
});
