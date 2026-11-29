GRANT UPDATE (head_version_id) ON TABLE studio_projects TO delegate_app;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_head_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.head_version_id IS NOT DISTINCT FROM OLD.head_version_id THEN
    RETURN NEW;
  END IF;
  IF NEW.head_version_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.studio_versions v
    WHERE v.id = NEW.head_version_id AND v.project_id = NEW.id AND v.workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'the head of a studio project must be one of its own versions'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_projects_head_guard
BEFORE UPDATE OF head_version_id ON studio_projects
FOR EACH ROW EXECUTE FUNCTION studio_head_guard();
