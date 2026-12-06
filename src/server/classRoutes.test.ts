import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { UnauthorizedError } from "./auth";
import {
  createCreateClassHandler,
  createGetClassHandler,
  createJoinClassHandler,
  createListClassesHandler,
  createMeHandler,
  createPrerequisitesHandler,
} from "./classRoutes";
import {
  type createClass,
  ExpiredCodeError,
  InvalidCodeError,
  type joinClass,
} from "./classes";
import { createRateLimiter } from "./chat/rateLimit";
import { ForbiddenError } from "./membership";

vi.mock("server-only", () => ({}));

const userId = "00000000-0000-4000-8000-000000000001";
const otherUserId = "00000000-0000-4000-8000-000000000002";
const noClassesUserId = "00000000-0000-4000-8000-000000000003";
const studentClassId = "11111111-1111-4111-8111-111111111111";
const professorClassId = "22222222-2222-4222-8222-222222222222";
const otherClassId = "33333333-3333-4333-8333-333333333333";
const user = { id: userId, email: "student@calpoly.edu" };
const expectedClasses = [
  {
    classId: studentClassId,
    course: "CSC 101",
    term: "Fall 2026",
    section: "01",
    professor: "Professor One",
    role: "student",
  },
  {
    classId: professorClassId,
    course: "CSC 202",
    term: "Winter 2027",
    section: "02",
    professor: "Professor Two",
    role: "professor",
  },
];
const client = new PGlite();
const db = drizzle(client);

beforeAll(async () => {
  await client.exec(`
    CREATE TABLE classes (id uuid, course text, term text, section text, professor text);
    CREATE TABLE memberships (user_id uuid, class_id uuid, role text);
    CREATE TABLE prerequisites (class_id uuid, prerequisite_class_id uuid);
  `);
  await client.query(
    `INSERT INTO classes (id, course, term, section, professor) VALUES
      ($1, 'CSC 101', 'Fall 2026', '01', 'Professor One'),
      ($2, 'CSC 202', 'Winter 2027', '02', 'Professor Two'),
      ($3, 'CSC 203', 'Winter 2027', '03', 'Professor Three')`,
    [studentClassId, professorClassId, otherClassId],
  );
  await client.query(
    `INSERT INTO memberships (user_id, class_id, role) VALUES
      ($1, $2, 'student'), ($1, $3, 'professor'),
      ($4, $2, 'professor'), ($4, $5, 'student')`,
    [userId, studentClassId, professorClassId, otherUserId, otherClassId],
  );
  await client.query(
    `INSERT INTO prerequisites (class_id, prerequisite_class_id) VALUES
      ($1, $2), ($1, $3), ($3, $2)`,
    [professorClassId, studentClassId, otherClassId],
  );
});

afterAll(() => client.close());

function dependencies() {
  return {
    requireUser: vi.fn(async () => user),
    getDb: vi.fn(() => db),
  };
}

function classContext(id = studentClassId) {
  return { params: Promise.resolve({ id }) };
}

const classRequest = new Request(
  `http://localhost/api/classes/${studentClassId}`,
);

test("GET prerequisites returns direct prerequisite details without requiring membership in them", async () => {
  const response = await createPrerequisitesHandler(dependencies())(
    classRequest,
    classContext(professorClassId),
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const body = await response.json();
  expect(body).toEqual(
    expect.arrayContaining([
      {
        classId: studentClassId,
        course: "CSC 101",
        term: "Fall 2026",
        section: "01",
        professor: "Professor One",
      },
      {
        classId: otherClassId,
        course: "CSC 203",
        term: "Winter 2027",
        section: "03",
        professor: "Professor Three",
      },
    ]),
  );
  expect(body).toHaveLength(2);
});

test("GET prerequisites returns [] when there are no prerequisites", async () => {
  const response = await createPrerequisitesHandler(dependencies())(
    classRequest,
    classContext(),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual([]);
});

test("GET prerequisites rejects signed-out requests before accessing the database", async () => {
  const deps = dependencies();
  deps.requireUser.mockRejectedValue(new UnauthorizedError());
  const response = await createPrerequisitesHandler(deps)(
    classRequest,
    classContext(),
  );
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error: "Authentication required" });
  expect(deps.getDb).not.toHaveBeenCalled();
});

test("GET prerequisites rejects malformed class IDs before accessing the database", async () => {
  const deps = dependencies();
  const response = await createPrerequisitesHandler(deps)(
    classRequest,
    classContext("invalid"),
  );
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "Invalid class ID" });
  expect(deps.getDb).not.toHaveBeenCalled();
});

