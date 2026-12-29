import "server-only";
import { z } from "zod";
import { UnauthorizedError } from "./auth";
import {
  getTopicPredictions,
  MAX_TOPICS,
  submitExamReport,
} from "./examReports";
import { ForbiddenError, requireMember } from "./membership";

type Dependencies = {
  requireUser: () => Promise<{ id: string }>;
  getDb: () => Parameters<typeof submitExamReport>[0];
};
const headers = { "Cache-Control": "private, no-store" };
const reportBody = z.strictObject({
  examName: z.string().trim().min(1),
  topics: z.array(z.string().trim().min(1)).min(1).max(MAX_TOPICS),
});
function routeError(error: unknown) {
  if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
    return Response.json(
      { error: error.message },
      { status: error instanceof UnauthorizedError ? 401 : 403, headers },
    );
  }
  return Response.json(
    { error: "Unable to process exam report request" },
    { status: 500, headers },
  );
}
export function createPostExamReportHandler({
  requireUser,
  getDb,
}: Dependencies) {
  return async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> },
  ) {
    try {
      const user = await requireUser();
      const { id } = await params;
      if (!z.uuid().safeParse(id).success)
        return Response.json(
          { error: "Invalid class ID" },
          { status: 400, headers },
        );
      const body = reportBody.safeParse(await request.json().catch(() => null));
      if (!body.success)
        return Response.json(
          { error: "Invalid exam report details" },
          { status: 400, headers },
        );
      await submitExamReport(getDb(), user.id, id, body.data);
      return new Response(null, { status: 204, headers });
    } catch (error) {
      return routeError(error);
    }
  };
}
export function createGetTopicPredictionsHandler({
  requireUser,
  getDb,
}: Dependencies) {
  return async function GET(
    _request: Request,
    { params }: { params: Promise<{ id: string }> },
  ) {
    try {
      const user = await requireUser();
      const { id } = await params;
      if (!z.uuid().safeParse(id).success)
        return Response.json(
          { error: "Invalid class ID" },
          { status: 400, headers },
        );
      const db = getDb();
      await requireMember(db, user.id, id);
      const predictions = await getTopicPredictions(db, id);
      return Response.json(
        predictions.map(({ topic, score, reportCount, signalCount }) => ({
          topic,
          score,
          reportCount,
          signalCount,
        })),
        { headers },
      );
    } catch (error) {
      return routeError(error);
    }
  };
}
