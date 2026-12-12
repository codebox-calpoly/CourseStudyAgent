import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import {
  createListSignalsHandler,
  createPostSignalHandler,
} from "@/server/signalRoutes";

export const GET = createListSignalsHandler({ requireUser, getDb });
export const POST = createPostSignalHandler({ requireUser, getDb });
