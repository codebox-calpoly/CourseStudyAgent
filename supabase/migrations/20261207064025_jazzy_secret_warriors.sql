ALTER TABLE "message_citations" DROP CONSTRAINT "message_citations_chunk_id_class_id_chunks_id_class_id_fk";
--> statement-breakpoint
ALTER TABLE "message_citations" ADD CONSTRAINT "message_citations_chunk_id_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "public"."chunks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- Validate only new or reassigned citations. Removing a prerequisite does not
-- invalidate historical citations or prevent unrelated edits to them.
CREATE FUNCTION public.validate_citation_scope() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE chunk_class uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.chunk_id IS NOT DISTINCT FROM OLD.chunk_id
    AND NEW.class_id IS NOT DISTINCT FROM OLD.class_id
    AND NEW.message_id IS NOT DISTINCT FROM OLD.message_id THEN
    RETURN NEW;
  END IF;
  SELECT class_id INTO chunk_class FROM public.chunks WHERE id = NEW.chunk_id FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'citation chunk does not exist' USING ERRCODE = '23503';
  END IF;
  IF chunk_class <> NEW.class_id AND NOT EXISTS (
    SELECT 1 FROM public.prerequisites
    WHERE class_id = NEW.class_id AND prerequisite_class_id = chunk_class
  ) THEN
    RAISE EXCEPTION 'citation chunk is outside the message class and its direct prerequisites' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER validate_citation_scope BEFORE INSERT OR UPDATE OF chunk_id, class_id, message_id
ON public.message_citations FOR EACH ROW EXECUTE FUNCTION public.validate_citation_scope();
--> statement-breakpoint
-- A cited chunk cannot be moved after validation, including after a prerequisite is removed.
CREATE FUNCTION public.prevent_cited_chunk_class_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.class_id IS DISTINCT FROM OLD.class_id AND EXISTS (
    SELECT 1 FROM public.message_citations WHERE chunk_id = OLD.id
  ) THEN
    RAISE EXCEPTION 'cannot change the class of a cited chunk' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER prevent_cited_chunk_class_change BEFORE UPDATE OF class_id ON public.chunks
FOR EACH ROW EXECUTE FUNCTION public.prevent_cited_chunk_class_change();
