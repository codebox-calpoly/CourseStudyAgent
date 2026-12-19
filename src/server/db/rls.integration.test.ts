import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { expect, it } from "vitest";

async function checkIsolation(scenario: string) {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required for RLS isolation tests");
  const parsed = new URL(url);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)) {
    throw new Error("RLS isolation tests require a local database");
  }
  const db = postgres(url, { max: 1 });
  const rollback = new Error("rollback RLS fixtures");
  const [
    a,
    b,
    professor,
    outsider,
    classA,
    classB,
    fileA,
    fileB,
    fileOther,
    chunk,
    conversationA,
    conversationB,
    conversationOther,
    messageA,
    messageB,
    messageOther,
    citationA,
    citationB,
    signalA,
    signalB,
    voteA,
    voteB,
    reportA,
    reportB,
    joinA,
    joinB,
    prerequisite,
  ] = Array.from({ length: 27 }, () => randomUUID());
  const pathA = `rls/${fileA}`;
  const pathB = `rls/${fileB}`;
  const pathOther = `rls/${fileOther}`;
  try {
    try {
      await db.begin(async (tx) => {
        for (const id of [a, b, professor, outsider]) {
          await tx`insert into auth.users (id) values (${id})`;
          await tx`insert into public.users (id) values (${id}) on conflict (id) do nothing`;
        }
        for (const id of [classA, classB]) {
          await tx`insert into public.classes (id, course, term, section, professor) values (${id}, 'RLS test', 'test', '1', 'test')`;
        }
        await tx`insert into public.memberships (user_id, class_id, role) values
        (${a}, ${classA}, 'student'), (${b}, ${classA}, 'student'),
        (${professor}, ${classA}, 'professor'), (${outsider}, ${classB}, 'student')`;
        await tx`insert into public.files (id, class_id, uploaded_by, name, storage_path) values
        (${fileA}, ${classA}, ${a}, 'a', ${pathA}), (${fileB}, ${classA}, ${b}, 'b', ${pathB}),
        (${fileOther}, ${classB}, ${outsider}, 'other', ${pathOther})`;
        await expect(
          tx.savepoint(
            (sp) =>
              sp`insert into public.files (class_id, uploaded_by, name, storage_path) values (${classB}, ${outsider}, 'duplicate', ${pathA})`,
          ),
        ).rejects.toMatchObject({ code: "23505" });
        const [bucket] =
          await tx`select public from storage.buckets where id = 'course-files'`;
        expect(bucket?.public).toBe(false);
        await tx`insert into storage.objects (bucket_id, name) values ('course-files', ${pathA}), ('course-files', ${pathB}), ('course-files', ${pathOther})`;
        await tx`insert into public.chunks (id, file_id, class_id, content, embedding) values
        (${chunk}, ${fileA}, ${classA}, 'private', ${`[${Array(1536).fill(0).join(",")}]`}::vector)`;
        await tx`insert into public.conversations (id, class_id, user_id) values
        (${conversationA}, ${classA}, ${a}), (${conversationB}, ${classA}, ${b}),
        (${conversationOther}, ${classB}, ${outsider})`;
        await tx`insert into public.messages (id, conversation_id, class_id, role, content) values
        (${messageA}, ${conversationA}, ${classA}, 'user', 'a'), (${messageB}, ${conversationB}, ${classA}, 'user', 'b'),
        (${messageOther}, ${conversationOther}, ${classB}, 'user', 'other')`;
        await tx`insert into public.message_citations (id, message_id, chunk_id, class_id, citation_number) values
        (${citationA}, ${messageA}, ${chunk}, ${classA}, 1), (${citationB}, ${messageB}, ${chunk}, ${classA}, 1)`;
        await tx`insert into public.signals (id, class_id, author_id, content) values
        (${signalA}, ${classA}, ${a}, 'a'), (${signalB}, ${classB}, ${outsider}, 'b')`;
        await tx`insert into public.votes (id, signal_id, user_id, value) values
        (${voteA}, ${signalA}, ${a}, 'confirm'), (${voteB}, ${signalB}, ${outsider}, 'confirm')`;
        await tx`insert into public.exam_reports (id, class_id, user_id, exam_name, topics) values
        (${reportA}, ${classA}, ${a}, 'a', array['a']), (${reportB}, ${classB}, ${outsider}, 'b', array['b'])`;
        await tx`insert into public.join_codes (id, class_id, code, expires_at) values
        (${joinA}, ${classA}, ${joinA}, now()), (${joinB}, ${classB}, ${joinB}, now())`;
        await tx`insert into public.prerequisites (id, class_id, prerequisite_class_id) values (${prerequisite}, ${classA}, ${classB})`;

        await tx`set local role authenticated`;
        await tx`select set_config('request.jwt.claim.sub', ${a}, true)`;
        const ids = (rows: { id: string }[]) => rows.map((row) => row.id);
        if (scenario === "student identity and classes") {
          expect(
            ids(
              await tx`select id from public.users where id = any(${[a, b, professor, outsider]}::uuid[])`,
            ),
          ).toEqual([a]);
          expect(
            ids(
              await tx`select id from public.classes where id = any(${[classA, classB]}::uuid[])`,
            ),
          ).toEqual([classA]);
          expect(
            ids(
              await tx`select id from public.memberships where user_id = any(${[a, b, professor, outsider]}::uuid[])`,
            ),
          ).toHaveLength(1);
        }
        if (scenario === "student files and storage") {
          expect(
            ids(
              await tx`select id from public.files where id = any(${[fileA, fileB, fileOther]}::uuid[])`,
            ),
          ).toEqual([fileA]);
          expect(
            (
              await tx`select name from storage.objects where bucket_id = 'course-files' and name = any(${[pathA, pathB, pathOther]}::text[])`
            ).map((row) => row.name),
          ).toEqual([pathA]);
          expect(
            await tx`select id from public.chunks where id = any(${[chunk]}::uuid[])`,
          ).toEqual([]);
        }
        if (scenario === "student conversations and messages") {
          expect(
            ids(
              await tx`select id from public.conversations where id = any(${[conversationA, conversationB, conversationOther]}::uuid[])`,
            ),
          ).toEqual([conversationA]);
          expect(
            ids(
              await tx`select id from public.messages where id = any(${[messageA, messageB, messageOther]}::uuid[])`,
            ),
          ).toEqual([messageA]);
          expect(
            ids(
              await tx`select id from public.message_citations where id = any(${[citationA, citationB]}::uuid[])`,
            ),
          ).toEqual([citationA]);
        }
        if (scenario === "student reports and membership writes") {
          expect(
            ids(
              await tx`select id from public.exam_reports where id = any(${[reportA, reportB]}::uuid[])`,
            ),
          ).toEqual([reportA]);
          expect(
            await tx`select id from public.join_codes where id = any(${[joinA, joinB]}::uuid[])`,
          ).toEqual([]);
          expect(
            await tx`select id from public.prerequisites where id = any(${[prerequisite]}::uuid[])`,
          ).toEqual([]);
          await expect(
            tx.savepoint(
              (sp) =>
                sp`insert into public.memberships (user_id, class_id, role) values (${a}, ${classB}, 'professor')`,
            ),
          ).rejects.toThrow();
          await expect(
            tx.savepoint(
              (sp) =>
                sp`update public.memberships set role = 'professor' where user_id = ${a}`,
            ),
          ).resolves.toHaveLength(0);
        }
        if (scenario === "private signals and votes") {
          expect(
            await tx`select author_id from public.signals where id = ${signalA}`,
          ).toEqual([{ author_id: a }]);
          expect(
            await tx`select user_id from public.votes where id = ${voteA}`,
          ).toEqual([{ user_id: a }]);
        }

        if (scenario === "professor access") {
          await tx`select set_config('request.jwt.claim.sub', ${professor}, true)`;
          expect(
            ids(
              await tx`select id from public.files where id = any(${[fileA, fileB, fileOther]}::uuid[]) order by id`,
            ),
          ).toEqual([fileA, fileB].sort());
          expect(
            (
              await tx`select name from storage.objects where bucket_id = 'course-files' and name = any(${[pathA, pathB, pathOther]}::text[]) order by name`
            ).map((row) => row.name),
          ).toEqual([pathA, pathB].sort());
          expect(
            await tx`select id from public.messages where id = any(${[messageA, messageB, messageOther]}::uuid[])`,
          ).toEqual([]);
        }
        if (scenario === "anonymous and service roles") {
          await tx`set local role anon`;
          expect(
            await tx`select id from public.files where id = any(${[fileA, fileB, fileOther]}::uuid[])`,
          ).toEqual([]);
          expect(
            await tx`select name from storage.objects where bucket_id = 'course-files' and name = any(${[pathA, pathB, pathOther]}::text[])`,
          ).toEqual([]);
          await tx`set local role service_role`;
          expect(
            ids(
              await tx`select id from public.chunks where id = any(${[chunk]}::uuid[])`,
            ),
          ).toEqual([chunk]);
          expect(
            ids(
              await tx`select id from public.files where id = any(${[fileA, fileB, fileOther]}::uuid[]) order by id`,
            ),
          ).toEqual([fileA, fileB, fileOther].sort());
          expect(
            await tx`select id from public.signals where id = ${signalA}`,
          ).toHaveLength(1);
          expect(
            await tx`select id from public.votes where id = ${voteA}`,
          ).toHaveLength(1);
        }
        throw rollback;
      });
      throw new Error("Expected the fixture transaction to roll back");
    } catch (error) {
      if (error !== rollback) throw error;
    }
  } finally {
    await db.end({ timeout: 5 });
  }
}

for (const scenario of [
  "student identity and classes",
  "student files and storage",
  "student conversations and messages",
  "student reports and membership writes",
  "private signals and votes",
  "professor access",
  "anonymous and service roles",
]) {
  it(`enforces ${scenario}`, () => checkIsolation(scenario), 30000);
}
