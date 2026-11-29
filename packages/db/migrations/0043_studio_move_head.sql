CREATE OR REPLACE FUNCTION studio_move_head(p_project_id uuid, p_version_id uuid, p_expected_head uuid)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  caller uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  project public.studio_projects%ROWTYPE;
  target public.studio_versions%ROWTYPE;
  caller_role text;
BEGIN
  IF caller IS NULL OR p_project_id IS NULL OR p_version_id IS NULL OR p_expected_head IS NULL THEN
    RETURN 'not_found';
  END IF;
  SELECT * INTO project FROM public.studio_projects p WHERE p.id = p_project_id FOR UPDATE;
  IF NOT FOUND OR project.status <> 'active'
     OR (project.expires_at IS NOT NULL AND project.expires_at <= now()) THEN
    RETURN 'not_found';
  END IF;
  caller_role := public.app_workspace_role(project.workspace_id);
  IF caller_role IS NULL THEN
    RETURN 'not_found';
  END IF;
  IF caller_role NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'studio_move_head: requires an operator of the workspace' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF project.head_version_id IS DISTINCT FROM p_expected_head THEN
    RETURN 'stale';
  END IF;
  IF project.active_run_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.runs r
    WHERE r.id = project.active_run_id AND r.status NOT IN ('completed', 'failed')
  ) THEN
    RETURN 'run_active';
  END IF;
  SELECT * INTO target FROM public.studio_versions v
  WHERE v.id = p_version_id AND v.project_id = project.id AND v.workspace_id = project.workspace_id;
  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;
  UPDATE public.studio_projects p
  SET head_version_id = target.id,
      updated_at = now(),
      name = left(coalesce(nullif(btrim(target.spec->>'name'), ''), p.name), 80),
      archetype = CASE
        WHEN target.spec->>'archetype' IN ('landing', 'business', 'portfolio', 'docs', 'dashboard', 'tracker', 'directory', 'intake')
          THEN target.spec->>'archetype'
        ELSE p.archetype
      END
  WHERE p.id = project.id;
  INSERT INTO public.audit_log (workspace_id, actor_type, actor_id, action, target, decision, details)
  VALUES (
    project.workspace_id, 'user', caller, 'studio.head_moved', 'studio-project:' || project.id::text,
    'n/a', jsonb_build_object('from', p_expected_head, 'to', target.id, 'number', target.number)
  );
  RETURN 'moved';
END
$$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_move_head(uuid, uuid, uuid) OWNER TO delegate_definer;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION studio_move_head(uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION studio_move_head(uuid, uuid, uuid) TO delegate_app;
--> statement-breakpoint
RESET ROLE;
