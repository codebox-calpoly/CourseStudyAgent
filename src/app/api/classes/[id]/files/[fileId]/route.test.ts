import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createAuthClient: vi.fn(),
  requireUser: vi.fn(),
  getDb: vi.fn(),
  deleteFile: vi.fn(),
  createStorageClient: vi.fn(),
}));

vi.mock("@/server/auth", () => ({
  createAuthClient: mocks.createAuthClient,
  requireUser: mocks.requireUser,
  UnauthorizedError: class UnauthorizedError extends Error {},
}));
vi.mock("@/server/db", () => ({ getDb: mocks.getDb }));
vi.mock("@/server/files", () => ({
  deleteFile: mocks.deleteFile,
  FileNotFoundError: class FileNotFoundError extends Error {},
}));
vi.mock("@/server/storage", () => ({
  createStorageClient: mocks.createStorageClient,
}));

import { UnauthorizedError } from "@/server/auth";
import { FileNotFoundError } from "@/server/files";
import { DELETE } from "./route";

const classId = "11111111-1111-4111-8111-111111111111";
const fileId = "33333333-3333-4333-8333-333333333333";
const supabase = { auth: {} };
const storageClient = { storage: {} };
const db = {};
const params = (id = classId, targetFileId = fileId) =>
  Promise.resolve({ id, fileId: targetFileId });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.createAuthClient.mockResolvedValue(supabase);
  mocks.requireUser.mockResolvedValue({ id: "user-1" });
  mocks.getDb.mockReturnValue(db);
  mocks.createStorageClient.mockReturnValue(storageClient);
  mocks.deleteFile.mockResolvedValue(undefined);
});

it("deletes an authorized file and returns 204 with no body", async () => {
  const response = await DELETE(new Request("http://localhost"), {
    params: params(),
  });

  expect(response.status).toBe(204);
  expect(await response.text()).toBe("");
  expect(mocks.requireUser).toHaveBeenCalledWith(supabase);
  expect(mocks.createStorageClient).toHaveBeenCalledOnce();
  expect(mocks.deleteFile).toHaveBeenCalledWith(
    db,
    storageClient,
    "user-1",
    classId,
    fileId,
  );
});

it("uses the privileged storage client when the signed-in client cannot remove objects", async () => {
  const permissionError = new Error("signed-in users cannot delete objects");
  const userRemove = vi.fn(async () => ({ error: permissionError }));
  const privilegedRemove = vi.fn(async () => ({ error: null }));
  const userClient = {
    storage: { from: vi.fn(() => ({ remove: userRemove })) },
  };
  const privilegedClient = {
    storage: { from: vi.fn(() => ({ remove: privilegedRemove })) },
  };
  mocks.createAuthClient.mockResolvedValue(userClient);
  mocks.requireUser.mockResolvedValue({ id: "user-1" });
  mocks.createStorageClient.mockReturnValue(privilegedClient);
  mocks.deleteFile.mockImplementation(
    async (_db, client, _userId, _classId, targetFileId) => {
      const { error } = await client.storage
        .from("course-files")
        .remove([targetFileId]);
      if (error) throw error;
    },
  );

  const response = await DELETE(new Request("http://localhost"), {
    params: params(),
  });

  expect(response.status).toBe(204);
  expect(userRemove).not.toHaveBeenCalled();
  expect(privilegedRemove).toHaveBeenCalledWith([fileId]);
});

it.each([
  ["class ID", "not-a-uuid", fileId],
  ["file ID", classId, "not-a-uuid"],
])("returns 400 when the %s is invalid", async (_label, id, targetFileId) => {
  const response = await DELETE(new Request("http://localhost"), {
    params: params(id, targetFileId),
  });

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "Invalid ID" });
  expect(mocks.createAuthClient).not.toHaveBeenCalled();
  expect(mocks.deleteFile).not.toHaveBeenCalled();
});

it("returns 401 for an unauthenticated request", async () => {
  mocks.requireUser.mockRejectedValue(new UnauthorizedError());

  const response = await DELETE(new Request("http://localhost"), {
    params: params(),
  });

  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error: "Sign in required" });
  expect(mocks.deleteFile).not.toHaveBeenCalled();
});

it("returns 404 when the file is missing or the caller cannot delete it", async () => {
  mocks.deleteFile.mockRejectedValue(new FileNotFoundError());

  const response = await DELETE(new Request("http://localhost"), {
    params: params(),
  });

  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: "File not found" });
});

it("returns a generic 503 for unexpected deletion errors", async () => {
  mocks.deleteFile.mockRejectedValue(new Error("database password leaked"));

  const response = await DELETE(new Request("http://localhost"), {
    params: params(),
  });

  expect(response.status).toBe(503);
  const body = await response.text();
  expect(JSON.parse(body)).toEqual({ error: "Could not delete file" });
  expect(body).not.toContain("database password leaked");
});

it("returns a generic 503 when auth client setup fails", async () => {
  mocks.createAuthClient.mockRejectedValue(
    new Error("missing Supabase config"),
  );

  const response = await DELETE(new Request("http://localhost"), {
    params: params(),
  });

  expect(response.status).toBe(503);
  const body = await response.text();
  expect(JSON.parse(body)).toEqual({ error: "Could not delete file" });
  expect(mocks.requireUser).not.toHaveBeenCalled();
  expect(mocks.deleteFile).not.toHaveBeenCalled();
});
