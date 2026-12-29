import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { createPostExamReportHandler } from "@/server/examReportRoutes";

export const POST = createPostExamReportHandler({ requireUser, getDb });
