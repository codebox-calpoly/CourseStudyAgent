-- Fixed, fictional fixtures for local development. The auth trigger creates public.users.
insert into auth.users (instance_id, id, email, aud, role, encrypted_password, confirmation_token, recovery_token, email_change_token_new, email_change, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000001', 'professor@calpoly.edu', 'authenticated', 'authenticated', '', '', '', '', '', '{}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000002', 'student1@calpoly.edu', 'authenticated', 'authenticated', '', '', '', '', '', '{}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000003', 'student2@calpoly.edu', 'authenticated', 'authenticated', '', '', '', '', '', '{}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '10000000-0000-4000-8000-000000000004', 'student3@calpoly.edu', 'authenticated', 'authenticated', '', '', '', '', '', '{}', '{}', now(), now());

insert into public.classes (id, course, term, section, professor) values
  ('20000000-0000-4000-8000-000000000001', 'Fictional Studies 201', 'Fall 2026', '01', 'Professor Example'),
  ('20000000-0000-4000-8000-000000000002', 'Fictional Studies 101', 'Spring 2026', '01', 'Professor Example');

insert into public.prerequisites (id, class_id, prerequisite_class_id) values
  ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002');

insert into public.memberships (id, user_id, class_id, role) values
  ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'professor'),
  ('40000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'student'),
  ('40000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', 'student'),
  ('40000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000002', 'student');

-- These paths intentionally have no corresponding storage objects.
insert into public.files (id, class_id, uploaded_by, name, storage_path, kind, status, professor_released) values
  ('50000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Lecture overview.txt', 'seed/lecture.txt', 'lecture_notes', 'ready', false),
  ('50000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'Study notes.txt', 'seed/notes.txt', 'notes', 'ready', false),
  ('50000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Sample rubric.txt', 'seed/rubric.txt', 'rubric', 'ready', false),
  ('50000000-0000-4000-8000-000000000004', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Sample exam.txt', 'seed/exam.txt', 'past_exam', 'ready', true),
  ('50000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'Pending material.txt', 'seed/pending.txt', 'other', 'pending', false),
  ('50000000-0000-4000-8000-000000000006', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'Failed material.txt', 'seed/failed.txt', 'other', 'failed', false);

-- Unit vectors in positions 1 through 4 give deterministic cosine distances.
insert into public.chunks (id, file_id, class_id, content, embedding)
select fixture.id::uuid, fixture.file_id::uuid, '20000000-0000-4000-8000-000000000001'::uuid,
       fixture.content, ('[' || array_to_string(array(select case when n = fixture.position then 1 else 0 end from generate_series(1, 1536) as n), ',') || ']')::vector
from (values
  ('60000000-0000-4000-8000-000000000001', '50000000-0000-4000-8000-000000000001', 'Example lecture: compare fictional systems by their inputs and outputs.', 1),
  ('60000000-0000-4000-8000-000000000002', '50000000-0000-4000-8000-000000000002', 'Example notes: explain each step using a small invented example.', 2),
  ('60000000-0000-4000-8000-000000000003', '50000000-0000-4000-8000-000000000003', 'Example rubric: credit is awarded for a clear explanation.', 3),
  ('60000000-0000-4000-8000-000000000004', '50000000-0000-4000-8000-000000000004', 'Example exam: describe a fictional system and its output.', 4)
) as fixture(id, file_id, content, position);

insert into public.signals (id, class_id, author_id, content, topic, stance) values
  ('70000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Practice explaining the examples.', 'Examples', 'on_exam'),
  ('70000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Review the sample rubric.', 'Rubric', 'info');

insert into public.votes (id, signal_id, user_id, value) values
  ('80000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'confirm'),
  ('80000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'dispute'),
  ('80000000-0000-4000-8000-000000000003', '70000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 'confirm'),
  ('80000000-0000-4000-8000-000000000004', '70000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000003', 'dispute');

insert into public.join_codes (id, class_id, code, expires_at) values
  ('90000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'STUDY2', '2030-12-31 23:59:59+00'),
  ('90000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'OLD234', '2020-01-01 00:00:00+00');
