import { z } from "zod";

import { validateUpload } from "@/lib/validateUpload";
import { requireUser, UnauthorizedError } from "@/server/auth";
import { getDb } from "@/server/db";
import { files } from "@/server/db/schema";
import { ForbiddenError, requireMember } from "@/server/membership";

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
  createPendingFile: (file: PendingFile) => Promise<void>;
  createSignedUploadUrl: (storagePath: string) => Promise<string>;
};

function errorResponse(error: string, status: number) {
  return Response.json({ error }, { status });
}

export function createUploadHandler({
  requireUser,
  isMember,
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
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        return errorResponse(error.message, 401);
      }

      throw error;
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

    const fileId = crypto.randomUUID();
    const storagePath = `${classId}/${user.id}/${fileId}`;

    let uploadUrl: string;

    try {
      uploadUrl = await createSignedUploadUrl(storagePath);
    } catch {
      return errorResponse("Unable to create upload URL", 500);
    }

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

    return Response.json({ fileId, uploadUrl }, { status: 201 });
  };
}

async function isMember(userId: string, classId: string): Promise<boolean> {
  try {
    await requireMember(getDb(), userId, classId);
    return true;
  } catch (error) {
    if (error instanceof ForbiddenError) return false;
    throw error;
  }
}

export async function createPendingFile(file: PendingFile): Promise<void> {
  await getDb().insert(files).values(file);
}

async function unavailableCreateSignedUploadUrl(): Promise<string> {
  throw new Error("Supabase Storage is not configured");
}

// TO DO: Replace the remaining Storage placeholder during integration.
/** Validates an upload request and returns a signed URL for direct file upload. */
export const POST = createUploadHandler({
  requireUser,
  isMember,
  createPendingFile,
  createSignedUploadUrl: unavailableCreateSignedUploadUrl,
});
