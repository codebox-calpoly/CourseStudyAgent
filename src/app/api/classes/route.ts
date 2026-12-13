import { requireUser } from "@/server/auth";
import {
  createCreateClassHandler,
  createListClassesHandler,
} from "@/server/classRoutes";
import { getDb } from "@/server/db";

export const GET = createListClassesHandler({ requireUser, getDb });
export const POST = createCreateClassHandler({ requireUser, getDb });
