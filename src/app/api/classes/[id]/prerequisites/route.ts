import { requireUser } from "@/server/auth";
import { createPrerequisitesHandler } from "@/server/classRoutes";
import { getDb } from "@/server/db";

export const GET = createPrerequisitesHandler({ requireUser, getDb });
