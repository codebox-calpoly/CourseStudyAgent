import { requireUser } from "@/server/auth";
import { createMeHandler } from "@/server/classRoutes";
import { getDb } from "@/server/db";

export const GET = createMeHandler({ requireUser, getDb });
