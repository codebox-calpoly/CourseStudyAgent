import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { expect, it } from "vitest";

it("shares class contributions without exposing other students' identities", async () => {
  const url = process.env.DATABASE_URL;
  if (
    !url ||
    !["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)
  ) {
    throw new Error("A local DATABASE_URL is required for privacy tests");
  }
  const db = postgres(url, { max: 1 });
  const [
    a,
    b,
    outsider,
    classA,
    classB,
    tipA,
    tipB,
    otherTip,
    voteA,
    voteB,
    reportA,
    reportB,
    otherReport,
  ] = Array.from({ length: 13 }, () => randomUUID());
  const rollback = new Error("rollback fixtures");
  try {
    await expect(
      db.begin(async (tx) => {
        for (const id of [a, b, outsider]) {
          await tx`insert into auth.users (id) values (${id})`;
          await tx`insert into public.users (id) values (${id}) on conflict (id) do nothing`;
        }
        for (const id of [classA, classB]) {
          await tx`insert into public.classes (id, course, term, section, professor) values (${id}, 'privacy', 'test', '1', 'test')`;
        }
        await tx`insert into public.memberships (user_id, class_id, role) values (${a}, ${classA}, 'student'), (${b}, ${classA}, 'student'), (${outsider}, ${classB}, 'student')`;
        await tx`insert into public.signals (id, class_id, author_id, content) values (${tipA}, ${classA}, ${a}, 'own'), (${tipB}, ${classA}, ${b}, 'classmate'), (${otherTip}, ${classB}, ${outsider}, 'other')`;
        await tx`insert into public.votes (id, signal_id, user_id, value) values (${voteA}, ${tipB}, ${a}, 'confirm'), (${voteB}, ${tipB}, ${b}, 'dispute')`;
        await tx`insert into public.exam_reports (id, class_id, user_id, exam_name, topics) values (${reportA}, ${classA}, ${a}, 'exam', array['own']), (${reportB}, ${classA}, ${b}, 'exam', array['classmate']), (${otherReport}, ${classB}, ${outsider}, 'exam', array['other'])`;
        await tx`set local role authenticated`;
        await tx`select set_config('request.jwt.claim.sub', ${a}, true)`;
        expect(
          await tx`select author_id from public.signals where id = ${tipB}`,
        ).toEqual([]);
        expect(
          await tx`select user_id from public.votes where id = ${voteB}`,
        ).toEqual([]);
        expect(
          await tx`select user_id from public.exam_reports where id = ${reportB}`,
        ).toEqual([]);
        expect(
          await tx`select author_id from public.signals where id = ${tipA}`,
        ).toEqual([{ author_id: a }]);
        expect(
          await tx`select user_id from public.votes where id = ${voteA}`,
        ).toEqual([{ user_id: a }]);
        expect(
          await tx`select user_id from public.exam_reports where id = ${reportA}`,
        ).toEqual([{ user_id: a }]);
        const tips =
          await tx`select * from public.class_anonymous_signals where id = any(${[tipA, tipB, otherTip]}::uuid[])`;
        expect(tips).toHaveLength(2);
        expect(tips.find((row) => row.id === tipA)).toMatchObject({
          confirms: "0",
          disputes: "0",
        });
        expect(tips.find((row) => row.id === tipB)).toMatchObject({
          content: "classmate",
          confirms: "1",
          disputes: "1",
        });
        expect(
          tips.every((row) => !("author_id" in row) && !("user_id" in row)),
        ).toBe(true);
        const reports =
          await tx`select * from public.class_anonymous_exam_reports where id = any(${[reportA, reportB, otherReport]}::uuid[])`;
        expect(reports).toHaveLength(2);
        expect(reports.find((row) => row.id === reportB)?.topics).toEqual([
          "classmate",
        ]);
        expect(reports.every((row) => !("user_id" in row))).toBe(true);
        await expect(
          tx.savepoint(
            (sp) =>
              sp`update public.class_anonymous_exam_reports set topics = array['tampered'] where id = ${reportB}`,
          ),
        ).rejects.toMatchObject({ code: "42501" });
        await expect(
          tx.savepoint(
            (sp) =>
              sp`delete from public.class_anonymous_exam_reports where id = ${reportB}`,
          ),
        ).rejects.toMatchObject({ code: "42501" });
        expect(
          await tx`select topics from public.class_anonymous_exam_reports where id = ${reportB}`,
        ).toEqual([{ topics: ["classmate"] }]);
        await tx`select set_config('request.jwt.claim.sub', ${outsider}, true)`;
        expect(
          await tx`select id from public.class_anonymous_signals where id = ${tipB}`,
        ).toEqual([]);
        expect(
          await tx`select id from public.class_anonymous_exam_reports where id = ${reportB}`,
        ).toEqual([]);
        await tx`set local role anon`;
        await expect(
          tx.savepoint(
            (sp) => sp`select * from public.class_anonymous_signals`,
          ),
        ).rejects.toMatchObject({ code: "42501" });
        throw rollback;
      }),
    ).rejects.toBe(rollback);
  } finally {
    await db.end({ timeout: 5 });
  }
}, 30000);
