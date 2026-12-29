import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { createGetTopicPredictionsHandler } from "@/server/examReportRoutes";

export const GET = createGetTopicPredictionsHandler({ requireUser, getDb });
