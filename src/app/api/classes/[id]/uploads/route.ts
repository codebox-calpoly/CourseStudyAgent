import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { validateUpload } from "@/lib/validateUpload";
import { getDb } from "@/server/db";
import { memberships } from "@/server/db/schema";

const uploadRequestSchema = z.object({
  name: z.string().trim().min(1),
  type: z.string().trim().min(1),
  size: z.number().int().positive(),
});

type SignedInUser = {
  id: string;
};

export type PendingFile = {
  id: string;
  classId: string;
  uploadedBy: string;
  name: string;
  storagePath: string;
  status: "pending";
};

export type UploadRouteDependencies = {
  requireUser: () => Promise<SignedInUser>;
  isMember: (userId: string, classId: string) => Promise<boolean>;
  createFileId: () => string;
  createPendingFile: (file: PendingFile) => Promise<void>;
  createSignedUploadUrl: (storagePath: string) => Promise<string>;
};

function errorResponse(error: string, status: number) {
  return Response.json({ error }, { status });
}

export function createUploadHandler({
  requireUser,
  isMember,
  createFileId,
  createPendingFile,
  createSignedUploadUrl,
}: UploadRouteDependencies) {
  return async function POST(
    request: Request,
    context: RouteContext<"/api/classes/[id]/uploads">,
  ) {
    let user: SignedInUser;

    try {
      user = await requireUser();
    } catch {
      return errorResponse("Authentication required", 401);
    }

    const { id: classId } = await context.params;

    if (!z.string().uuid().safeParse(classId).success) {
      return errorResponse("Invalid class ID", 400);
    }

    let member: boolean;

    try {
      member = await isMember(user.id, classId);
    } catch {
      return errorResponse("Unable to verify class membership", 500);
    }

    if (!member) {
      return errorResponse("You are not a member of this class", 403);
    }

    let body: unknown;

    try {
      body = await request.json();
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }

    const result = uploadRequestSchema.safeParse(body);

    if (!result.success) {
      return errorResponse("Invalid upload request", 400);
    }

    const validation = validateUpload(result.data);

    if (!validation.ok) {
      return errorResponse(validation.reason, 400);
    }

    const fileId = createFileId();
    const storagePath = `${classId}/${user.id}/${fileId}`;

    try {
      await createPendingFile({
        id: fileId,
        classId,
        uploadedBy: user.id,
        name: result.data.name,
        storagePath,
        status: "pending",
      });
    } catch {
      return errorResponse("Unable to create upload", 500);
    }

    let uploadUrl: string;

    try {
      uploadUrl = await createSignedUploadUrl(storagePath);
    } catch {
      return errorResponse("Unable to create upload URL", 500);
    }

    return Response.json({ fileId, uploadUrl }, { status: 201 });
  };
}

async function isMember(userId: string, classId: string) {
  const membership = await getDb().query.memberships.findFirst({
    columns: { id: true },
    where: and(
      eq(memberships.userId, userId),
      eq(memberships.classId, classId),
    ),
  });

  return membership !== undefined;
}

async function unavailableRequireUser(): Promise<SignedInUser> {
  throw new Error("requireUser is unavailable until issue #41 merges");
}

async function unavailableCreatePendingFile(): Promise<void> {
  throw new Error("files.status is unavailable until issue #47 merges");
}

async function unavailableCreateSignedUploadUrl(): Promise<string> {
  throw new Error("Supabase Storage is not configured");
}

// Fail closed until issue #41 provides the real requireUser implementation.
export const POST = createUploadHandler({
  requireUser: unavailableRequireUser,
  isMember,
  createFileId: () => crypto.randomUUID(),
  createPendingFile: unavailableCreatePendingFile,
  createSignedUploadUrl: unavailableCreateSignedUploadUrl,
});
