export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024;

export const allowedMimeTypeValues = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "image/png",
  "image/jpeg",
  "text/plain",
] as const;

export type AllowedMimeType = (typeof allowedMimeTypeValues)[number];

export const allowedMimeTypes: ReadonlySet<string> = new Set(
  allowedMimeTypeValues,
);

export function validateUpload(file: {
  name: string;
  type: string;
  size: number;
}): { ok: true } | { ok: false; reason: string } {
  if (!allowedMimeTypes.has(file.type)) {
    return {
      ok: false,
      reason: "Unsupported file type",
    };
  }

  if (file.size <= 0) {
    return {
      ok: false,
      reason: "File is empty",
    };
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      ok: false,
      reason: "File exceeds the 25MB size limit",
    };
  }

  return { ok: true };
}
