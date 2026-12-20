import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const bucket = "course-files";

/** Create a privileged client only when a server operation needs it. */
export function createStorageClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase Storage is not configured");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function createSignedUploadUrl(
  client: SupabaseClient,
  storagePath: string,
): Promise<string> {
  const { data, error } = await client.storage
    .from(bucket)
    .createSignedUploadUrl(storagePath);
  if (error) throw error;
  return data.signedUrl;
}

export async function downloadFile(
  client: SupabaseClient,
  storagePath: string,
): Promise<Uint8Array> {
  const { data, error } = await client.storage
    .from(bucket)
    .download(storagePath);
  if (error) throw error;
  return new Uint8Array(await data.arrayBuffer());
}

export async function getObjectSize(
  client: SupabaseClient,
  storagePath: string,
): Promise<number | null> {
  const { data, error } = await client.storage.from(bucket).info(storagePath);
  if (error) {
    const code = "code" in error ? error.code : undefined;
    if (code === "NoSuchKey" || (error.status === 404 && code === undefined))
      return null;
    throw error;
  }
  if (
    typeof data.size !== "number" ||
    !Number.isSafeInteger(data.size) ||
    data.size < 0
  ) {
    throw new Error("Storage object has no valid size");
  }
  return data.size;
}
