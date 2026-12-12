import "server-only";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { signalScore } from "@/lib/signalScore";
import { UnauthorizedError } from "./auth";
import { createRateLimiter } from "./chat/rateLimit";
import { signals, votes } from "./db/schema";
import { ForbiddenError, requireMember } from "./membership";
import {
  createSignal,
  SelfVoteError,
  SignalNotFoundError,
  voteOnSignal,
} from "./signals";

type SignalRouteDependencies = {
  requireUser: () => Promise<{ id: string }>;
  getDb: () => Parameters<typeof createSignal>[0];
};

const signalBody = z.strictObject({
  content: z
    .string()
    .min(1)
    .max(500)
    .refine((value) => !!value.trim()),
  topic: z
    .string()
    .min(1)
    .max(100)
    .refine((value) => !!value.trim()),
  stance: z.enum(["on_exam", "not_on_exam", "info"]),
});
const voteBody = z.strictObject({ value: z.enum(["confirm", "dispute"]) });
const privateHeaders = { "Cache-Control": "private, no-store" };
const checkSignalRateLimit = createRateLimiter(Date.now, 10, 60 * 60_000);

function signalRouteError(error: unknown) {
  let status = 500;
  let message = "Unable to process tip request";
  if (error instanceof UnauthorizedError) {
    status = 401;
    message = error.message;
  } else if (
    error instanceof ForbiddenError ||
    error instanceof SelfVoteError
  ) {
    status = 403;
    message = error.message;
  } else if (error instanceof SignalNotFoundError) {
    status = 404;
    message = "Tip not found";
  }
  return Response.json({ error: message }, { status, headers: privateHeaders });
}

export function createListSignalsHandler({
  requireUser,
  getDb,
}: SignalRouteDependencies) {
  return async function GET(
    _request: Request,
    { params }: { params: Promise<{ id: string }> },
  ) {
    try {
      const user = await requireUser();
      const { id } = await params;
      if (!z.uuid().safeParse(id).success) {
        return Response.json({ error: "Invalid class ID" }, { status: 400 });
      }
      const db = getDb();
      await requireMember(db, user.id, id);
      const tips = await db
        .select({
          id: signals.id,
          content: signals.content,
          topic: signals.topic,
          stance: signals.stance,
          createdAt: signals.createdAt,
          mine: sql<boolean>`${signals.authorId} = ${user.id}`,
          myVote: sql<
            typeof votes.$inferSelect.value | null
          >`max(case when ${votes.userId} = ${user.id} and ${signals.authorId} <> ${user.id} then ${votes.value}::text end)`,
          confirms:
            sql`count(*) filter (where ${votes.value} = ${"confirm"})`.mapWith(
              Number,
            ),
          disputes:
            sql`count(*) filter (where ${votes.value} = ${"dispute"})`.mapWith(
              Number,
            ),
        })
        .from(signals)
        .leftJoin(votes, eq(votes.signalId, signals.id))
        .where(eq(signals.classId, id))
        .groupBy(signals.id)
        .orderBy(signals.createdAt, signals.id);
      return Response.json(
        tips.map((tip) => ({
          ...tip,
          score: signalScore(tip.confirms, tip.disputes),
        })),
        { headers: privateHeaders },
      );
    } catch (error) {
      return signalRouteError(error);
    }
  };
}

export function createPostSignalHandler({
  requireUser,
  getDb,
  checkRateLimit = checkSignalRateLimit,
}: SignalRouteDependencies & { checkRateLimit?: (userId: string) => boolean }) {
  return async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> },
  ) {
    try {
      const user = await requireUser();
      const { id } = await params;
      if (!z.uuid().safeParse(id).success) {
        return Response.json({ error: "Invalid class ID" }, { status: 400 });
      }
      const body = signalBody.safeParse(await request.json().catch(() => null));
      if (!body.success) {
        return Response.json({ error: "Invalid tip details" }, { status: 400 });
      }
      const db = getDb();
      await requireMember(db, user.id, id);
      if (!checkRateLimit(user.id)) {
        return Response.json(
          { error: "Too many tips. Limit is 10 per hour." },
          { status: 429, headers: privateHeaders },
        );
      }
      const { content, topic, stance } = body.data;
      const tip = await createSignal(db, user.id, id, content, topic, stance);
      return Response.json(
        {
          id: tip.id,
          content: tip.content,
          topic,
          stance,
          confirms: 0,
          disputes: 0,
          score: signalScore(0, 0),
          mine: true,
          myVote: null,
          createdAt: tip.createdAt,
        },
        { status: 201, headers: privateHeaders },
      );
    } catch (error) {
      return signalRouteError(error);
    }
  };
}

export function createVoteSignalHandler({
  requireUser,
  getDb,
}: SignalRouteDependencies) {
  return async function PUT(
    request: Request,
    { params }: { params: Promise<{ signalId: string }> },
  ) {
    try {
      const user = await requireUser();
      const { signalId } = await params;
      if (!z.uuid().safeParse(signalId).success) {
        return Response.json({ error: "Invalid tip ID" }, { status: 400 });
      }
      const body = voteBody.safeParse(await request.json().catch(() => null));
      if (!body.success) {
        return Response.json({ error: "Invalid vote" }, { status: 400 });
      }
      await voteOnSignal(getDb(), user.id, signalId, body.data.value);
      return Response.json(
        { signalId, value: body.data.value },
        { headers: privateHeaders },
      );
    } catch (error) {
      return signalRouteError(error);
    }
  };
}
