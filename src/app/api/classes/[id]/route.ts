import { requireUser } from "@/server/auth";
import { createGetClassHandler } from "@/server/classRoutes";
import { getDb } from "@/server/db";

export const GET = createGetClassHandler({ requireUser, getDb });
