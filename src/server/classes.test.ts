import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createClass,
  ExpiredCodeError,
  InvalidCodeError,
  joinClass,
} from "./classes";
import type { getDb } from "./db";
import { classes, joinCodes, memberships } from "./db/schema";

type Database = ReturnType<typeof getDb>;
type State = {
  classes: Array<{
    id: string;
    course: string;
    term: string;
    section: string;
    professor: string;
  }>;
  memberships: Array<{ userId: string; classId: string; role: string }>;
  codes: Array<{ classId: string; code: string; expiresAt: Date }>;
};

function fakeDatabase() {
  let state: State = { classes: [], memberships: [], codes: [] };
  let failCodeInsert = false;
  const dialect = new PgDialect();
  const client = (getState: () => State) => ({
    insert(table: unknown) {
      return {
        values(value: Record<string, unknown>) {
          if (table === classes) {
            return {
              returning: async () => {
                const row = {
                  ...value,
                  id: "class-1",
                } as State["classes"][number];
                getState().classes.push(row);
                return [{ id: row.id }];
              },
            };
          }
          if (table === joinCodes) {
            if (failCodeInsert)
              return Promise.reject(new Error("code insert failed"));
            getState().codes.push(value as State["codes"][number]);
            return Promise.resolve();
          }
          if (table === memberships) {
            const row = value as State["memberships"][number];
            return {
              then(resolve: (value: void) => void) {
                getState().memberships.push(row);
                resolve();
              },
              onConflictDoNothing: async () => {
                if (
                  !getState().memberships.some(
                    (m) => m.userId === row.userId && m.classId === row.classId,
                  )
                )
                  getState().memberships.push(row);
              },
            };
          }
          throw new Error("Unexpected table");
        },
      };
    },
    select() {
      return {
        from: () => ({
          where: (condition: SQL) => ({
            limit: async () => {
              const [code] = dialect.sqlToQuery(condition).params;
              return getState().codes.filter((row) => row.code === code);
            },
          }),
        }),
      };
    },
  });
  const db = {
    ...client(() => state),
    async transaction<T>(
      callback: (tx: ReturnType<typeof client>) => Promise<T>,
    ) {
      const draft = structuredClone(state);
      const result = await callback(client(() => draft));
      state = draft;
      return result;
    },
  } as unknown as Database;
  return {
    db,
    state: () => state,
    failCodeInsert: () => {
      failCodeInsert = true;
    },
  };
}

const details = {
  course: "CSC 101",
  term: "Fall 2026",
  section: "01",
  professor: "Professor",
};
afterEach(() => vi.useRealTimers());

describe("class creation and joining", () => {
  it("creates the class, professor membership, and a code expiring in 14 days", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    const store = fakeDatabase();
    const result = await createClass(store.db, "professor-1", details);
    expect(result).toEqual({
      classId: "class-1",
      code: expect.stringMatching(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/),
    });
    expect(store.state().classes).toEqual([{ id: result.classId, ...details }]);
    expect(store.state().memberships).toEqual([
      { userId: "professor-1", classId: result.classId, role: "professor" },
    ]);
    expect(store.state().codes).toEqual([
      {
        classId: result.classId,
        code: result.code,
        expiresAt: new Date("2026-12-17T12:00:00Z"),
      },
    ]);
  });

  it("rolls back the class and membership if the code insert fails", async () => {
    const store = fakeDatabase();
    store.failCodeInsert();
    await expect(createClass(store.db, "professor-1", details)).rejects.toThrow(
      "code insert failed",
    );
    expect(store.state()).toEqual({ classes: [], memberships: [], codes: [] });
  });

  it("normalizes codes and makes repeated joins idempotent without changing a professor role", async () => {
    const store = fakeDatabase();
    const { classId, code } = await createClass(
      store.db,
      "professor-1",
      details,
    );
    await expect(
      joinClass(store.db, "student-1", `  ${code.toLowerCase()}  `),
    ).resolves.toEqual({ classId });
    await expect(joinClass(store.db, "student-1", code)).resolves.toEqual({
      classId,
    });
    await joinClass(store.db, "professor-1", code);
    expect(store.state().memberships).toEqual([
      { userId: "professor-1", classId, role: "professor" },
      { userId: "student-1", classId, role: "student" },
    ]);
  });

  it("distinguishes unknown and expired codes without revealing the class", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    const store = fakeDatabase();
    const { code } = await createClass(store.db, "professor-1", details);
    await expect(joinClass(store.db, "student-1", "unknown")).rejects.toThrow(
      InvalidCodeError,
    );
    vi.setSystemTime(new Date("2026-12-17T12:00:00Z"));
    await expect(joinClass(store.db, "student-1", code)).rejects.toThrow(
      ExpiredCodeError,
    );
    await expect(joinClass(store.db, "student-1", code)).rejects.toThrow(
      "Expired join code",
    );
    expect(store.state().memberships).toHaveLength(1);
  });
});