test.each([otherClassId, "44444444-4444-4444-8444-444444444444"])(
  "GET prerequisites denies non-members for class %s even if they belong to a prerequisite",
  async (id) => {
    const response = await createPrerequisitesHandler(dependencies())(
      classRequest,
      classContext(id),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Class membership required",
    });
  },
);

test("GET prerequisites hides internal database failures", async () => {
  const deps = dependencies();
  deps.getDb.mockImplementation(() => {
    throw new Error("Private database details");
  });
  const response = await createPrerequisitesHandler(deps)(
    classRequest,
    classContext(),
  );
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: "Unable to load prerequisites",
  });
});

test.each(expectedClasses)(
  "GET /api/classes/{id} returns only class details for a $role member",
  async ({ classId, course, term, section, professor }) => {
    const response = await createGetClassHandler(dependencies())(
      classRequest,
      classContext(classId),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      classId,
      course,
      term,
      section,
      professor,
    });
  },
);

test("GET /api/classes/{id} checks sign-in before validating the ID or accessing the database", async () => {
  const deps = dependencies();
  deps.requireUser.mockRejectedValue(new UnauthorizedError());
  const response = await createGetClassHandler(deps)(
    classRequest,
    classContext("invalid"),
  );
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error: "Authentication required" });
  expect(deps.getDb).not.toHaveBeenCalled();
});

test.each(["", "invalid", "' OR 1=1 --"])(
  "GET /api/classes/{id} rejects invalid ID %j before database access",
  async (id) => {
    const deps = dependencies();
    const response = await createGetClassHandler(deps)(
      classRequest,
      classContext(id),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid class ID" });
    expect(deps.getDb).not.toHaveBeenCalled();
  },
);

test.each([otherClassId, "44444444-4444-4444-8444-444444444444"])(
  "GET /api/classes/{id} denies non-members without revealing whether class %s exists",
  async (id) => {
    const response = await createGetClassHandler(dependencies())(
      classRequest,
      classContext(id),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Class membership required",
    });
  },
);

test.each(["session", "database"])(
  "GET /api/classes/{id} hides internal %s failures",
  async (failure) => {
    const deps = dependencies();
    const error = new Error("Private service details");
    if (failure === "session") deps.requireUser.mockRejectedValue(error);
    else
      deps.getDb.mockImplementation(() => {
        throw error;
      });
    const response = await createGetClassHandler(deps)(
      classRequest,
      classContext(),
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Unable to load class" });
  },
);

test.each([
  ["/api/me", createMeHandler],
  ["/api/classes", createListClassesHandler],
] as const)(
  "GET %s returns 401 before accessing the database when signed out",
  async (_route, createHandler) => {
    const deps = dependencies();
    deps.requireUser.mockRejectedValue(new UnauthorizedError());
    const response = await createHandler(deps)();
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Authentication required" });
    expect(deps.getDb).not.toHaveBeenCalled();
  },
);

test("GET /api/me returns only the caller's email and classes with their roles", async () => {
  const response = await createMeHandler(dependencies())();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const body = await response.json();
  expect(body).toEqual({
    user: { email: user.email },
    classes: expect.arrayContaining(expectedClasses),
  });
  expect(body.classes).toHaveLength(2);
});

test.each([
  ["/api/me", createMeHandler],
  ["/api/classes", createListClassesHandler],
] as const)(
  "GET %s maps ForbiddenError to 403",
  async (_route, createHandler) => {
    const deps = dependencies();
    deps.requireUser.mockRejectedValue(new ForbiddenError());
    const response = await createHandler(deps)();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Class membership required",
    });
    expect(deps.getDb).not.toHaveBeenCalled();
  },
);

test("GET /api/classes returns only the caller's classes as an array", async () => {
  const response = await createListClassesHandler(dependencies())();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const body = await response.json();
  expect(body).toEqual(expect.arrayContaining(expectedClasses));
  expect(body).toHaveLength(expectedClasses.length);
});

test("GET /api/classes returns an empty array for a user without memberships", async () => {
  const deps = dependencies();
  deps.requireUser.mockResolvedValue({ ...user, id: noClassesUserId });
  const response = await createListClassesHandler(deps)();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual([]);
});

test("GET /api/me returns an empty class list for a user without memberships", async () => {
  const deps = dependencies();
  deps.requireUser.mockResolvedValue({ ...user, id: noClassesUserId });
  const response = await createMeHandler(deps)();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    user: { email: user.email },
    classes: [],
  });
});

