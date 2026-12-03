import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("server-only", () => ({}));
import { getClassScope } from "./getClassScope";
import { prerequisites } from "./db/schema";

// Embedded PostgreSQL executes the real Drizzle query against stored rows.
// No running Supabase instance or credentials are required.
const client = new PGlite();
const db = drizzle(client);
const algorithms = randomUUID();
const discrete = randomUUID();
const programming = randomUUID();
const unrelated = randomUUID();

beforeAll(async () => {
  await client.exec(`
    CREATE TABLE classes (id uuid PRIMARY KEY);
    CREATE TABLE prerequisites (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      created_at timestamptz NOT NULL DEFAULT now(),
      class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      prerequisite_class_id uuid NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      UNIQUE (class_id, prerequisite_class_id)
    );
  `);
  for (const id of [algorithms, discrete, programming, unrelated]) {
    await client.query("INSERT INTO classes (id) VALUES ($1)", [id]);
  }
});
beforeEach(async () => {
  await db.delete(prerequisites);
});
afterAll(async () => {
  await client.close();
});

describe("getClassScope", () => {
  it("returns only the class when it has no prerequisites", async () => {
    expect(await getClassScope(algorithms, db)).toEqual([algorithms]);
  });
  it("returns one prerequisite after the class", async () => {
    await db
      .insert(prerequisites)
      .values({ classId: algorithms, prerequisiteClassId: discrete });
    expect(await getClassScope(algorithms, db)).toEqual([algorithms, discrete]);
  });
  it("includes several direct prerequisites but excludes other classes and transitive prerequisites", async () => {
    await db.insert(prerequisites).values([
      { classId: algorithms, prerequisiteClassId: discrete },
      { classId: algorithms, prerequisiteClassId: programming },
      { classId: discrete, prerequisiteClassId: unrelated },
      { classId: unrelated, prerequisiteClassId: algorithms },
    ]);
    const result = await getClassScope(algorithms, db);
    expect(result[0]).toBe(algorithms);
    expect(result).toHaveLength(3);
    expect(new Set(result)).toEqual(
      new Set([algorithms, discrete, programming]),
    );
  });
  it("does not repeat the current class even if it is also a prerequisite", async () => {
    await db.insert(prerequisites).values([
      { classId: algorithms, prerequisiteClassId: algorithms },
      { classId: algorithms, prerequisiteClassId: discrete },
    ]);
    expect(await getClassScope(algorithms, db)).toEqual([algorithms, discrete]);
  });
  it("propagates database errors instead of returning an incomplete scope", async () => {
    await client.exec(
      "ALTER TABLE prerequisites RENAME TO unavailable_prerequisites",
    );
    try {
      await expect(getClassScope(algorithms, db)).rejects.toThrow();
    } finally {
      await client.exec(
        "ALTER TABLE unavailable_prerequisites RENAME TO prerequisites",
      );
    }
  });
});
