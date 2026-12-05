import { beforeEach, describe, expect, it, vi } from "vitest";

import { UnauthorizedError } from "@/server/auth";

import { createUploadHandler, type UploadRouteDependencies } from "./route";

vi.mock("server-only", () => ({}));

const CLASS_ID = "550e8400-e29b-41d4-a716-446655440000";
const USER_ID = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
const FILE_ID = "7d444840-9dc0-11d1-b245-5ffdce74fad2";
const UPLOAD_URL = "https://storage.example.test/signed-upload";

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
  let createFileId: ReturnType<
    typeof vi.fn<UploadRouteDependencies["createFileId"]>
  >;
  let createPendingFile: ReturnType<
    typeof vi.fn<UploadRouteDependencies["createPendingFile"]>
  >;
  let createSignedUploadUrl: ReturnType<
    typeof vi.fn<UploadRouteDependencies["createSignedUploadUrl"]>
  >;

  beforeEach(() => {
    requireUser = vi.fn<UploadRouteDependencies["requireUser"]>();
    isMember = vi.fn<UploadRouteDependencies["isMember"]>();
    createFileId = vi.fn<UploadRouteDependencies["createFileId"]>();
    createPendingFile = vi.fn<UploadRouteDependencies["createPendingFile"]>();
    createSignedUploadUrl =
      vi.fn<UploadRouteDependencies["createSignedUploadUrl"]>();

    requireUser.mockResolvedValue({ id: USER_ID });
    isMember.mockResolvedValue(true);
    createFileId.mockReturnValue(FILE_ID);
    createPendingFile.mockResolvedValue(undefined);
    createSignedUploadUrl.mockResolvedValue(UPLOAD_URL);
  });

  function post() {
    return createUploadHandler({
      requireUser,
      isMember,
      createFileId,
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
    const storagePath = `${CLASS_ID}/${USER_ID}/${FILE_ID}`;

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      fileId: FILE_ID,
      uploadUrl: UPLOAD_URL,
    });
    expect(createPendingFile).toHaveBeenCalledWith({
      id: FILE_ID,
      classId: CLASS_ID,
      uploadedBy: USER_ID,
      name: "lecture.pdf",
      storagePath,
      status: "pending",
    });
    expect(createSignedUploadUrl).toHaveBeenCalledWith(storagePath);
    expect(createPendingFile.mock.invocationCallOrder[0]).toBeLessThan(
      createSignedUploadUrl.mock.invocationCallOrder[0],
    );
  });
});
