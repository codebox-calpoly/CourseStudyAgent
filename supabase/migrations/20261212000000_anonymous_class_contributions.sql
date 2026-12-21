-- Base tables expose only the caller's own contributions. Server connections
-- using the service role continue to have access to all rows.
DROP POLICY exam_reports_read_member ON public.exam_reports;
CREATE POLICY signals_read_owner ON public.signals FOR SELECT TO authenticated
  USING (author_id = (SELECT auth.uid()));
CREATE POLICY votes_read_owner ON public.votes FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
CREATE POLICY exam_reports_read_owner ON public.exam_reports FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

CREATE INDEX signals_class_id_idx ON public.signals (class_id);
CREATE INDEX exam_reports_class_id_idx ON public.exam_reports (class_id);

-- These owner-executed views bypass base-table RLS, so each view must enforce
-- membership itself and must never project an author or voter identity.
CREATE VIEW public.class_anonymous_signals WITH (security_barrier = true) AS
SELECT s.id, s.class_id, s.content, s.topic, s.stance,
       s.verified_by_professor, s.created_at,
       count(v.id) FILTER (WHERE v.value = 'confirm') AS confirms,
       count(v.id) FILTER (WHERE v.value = 'dispute') AS disputes
FROM public.signals s
LEFT JOIN public.votes v ON v.signal_id = s.id
WHERE EXISTS (SELECT 1 FROM public.memberships m
              WHERE m.class_id = s.class_id AND m.user_id = (SELECT auth.uid()))
GROUP BY s.id;

CREATE VIEW public.class_anonymous_exam_reports WITH (security_barrier = true) AS
SELECT r.id, r.class_id, r.exam_name, r.topics, r.created_at
FROM public.exam_reports r
WHERE EXISTS (SELECT 1 FROM public.memberships m
              WHERE m.class_id = r.class_id AND m.user_id = (SELECT auth.uid()));

REVOKE ALL ON public.class_anonymous_signals, public.class_anonymous_exam_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.class_anonymous_signals, public.class_anonymous_exam_reports TO authenticated;
