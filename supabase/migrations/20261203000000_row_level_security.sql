-- Client access is read-only; trusted server operations use the service role.
-- A professor is identified by a professor membership, not classes.professor text.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.join_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.prerequisites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_citations ENABLE ROW LEVEL SECURITY;

CREATE POLICY users_read_self ON public.users FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()));
CREATE POLICY memberships_read_self ON public.memberships FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY classes_read_member ON public.classes FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.memberships m WHERE m.class_id = classes.id AND m.user_id = (SELECT auth.uid())));
CREATE POLICY files_read_owner_or_professor ON public.files FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.memberships m WHERE m.class_id = files.class_id
    AND m.user_id = (SELECT auth.uid()) AND (files.uploaded_by = m.user_id OR m.role = 'professor')));
CREATE POLICY signals_read_member ON public.signals FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.memberships m WHERE m.class_id = signals.class_id AND m.user_id = (SELECT auth.uid())));
CREATE POLICY votes_read_member ON public.votes FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.signals s WHERE s.id = votes.signal_id));
CREATE POLICY exam_reports_read_member ON public.exam_reports FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.memberships m WHERE m.class_id = exam_reports.class_id AND m.user_id = (SELECT auth.uid())));
CREATE POLICY prerequisites_read_members ON public.prerequisites FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.memberships m WHERE m.class_id = prerequisites.class_id AND m.user_id = (SELECT auth.uid()))
    AND EXISTS (SELECT 1 FROM public.memberships m WHERE m.class_id = prerequisites.prerequisite_class_id AND m.user_id = (SELECT auth.uid())));
CREATE POLICY conversations_read_owner ON public.conversations FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND EXISTS (SELECT 1 FROM public.memberships m
    WHERE m.class_id = conversations.class_id AND m.user_id = (SELECT auth.uid())));
CREATE POLICY messages_read_owner ON public.messages FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = messages.conversation_id));
CREATE POLICY citations_read_owner ON public.message_citations FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.messages m WHERE m.id = message_citations.message_id));
-- join_codes and chunks deliberately have no client policies.

-- The bucket must stay private: public URLs bypass storage.objects policies.
-- A path must identify one file, or an unrelated file row could grant access
-- to another student's object through the policy below.
CREATE UNIQUE INDEX files_storage_path_unique ON public.files (storage_path);
INSERT INTO storage.buckets (id, name, public) VALUES ('course-files', 'course-files', false)
  ON CONFLICT (id) DO UPDATE SET public = false;
CREATE POLICY course_files_read_authorized ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'course-files' AND EXISTS (
    SELECT 1 FROM public.files f WHERE f.storage_path = objects.name
  ));
