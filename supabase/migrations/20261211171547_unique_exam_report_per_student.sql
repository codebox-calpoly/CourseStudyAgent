-- Keep the newest report per student and exam; break timestamp ties by ID.
DELETE FROM "exam_reports" AS older
USING "exam_reports" AS newer
WHERE older."class_id" = newer."class_id"
  AND older."user_id" = newer."user_id"
  AND older."exam_name" = newer."exam_name"
  AND (older."created_at", older."id") < (newer."created_at", newer."id");
--> statement-breakpoint
ALTER TABLE "exam_reports" ADD CONSTRAINT "exam_reports_class_id_user_id_exam_name_unique" UNIQUE("class_id","user_id","exam_name");