test("GET /api/me handles database failures without exposing internal details", async () => {
  const deps = dependencies();
  deps.getDb.mockImplementationOnce(() => {
    throw new Error("Private database connection details");
  });
  const response = await createMeHandler(deps)();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: "Unable to load your classes",
  });
});

test("GET /api/me keeps unexpected session failures separate from signed-out errors", async () => {
  const deps = dependencies();
  deps.requireUser.mockRejectedValue(new Error("Session service unavailable"));
  const response = await createMeHandler(deps)();
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error: "Unable to load your classes",
  });
  expect(deps.getDb).not.toHaveBeenCalled();
});

const classDetails = {
  course: "CSC 202",
  term: "Winter 2027",
  section: "01",
  professor: "Professor Lee",
};

function createDependencies() {
  // Creation is tested in classes.test.ts; these tests cover the HTTP boundary.
  const database = {} as Parameters<typeof createClass>[0];
  return {
    requireUser: vi.fn(async () => user),
    getDb: vi.fn(() => database),
    createClass: vi.fn<typeof createClass>().mockResolvedValue({
      classId: studentClassId,
      code: "AB2CD3",
    }),
  };
}

function createRequest(body: unknown = classDetails) {
  return new Request("http://localhost/api/classes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function joinDependencies() {
  const database = {} as Parameters<typeof joinClass>[0];
  return {
    requireUser: vi.fn(async () => user),
    getDb: vi.fn(() => database),
    joinClass: vi.fn<typeof joinClass>().mockResolvedValue({
      classId: studentClassId,
    }),
    checkRateLimit: vi.fn(createRateLimiter(Date.now, 10)),
  };
}

function joinRequest(body: unknown = { code: " ab2cd3 " }) {
  return new Request("http://localhost/api/classes/join", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("POST /api/classes/join delegates the code to joinClass with the session user", async () => {
  const deps = joinDependencies();
  const response = await createJoinClassHandler(deps)(joinRequest());
  expect(deps.joinClass).toHaveBeenCalledExactlyOnceWith(
    deps.getDb.mock.results[0].value,
    userId,
    " ab2cd3 ",
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({ classId: studentClassId });
});

test("POST /api/classes/join checks sign-in before rate limiting or reading the request", async () => {
  const deps = joinDependencies();
  deps.requireUser.mockRejectedValue(new UnauthorizedError());
  const request = joinRequest();
  const readBody = vi.spyOn(request, "json");
  const response = await createJoinClassHandler(deps)(request);
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error: "Authentication required" });
  expect(deps.checkRateLimit).not.toHaveBeenCalled();
  expect(readBody).not.toHaveBeenCalled();
  expect(deps.getDb).not.toHaveBeenCalled();
  expect(deps.joinClass).not.toHaveBeenCalled();
});

test.each([
  null,
  [],
  {},
  { code: "" },
  { code: 123 },
  { code: null },
  { code: "AB2CD3", userId: otherUserId },
])(
  "POST /api/classes/join rejects invalid body %j before database access",
  async (body) => {
    const deps = joinDependencies();
    const response = await createJoinClassHandler(deps)(joinRequest(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid join code" });
    expect(deps.getDb).not.toHaveBeenCalled();
    expect(deps.joinClass).not.toHaveBeenCalled();
  },
);

test("POST /api/classes/join returns 400 for malformed JSON", async () => {
  const deps = joinDependencies();
  const response = await createJoinClassHandler(deps)(
    new Request("http://localhost/api/classes/join", {
      method: "POST",
      body: "{",
    }),
  );
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "Invalid join code" });
  expect(deps.getDb).not.toHaveBeenCalled();
});

test.each([
  [new InvalidCodeError(), 400, "Invalid join code"],
  [new ExpiredCodeError(), 400, "Expired join code"],
  [new ForbiddenError(), 403, "Class membership required"],
] as const)(
  "POST /api/classes/join maps %s to %i",
  async (error, status, message) => {
    const deps = joinDependencies();
    deps.joinClass.mockRejectedValue(error);
    const response = await createJoinClassHandler(deps)(joinRequest());
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: message });
  },
);

