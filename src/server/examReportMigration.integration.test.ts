import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { expect, it } from "vitest";
import { hasLocalDatabase } from "./db/testDatabase";

it.skipIf(!hasLocalDatabase())(
  "removes older duplicate reports before adding uniqueness and preserves unrelated reports",
  async () => {
    const db = postgres(process.env.DATABASE_URL!, { max: 1 });
    const migration = readFileSync(
      "supabase/migrations/20261211171547_unique_exam_report_per_student.sql",
      "utf8",
    );
    const rollback = new Error("Roll back migration test fixtures");
    try {
      await expect(
        db.begin(async (tx) => {
          // Recreate the pre-migration state on the real migrated table.
          // Transaction rollback restores the constraint and all existing rows.
          await tx`ALTER TABLE public.exam_reports DROP CONSTRAINT exam_reports_class_id_user_id_exam_name_unique`;
          const [student, otherStudent, classId, otherClass] = Array.from(
            { length: 4 },
            () => randomUUID(),
          );
          for (const id of [student, otherStudent]) {
            await tx`INSERT INTO auth.users (id) VALUES (${id})`;
          }
          for (const id of [classId, otherClass]) {
            await tx`INSERT INTO public.classes (id, course, term, section, professor)
              VALUES (${id}, 'Migration test', 'test', '1', 'test')`;
          }
          const tiedIds = [randomUUID(), randomUUID()].sort();
          const rows = [
            {
              id: randomUUID(),
              class_id: classId,
              user_id: student,
              exam_name: "Midterm",
              created_at: "2026-01-01T00:00:00Z",
              topics: ["Old topic"],
            },
            {
              id: tiedIds[0],
              class_id: classId,
              user_id: student,
              exam_name: "Midterm",
              created_at: "2026-01-02T00:00:00Z",
              topics: ["Earlier tie"],
            },
            {
              id: tiedIds[1],
              class_id: classId,
              user_id: student,
              exam_name: "Midterm",
              created_at: "2026-01-02T00:00:00Z",
              topics: ["Newest topic"],
            },
            {
              id: randomUUID(),
              class_id: classId,
              user_id: otherStudent,
              exam_name: "Midterm",
              created_at: "2026-01-01T00:00:00Z",
              topics: ["Other student"],
            },
            {
              id: randomUUID(),
              class_id: otherClass,
              user_id: student,
              exam_name: "Midterm",
              created_at: "2026-01-01T00:00:00Z",
              topics: ["Other class"],
            },
            {
              id: randomUUID(),
              class_id: classId,
              user_id: student,
              exam_name: "Final",
              created_at: "2026-01-01T00:00:00Z",
              topics: ["Other exam"],
            },
          ];
          for (const row of rows) {
            await tx`INSERT INTO public.exam_reports ${tx(row)}`;
          }
          await tx.unsafe(migration);
          const kept = await tx`SELECT id, topics FROM public.exam_reports
            WHERE user_id IN (${student}, ${otherStudent})`;
          expect([...kept]).toEqual(
            expect.arrayContaining(
              rows.slice(2).map(({ id, topics }) => ({ id, topics })),
            ),
          );
          expect(kept).toHaveLength(4);
          await expect(
            tx.savepoint(async (sp) => {
              await sp`INSERT INTO public.exam_reports (class_id, user_id, exam_name, topics)
              VALUES (${classId}, ${student}, 'Midterm', ARRAY['Duplicate'])`;
            }),
          ).rejects.toMatchObject({ code: "23505" });
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      await db.end({ timeout: 5 });
    }
  },
);
