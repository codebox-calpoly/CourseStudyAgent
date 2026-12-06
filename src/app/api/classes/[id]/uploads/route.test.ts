import { beforeEach, describe, expect, it, vi } from "vitest";

import { UnauthorizedError } from "@/server/auth";

import { createUploadHandler, type UploadRouteDependencies } from "./route";

vi.mock("server-only", () => ({}));

const CLASS_ID = "550e8400-e29b-41d4-a716-446655440000";
const USER_ID = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
const UPLOAD_URL = "https://storage.example.test/signed-upload";
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function request(body: BodyInit) {
  return new Request(`http://localhost/api/classes/${CLASS_ID}/uploads`, {
    body,
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
}

function context(classId = CLASS_ID) {
  return {
    params: Promise.resolve({ id: classId }),
  } as RouteContext<"/api/classes/[id]/uploads">;
}

describe("POST /api/classes/[id]/uploads", () => {
  let requireUser: ReturnType<
    typeof vi.fn<UploadRouteDependencies["requireUser"]>
  >;
  let isMember: ReturnType<typeof vi.fn<UploadRouteDependencies["isMember"]>>;
  let createPendingFile: ReturnType<
    typeof vi.fn<UploadRouteDependencies["createPendingFile"]>
  >;
  let createSignedUploadUrl: ReturnType<
    typeof vi.fn<UploadRouteDependencies["createSignedUploadUrl"]>
  >;

  beforeEach(() => {
    requireUser = vi.fn<UploadRouteDependencies["requireUser"]>();
    isMember = vi.fn<UploadRouteDependencies["isMember"]>();
    createPendingFile = vi.fn<UploadRouteDependencies["createPendingFile"]>();
    createSignedUploadUrl =
      vi.fn<UploadRouteDependencies["createSignedUploadUrl"]>();

    requireUser.mockResolvedValue({ id: USER_ID });
    isMember.mockResolvedValue(true);
    createPendingFile.mockResolvedValue(undefined);
    createSignedUploadUrl.mockResolvedValue(UPLOAD_URL);
  });

  function post() {
    return createUploadHandler({
      requireUser,
      isMember,
      createPendingFile,
      createSignedUploadUrl,
    });
  }

  it("returns 401 when requireUser throws", async () => {
    requireUser.mockRejectedValue(new UnauthorizedError());

    const response = await post()(request("{}"), context());

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      error: "Authentication required",
    });
    expect(isMember).not.toHaveBeenCalled();
    expect(createPendingFile).not.toHaveBeenCalled();
  });

  it("returns 403 when the user is not a class member", async () => {
    isMember.mockResolvedValue(false);

    const response = await post()(request("{}"), context());

    expect(response.status).toBe(403);
    expect(isMember).toHaveBeenCalledWith(USER_ID, CLASS_ID);
    expect(createPendingFile).not.toHaveBeenCalled();
  });

  it("rejects an unsupported file type without creating a file row", async () => {
    const response = await post()(
      request(
        JSON.stringify({
          name: "program.exe",
          type: "application/x-msdownload",
          size: 1,
        }),
      ),
      context(),
    );

    expect(response.status).toBe(400);
    expect(createPendingFile).not.toHaveBeenCalled();
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it("rejects a file over 25 MB without creating a file row", async () => {
    const response = await post()(
      request(
        JSON.stringify({
          name: "lecture.pdf",
          type: "application/pdf",
          size: 25 * 1024 * 1024 + 1,
        }),
      ),
      context(),
    );

    expect(response.status).toBe(400);
    expect(createPendingFile).not.toHaveBeenCalled();
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it("does not create a file row when signed URL creation fails", async () => {
    createSignedUploadUrl.mockRejectedValue(new Error("Storage unavailable"));

    const response = await post()(
      request(
        JSON.stringify({
          name: "lecture.pdf",
          type: "application/pdf",
          size: 1024,
        }),
      ),
      context(),
    );

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: "Unable to create upload URL",
    });
    expect(createPendingFile).not.toHaveBeenCalled();
  });

  it("creates a pending file and returns its signed upload URL", async () => {
    const response = await post()(
      request(
        JSON.stringify({
          name: "lecture.pdf",
          type: "application/pdf",
          size: 1024,
        }),
      ),
      context(),
    );
    const body = (await response.json()) as {
      fileId: string;
      uploadUrl: string;
    };
    const storagePath = `${CLASS_ID}/${USER_ID}/${body.fileId}`;

    expect(response.status).toBe(201);
    expect(body.fileId).toMatch(UUID_V4);
    expect(body.uploadUrl).toBe(UPLOAD_URL);
    expect(createPendingFile).toHaveBeenCalledWith({
      id: body.fileId,
      classId: CLASS_ID,
      uploadedBy: USER_ID,
      name: "lecture.pdf",
      storagePath,
      status: "pending",
    });
    expect(createSignedUploadUrl).toHaveBeenCalledWith(storagePath);
    expect(createSignedUploadUrl.mock.invocationCallOrder[0]).toBeLessThan(
      createPendingFile.mock.invocationCallOrder[0],
    );
  });
});
