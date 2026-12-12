import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { createVoteSignalHandler } from "@/server/signalRoutes";

export const PUT = createVoteSignalHandler({ requireUser, getDb });
