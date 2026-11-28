ALTER TABLE "workspaces" DROP CONSTRAINT IF EXISTS "workspaces_demo_retention_max_7_days";--> statement-breakpoint
ALTER TABLE "workspaces" DROP CONSTRAINT IF EXISTS "workspaces_demo_retention_max_90_days";--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_demo_retention_max_90_days" CHECK (not "workspaces"."is_demo" or ("workspaces"."retention_days" is not null and "workspaces"."retention_days" <= 90));--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_default_demo_retention()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.is_demo AND NEW.retention_days IS NULL THEN
    NEW.retention_days := 90;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION create_guest_workspace()
RETURNS TABLE (user_id uuid, workspace_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  new_user uuid;
  new_org uuid;
  new_workspace uuid;
BEGIN
  INSERT INTO public.users (display_name, kind) VALUES ('Visitor', 'guest') RETURNING id INTO new_user;
  INSERT INTO public.orgs (name, slug)
  VALUES ('Workspace', 'guest-' || replace(gen_random_uuid()::text, '-', ''))
  RETURNING id INTO new_org;
  INSERT INTO public.workspaces (org_id, name, slug, is_demo, retention_days)
  VALUES (new_org, 'Workspace', 'demo', true, 90)
  RETURNING id INTO new_workspace;
  INSERT INTO public.members (workspace_id, user_id, role) VALUES (new_workspace, new_user, 'owner');
  user_id := new_user;
  workspace_id := new_workspace;
  RETURN NEXT;
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
ALTER FUNCTION create_guest_workspace() OWNER TO delegate_definer;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION create_guest_workspace() FROM PUBLIC;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION create_guest_workspace() TO delegate_app;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
ALTER TABLE workspaces NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_projects NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_code_projects NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE model_credentials NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE workspaces SET retention_days = 90 WHERE is_demo AND retention_days = 7;
--> statement-breakpoint
UPDATE workspaces SET name = 'Workspace' WHERE is_demo AND name = 'Demo workspace';
--> statement-breakpoint
UPDATE studio_projects p
SET expires_at = p.created_at + make_interval(days => w.retention_days)
FROM workspaces w
WHERE w.id = p.workspace_id
  AND w.is_demo
  AND p.expires_at IS NOT NULL
  AND p.expires_at > now()
  AND p.expires_at < p.created_at + make_interval(days => w.retention_days);
--> statement-breakpoint
UPDATE studio_code_projects p
SET expires_at = p.created_at + make_interval(days => w.retention_days)
FROM workspaces w
WHERE w.id = p.workspace_id
  AND w.is_demo
  AND p.expires_at IS NOT NULL
  AND p.expires_at > now()
  AND p.expires_at < p.created_at + make_interval(days => w.retention_days);
--> statement-breakpoint
UPDATE model_credentials c
SET expires_at = w.created_at + make_interval(days => w.retention_days)
FROM workspaces w
WHERE w.id = c.workspace_id
  AND w.retention_days IS NOT NULL
  AND c.expires_at IS NOT NULL
  AND c.expires_at > now();
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM workspaces WHERE is_demo AND retention_days = 7) THEN
    RAISE EXCEPTION 'migration 0026 left workspaces on 7-day retention: run it as the owner of the tables';
  END IF;
END
$$;
--> statement-breakpoint
ALTER TABLE workspaces FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_projects FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_code_projects FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE model_credentials FORCE ROW LEVEL SECURITY;
