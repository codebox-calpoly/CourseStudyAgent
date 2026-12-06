import "server-only";
import { eq, inArray } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";
import { UnauthorizedError } from "./auth";
import { createRateLimiter } from "./chat/rateLimit";
import {
  createClass,
  ExpiredCodeError,
  InvalidCodeError,
  joinClass,
} from "./classes";
import { classes, memberships } from "./db/schema";
import { getClassScope } from "./getClassScope";
import { ForbiddenError, requireMember } from "./membership";

export type ClassRouteDependencies = {
  requireUser: () => Promise<{ id: string; email?: string }>;
  getDb: () => Pick<PgDatabase<PgQueryResultHKT>, "select">;
};

function createClassListHandler(
  { requireUser, getDb }: ClassRouteDependencies,
  includeUser: boolean,
) {
  return async function GET() {
    try {
      const user = await requireUser();
      const userClasses = await getDb()
        .select({
          classId: classes.id,
          course: classes.course,
          term: classes.term,
          section: classes.section,
          professor: classes.professor,
          role: memberships.role,
        })
        .from(memberships)
        .innerJoin(classes, eq(memberships.classId, classes.id))
        .where(eq(memberships.userId, user.id));

      return Response.json(
        includeUser
          ? { user: { email: user.email }, classes: userClasses }
          : userClasses,
        { headers: { "Cache-Control": "private, no-store" } },
      );
    } catch (error) {
      if (
        error instanceof UnauthorizedError ||
        error instanceof ForbiddenError
      ) {
        return Response.json(
          { error: error.message },
          { status: error instanceof UnauthorizedError ? 401 : 403 },
        );
      }
      return Response.json(
        { error: "Unable to load your classes" },
        { status: 500 },
      );
    }
  };
}

export function createMeHandler(dependencies: ClassRouteDependencies) {
  return createClassListHandler(dependencies, true);
}

export function createListClassesHandler(dependencies: ClassRouteDependencies) {
  return createClassListHandler(dependencies, false);
}

function createMemberClassHandler(
  { requireUser, getDb }: ClassRouteDependencies,
  load: (
    db: ReturnType<ClassRouteDependencies["getDb"]>,
    id: string,
  ) => Promise<unknown>,
  errorMessage: string,
) {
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
      return Response.json(await load(db, id), {
        headers: { "Cache-Control": "private, no-store" },
      });
    } catch (error) {
      if (
        error instanceof UnauthorizedError ||
        error instanceof ForbiddenError
      ) {
        return Response.json(
          { error: error.message },
          { status: error instanceof UnauthorizedError ? 401 : 403 },
        );
      }
      return Response.json({ error: errorMessage }, { status: 500 });
    }
  };
}

const classFields = {
  classId: classes.id,
  course: classes.course,
  term: classes.term,
  section: classes.section,
  professor: classes.professor,
};

export function createGetClassHandler(dependencies: ClassRouteDependencies) {
  return createMemberClassHandler(
    dependencies,
    async (db, id) => {
      const [details] = await db
        .select(classFields)
        .from(classes)
        .where(eq(classes.id, id))
        .limit(1);
      if (!details) throw new ForbiddenError();
      return details;
    },
    "Unable to load class",
  );
}

export function createPrerequisitesHandler(
  dependencies: ClassRouteDependencies,
) {
  return createMemberClassHandler(
    dependencies,
    async (db, id) => {
      const prerequisiteIds = (await getClassScope(id, db)).filter(
        (classId) => classId !== id,
      );
      if (prerequisiteIds.length === 0) return [];
      return db
        .select(classFields)
        .from(classes)
        .where(inArray(classes.id, prerequisiteIds));
    },
    "Unable to load prerequisites",
  );
}

const createClassBody = z.strictObject({
  course: z.string().min(1),
  term: z.string().min(1),
  section: z.string().min(1),
  professor: z.string().min(1),
});

const joinClassBody = z.strictObject({ code: z.string().min(1) });
const checkJoinRateLimit = createRateLimiter(Date.now, 10);

export function createCreateClassHandler({
  requireUser,
  getDb,
  createClass: saveClass = createClass,
}: Pick<ClassRouteDependencies, "requireUser"> & {
  getDb: () => Parameters<typeof createClass>[0];
  createClass?: typeof createClass;
}) {
  return async function POST(request: Request) {
    try {
      const user = await requireUser();
      const body = createClassBody.safeParse(
        await request.json().catch(() => null),
      );
      if (!body.success) {
        return Response.json(
          { error: "Invalid class details" },
          { status: 400 },
        );
      }

      const result = await saveClass(getDb(), user.id, body.data);
      return Response.json(result, {
        status: 201,
        headers: { "Cache-Control": "private, no-store" },
      });
    } catch (error) {
      if (
        error instanceof UnauthorizedError ||
        error instanceof ForbiddenError
      ) {
        return Response.json(
          { error: error.message },
          { status: error instanceof UnauthorizedError ? 401 : 403 },
        );
      }
      return Response.json(
        { error: "Unable to create class" },
        { status: 500 },
      );
    }
  };
}

export function createJoinClassHandler({
  requireUser,
  getDb,
  joinClass: join = joinClass,
  checkRateLimit = checkJoinRateLimit,
}: Pick<ClassRouteDependencies, "requireUser"> & {
  getDb: () => Parameters<typeof joinClass>[0];
  joinClass?: typeof joinClass;
  checkRateLimit?: (userId: string) => boolean;
}) {
  return async function POST(request: Request) {
    try {
      const user = await requireUser();
      if (!checkRateLimit(user.id)) {
        return Response.json(
          { error: "Too many join attempts. Try again in a minute." },
          { status: 429 },
        );
      }

      const body = joinClassBody.safeParse(
        await request.json().catch(() => null),
      );
      if (!body.success) {
        return Response.json({ error: "Invalid join code" }, { status: 400 });
      }

      const result = await join(getDb(), user.id, body.data.code);
      return Response.json(result, {
        headers: { "Cache-Control": "private, no-store" },
      });
    } catch (error) {
      if (
        error instanceof UnauthorizedError ||
        error instanceof ForbiddenError ||
        error instanceof InvalidCodeError ||
        error instanceof ExpiredCodeError
      ) {
        const status =
          error instanceof UnauthorizedError
            ? 401
            : error instanceof ForbiddenError
              ? 403
              : 400;
        return Response.json({ error: error.message }, { status });
      }
      return Response.json({ error: "Unable to join class" }, { status: 500 });
    }
  };
}