test("POST /api/classes/join limits all attempts per user and resets after one minute", async () => {
  let time = 0;
  const deps = joinDependencies();
  deps.checkRateLimit = vi.fn(createRateLimiter(() => time, 10));
  deps.joinClass.mockRejectedValue(new InvalidCodeError());
  const handler = createJoinClassHandler(deps);
  for (let attempt = 0; attempt < 10; attempt++) {
    // Malformed requests count too, before any database lookup is made.
    const response = await handler(
      joinRequest(attempt === 0 ? {} : { code: "WRONG2" }),
    );
    expect(response.status).toBe(400);
  }
  deps.joinClass.mockResolvedValue({ classId: studentClassId });
  const blockedRequest = joinRequest();
  const readBody = vi.spyOn(blockedRequest, "json");
  const blocked = await createJoinClassHandler(deps)(blockedRequest);
  expect(blocked.status).toBe(429);
  expect(await blocked.json()).toEqual({
    error: "Too many join attempts. Try again in a minute.",
  });
  expect(readBody).not.toHaveBeenCalled();
  expect(deps.getDb).toHaveBeenCalledTimes(9);
  expect(deps.joinClass).toHaveBeenCalledTimes(9);

  deps.requireUser.mockResolvedValue({ ...user, id: otherUserId });
  expect((await handler(joinRequest())).status).toBe(200);
  deps.requireUser.mockResolvedValue(user);
  time = 59_999;
  expect((await handler(joinRequest())).status).toBe(429);
  time = 60_000;
  expect((await handler(joinRequest())).status).toBe(200);
});

test.each(["session", "database", "join"])(
  "POST /api/classes/join hides internal %s failures",
  async (failure) => {
    const deps = joinDependencies();
    const error = new Error("Private service details");
    if (failure === "session") deps.requireUser.mockRejectedValue(error);
    else if (failure === "database")
      deps.getDb.mockImplementation(() => {
        throw error;
      });
    else deps.joinClass.mockRejectedValue(error);
    const response = await createJoinClassHandler(deps)(joinRequest());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Unable to join class" });
  },
);

test("POST /api/classes delegates to createClass with the session user and returns 201", async () => {
  const deps = createDependencies();
  const response = await createCreateClassHandler(deps)(createRequest());
  expect(deps.createClass).toHaveBeenCalledExactlyOnceWith(
    deps.getDb.mock.results[0].value,
    userId,
    classDetails,
  );
  expect(response.status).toBe(201);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.json()).toEqual({
    classId: studentClassId,
    code: "AB2CD3",
  });
});

test("POST /api/classes rejects signed-out requests before reading the body or database", async () => {
  const deps = createDependencies();
  deps.requireUser.mockRejectedValue(new UnauthorizedError());
  const request = createRequest();
  const readBody = vi.spyOn(request, "json");
  const response = await createCreateClassHandler(deps)(request);
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error: "Authentication required" });
  expect(readBody).not.toHaveBeenCalled();
  expect(deps.getDb).not.toHaveBeenCalled();
  expect(deps.createClass).not.toHaveBeenCalled();
});

test.each([
  null,
  [],
  {},
  ...Object.keys(classDetails).flatMap((field) => [
    { ...classDetails, [field]: undefined },
    { ...classDetails, [field]: "" },
    { ...classDetails, [field]: 123 },
  ]),
  { ...classDetails, userId: otherUserId },
  { ...classDetails, role: "professor" },
])(
  "POST /api/classes rejects invalid details %j without writing",
  async (body) => {
    const deps = createDependencies();
    const response = await createCreateClassHandler(deps)(createRequest(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid class details" });
    expect(deps.getDb).not.toHaveBeenCalled();
    expect(deps.createClass).not.toHaveBeenCalled();
  },
);

test("POST /api/classes returns 400 for malformed JSON", async () => {
  const deps = createDependencies();
  const response = await createCreateClassHandler(deps)(
    new Request("http://localhost/api/classes", { method: "POST", body: "{" }),
  );
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "Invalid class details" });
  expect(deps.createClass).not.toHaveBeenCalled();
});

test("POST /api/classes maps forbidden errors to 403", async () => {
  const deps = createDependencies();
  deps.createClass.mockRejectedValue(new ForbiddenError());
  const response = await createCreateClassHandler(deps)(createRequest());
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: "Class membership required" });
});

test.each(["session", "database", "creation"])(
  "POST /api/classes hides internal %s failures behind a 500 response",
  async (failure) => {
    const deps = createDependencies();
    const error = new Error("Private service details");
    if (failure === "session") deps.requireUser.mockRejectedValue(error);
    else if (failure === "database")
      deps.getDb.mockImplementation(() => {
        throw error;
      });
    else deps.createClass.mockRejectedValue(error);
    const response = await createCreateClassHandler(deps)(createRequest());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Unable to create class" });
  },
);
