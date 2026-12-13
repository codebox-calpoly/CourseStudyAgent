import { requireUser } from "@/server/auth";
import { createJoinClassHandler } from "@/server/classRoutes";
import { getDb } from "@/server/db";

export const POST = createJoinClassHandler({ requireUser, getDb });
