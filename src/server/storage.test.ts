import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));
import { createSignedUploadUrl, downloadFile, getObjectSize } from "./storage";

function fakeClient(method: string, result: unknown) {
  const call = vi.fn().mockResolvedValue(result);
  const from = vi.fn().mockReturnValue({ [method]: call });
  return {
    client: { storage: { from } } as unknown as SupabaseClient,
    from,
    call,
  };
}

const path = "class/user/file";
const failure = new Error("storage failure");

describe("course file storage", () => {
  it("creates a signed upload URL in the private bucket", async () => {
    const fake = fakeClient("createSignedUploadUrl", {
      data: { signedUrl: "https://example.test/upload" },
      error: null,
    });
    await expect(createSignedUploadUrl(fake.client, path)).resolves.toBe(
      "https://example.test/upload",
    );
    expect(fake.from).toHaveBeenCalledWith("course-files");
    expect(fake.call).toHaveBeenCalledWith(path);
  });
  it("propagates signed URL failures", async () => {
    const fake = fakeClient("createSignedUploadUrl", {
      data: null,
      error: failure,
    });
    await expect(createSignedUploadUrl(fake.client, path)).rejects.toBe(
      failure,
    );
  });
  it("downloads bytes", async () => {
    const fake = fakeClient("download", {
      data: new Blob([new Uint8Array([0, 128, 255])]),
      error: null,
    });
    await expect(downloadFile(fake.client, path)).resolves.toEqual(
      new Uint8Array([0, 128, 255]),
    );
    expect(fake.from).toHaveBeenCalledWith("course-files");
    expect(fake.call).toHaveBeenCalledWith(path);
  });
  it("propagates download failures", async () => {
    const fake = fakeClient("download", { data: null, error: failure });
    await expect(downloadFile(fake.client, path)).rejects.toBe(failure);
  });
  it("returns the object size including zero", async () => {
    const fake = fakeClient("info", { data: { size: 0 }, error: null });
    await expect(getObjectSize(fake.client, path)).resolves.toBe(0);
    expect(fake.from).toHaveBeenCalledWith("course-files");
    expect(fake.call).toHaveBeenCalledWith(path);
  });
  it("returns null for a missing object", async () => {
    const fake = fakeClient("info", {
      data: null,
      error: { status: 404, code: "NoSuchKey" },
    });
    await expect(getObjectSize(fake.client, path)).resolves.toBeNull();
  });
  it("propagates metadata failures including a missing bucket", async () => {
    const error = { status: 404, code: "NoSuchBucket" };
    const fake = fakeClient("info", { data: null, error });
    await expect(getObjectSize(fake.client, path)).rejects.toBe(error);
  });
  it("rejects metadata without a valid size", async () => {
    const fake = fakeClient("info", { data: {}, error: null });
    await expect(getObjectSize(fake.client, path)).rejects.toThrow(
      "no valid size",
    );
  });
});
