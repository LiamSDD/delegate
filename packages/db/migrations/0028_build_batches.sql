CREATE TABLE "build_batch_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"batch_run_id" uuid NOT NULL,
	"item_key" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"position" integer NOT NULL,
	"child_run_id" uuid,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "build_batch_items_batch_key_unique" UNIQUE("batch_run_id","item_key"),
	CONSTRAINT "build_batch_items_batch_position_unique" UNIQUE("batch_run_id","position"),
	CONSTRAINT "build_batch_items_key_format" CHECK ("build_batch_items"."item_key" ~ '^[a-z0-9-]{1,64}$'),
	CONSTRAINT "build_batch_items_status_known" CHECK ("build_batch_items"."status" in ('queued', 'claimed', 'started', 'verified', 'partial', 'failed', 'expired')),
	CONSTRAINT "build_batch_items_position_range" CHECK ("build_batch_items"."position" between 1 and 8),
	CONSTRAINT "build_batch_items_attempts_nonnegative" CHECK ("build_batch_items"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "build_sources" (
	"workspace_id" uuid NOT NULL,
	"source_run_id" uuid NOT NULL,
	"source_key" text NOT NULL,
	"run_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"template_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "build_sources_pk" PRIMARY KEY("workspace_id","source_run_id","source_key"),
	CONSTRAINT "build_sources_run_unique" UNIQUE("run_id"),
	CONSTRAINT "build_sources_key_format" CHECK ("build_sources"."source_key" ~ '^[a-z0-9-]{1,64}$')
);
--> statement-breakpoint
ALTER TABLE "build_batch_items" ADD CONSTRAINT "build_batch_items_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "build_batch_items" ADD CONSTRAINT "build_batch_items_run_fk" FOREIGN KEY ("batch_run_id","workspace_id") REFERENCES "public"."runs"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "build_sources" ADD CONSTRAINT "build_sources_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "build_sources" ADD CONSTRAINT "build_sources_source_run_fk" FOREIGN KEY ("source_run_id","workspace_id") REFERENCES "public"."runs"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "build_batch_items_workspace_idx" ON "build_batch_items" USING btree ("workspace_id");--> statement-breakpoint
ALTER TABLE "build_batch_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "build_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE build_batch_items FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE build_sources FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "build_batch_items_select" ON "build_batch_items" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("build_batch_items"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "build_batch_items_update" ON "build_batch_items" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("build_batch_items"."workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("build_batch_items"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "build_batch_items_definer_select" ON "build_batch_items" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "build_batch_items_definer_insert" ON "build_batch_items" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "build_batch_items_definer_update" ON "build_batch_items" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "build_batch_items_definer_delete" ON "build_batch_items" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "build_sources_select" ON "build_sources" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("build_sources"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "build_sources_insert" ON "build_sources" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("build_sources"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "build_sources_delete" ON "build_sources" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("build_sources"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "build_sources_definer_select" ON "build_sources" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "build_sources_definer_delete" ON "build_sources" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);--> statement-breakpoint
GRANT SELECT ON TABLE build_batch_items TO delegate_app;--> statement-breakpoint
GRANT UPDATE (status, child_run_id, next_attempt_at) ON TABLE build_batch_items TO delegate_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON TABLE build_sources TO delegate_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE build_batch_items TO delegate_definer;--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE build_sources TO delegate_definer;--> statement-breakpoint
ALTER TABLE "studio_code_projects" DROP CONSTRAINT "studio_code_projects_template_known";--> statement-breakpoint
ALTER TABLE "studio_code_projects" ADD CONSTRAINT "studio_code_projects_template_known" CHECK ("template_id" in ('vite-react', 'next-app', 'next-fullstack', 'node-api', 'node-cli', 'browser-extension'));--> statement-breakpoint
ALTER TABLE "studio_code_versions" DROP CONSTRAINT "studio_code_versions_template_known";--> statement-breakpoint
ALTER TABLE "studio_code_versions" ADD CONSTRAINT "studio_code_versions_template_known" CHECK ("template_id" in ('vite-react', 'next-app', 'next-fullstack', 'node-api', 'node-cli', 'browser-extension'));--> statement-breakpoint
CREATE OR REPLACE FUNCTION enqueue_build_items(p_batch_run_id uuid, p_keys text[])
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  ws uuid;
  added integer;
BEGIN
  SELECT r.workspace_id INTO ws FROM public.runs r WHERE r.id = p_batch_run_id AND r.mission = 'build-batch';
  IF ws IS NULL OR coalesce(public.app_workspace_role(ws), '') NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'enqueue_build_items: batch run not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF p_keys IS NULL OR cardinality(p_keys) < 1 OR cardinality(p_keys) > 8 THEN
    RAISE EXCEPTION 'enqueue_build_items: a batch has 1 to 8 items' USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT count(DISTINCT k) FROM unnest(p_keys) AS k) <> cardinality(p_keys) THEN
    RAISE EXCEPTION 'enqueue_build_items: an item key repeats' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.build_batch_items (workspace_id, batch_run_id, item_key, position)
  SELECT ws, p_batch_run_id, k.item_key, k.ord::integer
  FROM unnest(p_keys) WITH ORDINALITY AS k(item_key, ord)
  ON CONFLICT (batch_run_id, item_key) DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;
  RETURN added;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION claim_next_build_item(p_batch_run_id uuid)
RETURNS SETOF public.build_batch_items
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  ws uuid;
  picked uuid;
BEGIN
  SELECT r.workspace_id INTO ws FROM public.runs r WHERE r.id = p_batch_run_id AND r.mission = 'build-batch';
  IF ws IS NULL OR coalesce(public.app_workspace_role(ws), '') NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'claim_next_build_item: batch run not found' USING ERRCODE = 'no_data_found';
  END IF;
  SELECT i.id INTO picked FROM public.build_batch_items i
  WHERE i.batch_run_id = p_batch_run_id
    AND i.status IN ('queued', 'claimed')
    AND i.next_attempt_at <= now()
  ORDER BY i.position
  LIMIT 1
  FOR UPDATE SKIP LOCKED;
  IF picked IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  UPDATE public.build_batch_items i
  SET status = 'claimed', attempts = i.attempts + 1, next_attempt_at = now() + interval '10 minutes'
  WHERE i.id = picked
  RETURNING i.*;
END
$$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION delete_workspace_data(p_workspace_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  caller uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  caller_role text;
  caller_kind public.user_kind;
  counts jsonb;
  receipt bigint;
BEGIN
  caller_role := CASE WHEN p_workspace_id IS NULL THEN NULL ELSE public.app_workspace_role(p_workspace_id) END;
  IF caller IS NULL OR caller_role IS NULL THEN
    RAISE EXCEPTION 'delete_workspace_data: workspace not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF caller_role <> 'owner' THEN
    RAISE EXCEPTION 'delete_workspace_data: requires the workspace owner' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT u.kind INTO caller_kind FROM public.users u WHERE u.id = caller;
  IF caller_kind IS DISTINCT FROM 'member' AND caller_kind IS DISTINCT FROM 'guest' THEN
    RAISE EXCEPTION 'delete_workspace_data: agents cannot delete workspace data' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('delegate.workspace_erasure:' || p_workspace_id::text, 0));
  counts := jsonb_build_object(
    'runs', (SELECT count(*) FROM public.runs r WHERE r.workspace_id = p_workspace_id),
    'events', (SELECT count(*) FROM public.run_events e WHERE e.workspace_id = p_workspace_id),
    'artifacts', (SELECT count(*) FROM public.artifacts a WHERE a.workspace_id = p_workspace_id),
    'approvals', (SELECT count(*) FROM public.approvals a WHERE a.workspace_id = p_workspace_id),
    'assistants', (SELECT count(*) FROM public.assistants a WHERE a.workspace_id = p_workspace_id),
    'documents', (SELECT count(*) FROM public.documents d WHERE d.workspace_id = p_workspace_id),
    'memories', (SELECT count(*) FROM public.memories m WHERE m.workspace_id = p_workspace_id),
    'playbooks', (SELECT count(*) FROM public.playbooks p WHERE p.workspace_id = p_workspace_id),
    'policies', (SELECT count(*) FROM public.policies p WHERE p.workspace_id = p_workspace_id),
    'connectors', (SELECT count(*) FROM public.mcp_connectors c WHERE c.workspace_id = p_workspace_id),
    'githubInstallations', (SELECT count(*) FROM public.github_installations g WHERE g.workspace_id = p_workspace_id),
    'apiTokens', (SELECT count(*) FROM public.api_tokens t WHERE t.workspace_id = p_workspace_id),
    'webhookEndpoints', (SELECT count(*) FROM public.webhook_endpoints w WHERE w.workspace_id = p_workspace_id),
    'webhookDeliveries', (SELECT count(*) FROM public.webhook_deliveries w WHERE w.workspace_id = p_workspace_id),
    'idempotencyKeys', (SELECT count(*) FROM public.idempotency_keys k WHERE k.workspace_id = p_workspace_id),
    'settings', (SELECT count(*) FROM public.workspace_settings s WHERE s.workspace_id = p_workspace_id),
    'studioProjects', (SELECT count(*) FROM public.studio_projects p WHERE p.workspace_id = p_workspace_id),
    'studioVersions', (SELECT count(*) FROM public.studio_versions v WHERE v.workspace_id = p_workspace_id),
    'studioBlobs', (SELECT count(*) FROM public.studio_blobs b WHERE b.workspace_id = p_workspace_id),
    'studioPublications', (SELECT count(*) FROM public.studio_publications p WHERE p.workspace_id = p_workspace_id),
    'studioReports', (SELECT count(*) FROM public.studio_reports r WHERE r.workspace_id = p_workspace_id),
    'studioAiKeys', (SELECT count(*) FROM public.studio_ai_keys k WHERE k.workspace_id = p_workspace_id),
    'studioCodeProjects', (SELECT count(*) FROM public.studio_code_projects p WHERE p.workspace_id = p_workspace_id),
    'studioCodeVersions', (SELECT count(*) FROM public.studio_code_versions v WHERE v.workspace_id = p_workspace_id),
    'studioCodeBuilds', (SELECT count(*) FROM public.studio_code_builds b WHERE b.workspace_id = p_workspace_id),
    'modelCredentials', (SELECT count(*) FROM public.model_credentials c WHERE c.workspace_id = p_workspace_id),
    'modelRoleAssignments', (SELECT count(*) FROM public.model_role_assignments a WHERE a.workspace_id = p_workspace_id),
    'modelSettings', (SELECT count(*) FROM public.model_settings s WHERE s.workspace_id = p_workspace_id),
    'modelSpend', (SELECT count(*) FROM public.model_spend s WHERE s.workspace_id = p_workspace_id),
    'modelSpendRuns', (SELECT count(*) FROM public.model_spend_runs s WHERE s.workspace_id = p_workspace_id),
    'buildBatchItems', (SELECT count(*) FROM public.build_batch_items b WHERE b.workspace_id = p_workspace_id),
    'buildSources', (SELECT count(*) FROM public.build_sources s WHERE s.workspace_id = p_workspace_id),
    'auditEntries', (
      SELECT count(*) FROM public.audit_log l
      WHERE l.workspace_id = p_workspace_id AND l.action <> 'workspace.data_deleted'
    )
  );
  INSERT INTO public.audit_log AS l (workspace_id, actor_type, actor_id, action, target, decision, details)
  VALUES (
    p_workspace_id, 'user', caller, 'workspace.data_deleted', 'workspace:' || p_workspace_id::text,
    'n/a', jsonb_build_object('counts', counts)
  )
  RETURNING l.id INTO receipt;
  PERFORM set_config('delegate.workspace_erasure', 'on', true);
  DELETE FROM public.audit_log l
  WHERE l.workspace_id = p_workspace_id AND l.action <> 'workspace.data_deleted';
  DELETE FROM public.build_batch_items b WHERE b.workspace_id = p_workspace_id;
  DELETE FROM public.build_sources s WHERE s.workspace_id = p_workspace_id;
  DELETE FROM public.runs r WHERE r.workspace_id = p_workspace_id;
  DELETE FROM public.studio_projects p WHERE p.workspace_id = p_workspace_id;
  DELETE FROM public.studio_code_projects p WHERE p.workspace_id = p_workspace_id;
  DELETE FROM public.assistants a WHERE a.workspace_id = p_workspace_id;
  DELETE FROM public.documents d WHERE d.workspace_id = p_workspace_id;
  DELETE FROM public.memories m WHERE m.workspace_id = p_workspace_id;
  DELETE FROM public.playbooks p WHERE p.workspace_id = p_workspace_id;
  DELETE FROM public.policies p WHERE p.workspace_id = p_workspace_id;
  DELETE FROM public.mcp_connectors c WHERE c.workspace_id = p_workspace_id;
  DELETE FROM public.github_installations g WHERE g.workspace_id = p_workspace_id;
  DELETE FROM public.webhook_deliveries w WHERE w.workspace_id = p_workspace_id;
  DELETE FROM public.webhook_endpoints w WHERE w.workspace_id = p_workspace_id;
  DELETE FROM public.idempotency_keys k WHERE k.workspace_id = p_workspace_id;
  DELETE FROM public.api_tokens t WHERE t.workspace_id = p_workspace_id;
  DELETE FROM public.workspace_settings s WHERE s.workspace_id = p_workspace_id;
  DELETE FROM public.model_credentials c WHERE c.workspace_id = p_workspace_id;
  DELETE FROM public.model_settings s WHERE s.workspace_id = p_workspace_id;
  DELETE FROM public.model_spend s WHERE s.workspace_id = p_workspace_id;
  DELETE FROM public.model_spend_runs s WHERE s.workspace_id = p_workspace_id;
  PERFORM set_config('delegate.workspace_erasure', '', true);
  RETURN jsonb_build_object('receipt', receipt, 'counts', counts);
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
CREATE OR REPLACE FUNCTION studio_code_version_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  project public.studio_code_projects%ROWTYPE;
  parent public.studio_code_versions%ROWTYPE;
  tier record;
  guest boolean;
  byok boolean;
  max_files integer;
  max_file_bytes integer;
  max_source_bytes integer;
  latest integer;
  file_count integer;
  total_bytes integer;
  computed text;
  bad integer;
  entry jsonb;
BEGIN
  SELECT * INTO project FROM public.studio_code_projects p
  WHERE p.id = NEW.project_id AND p.workspace_id = NEW.workspace_id
  FOR UPDATE;
  IF NOT FOUND OR project.status <> 'active'
     OR (project.expires_at IS NOT NULL AND project.expires_at <= now()) THEN
    RAISE EXCEPTION 'studio code project % is not open for new versions', NEW.project_id
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.template_id <> project.template_id THEN
    RAISE EXCEPTION 'a code version must use its project''s template' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.runs r
    WHERE r.id = NEW.run_id AND r.workspace_id = NEW.workspace_id AND r.mission = 'studio-code'
  ) THEN
    RAISE EXCEPTION 'a code version must come from a studio-code run in the same workspace'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO tier FROM public.studio_workspace_tier(NEW.workspace_id);
  guest := tier.is_demo AND tier.github_user_id IS NULL;
  byok := EXISTS (
      SELECT 1 FROM public.model_role_assignments a WHERE a.workspace_id = NEW.workspace_id
    )
    AND NOT coalesce(
      (SELECT s.use_free_models FROM public.model_settings s WHERE s.workspace_id = NEW.workspace_id),
      false
    );
  max_files := CASE WHEN guest THEN 16 WHEN byok THEN 80 ELSE 40 END;
  max_file_bytes := CASE WHEN byok THEN 49152 ELSE 24576 END;
  max_source_bytes := CASE WHEN guest THEN 98304 WHEN byok THEN 1048576 ELSE 262144 END;
  SELECT max(v.number) INTO latest FROM public.studio_code_versions v WHERE v.project_id = NEW.project_id;
  IF coalesce(latest, -1) + 1 >= 20 THEN
    RAISE EXCEPTION 'studio code version limit reached: 20 per project' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.number <> coalesce(latest, -1) + 1 THEN
    RAISE EXCEPTION 'studio code project % is at version %, not %', NEW.project_id, coalesce(latest, -1), NEW.number - 1
      USING ERRCODE = '40001';
  END IF;
  IF (NEW.parent_version_id IS NULL) <> (latest IS NULL) THEN
    RAISE EXCEPTION 'a code version''s parent must be the project''s latest version' USING ERRCODE = 'check_violation';
  END IF;
  file_count := jsonb_array_length(NEW.sources);
  IF file_count < 1 OR file_count > max_files THEN
    RAISE EXCEPTION 'studio code version has % files; the limit is %', file_count, max_files
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO bad
  FROM jsonb_array_elements(NEW.sources) AS s(entry)
  WHERE jsonb_typeof(s.entry->'content') <> 'string'
     OR coalesce(s.entry->>'path', '') !~ '^[A-Za-z0-9][]A-Za-z0-9._/[-]{0,159}$'
     OR s.entry->>'path' ~ '(^|/)(\.|node_modules(/|$))'
     OR s.entry->>'path' ~ '//|/$'
     OR s.entry->>'path' !~ '\.(ts|tsx|css|json|md|sql)$'
     OR s.entry->>'path' IN ('package.json', 'package-lock.json', '.npmrc', 'tsconfig.json', 'vite.config.ts', 'next.config.ts', 'drizzle.config.ts', 'vitest.config.ts', 'manifest.json')
     OR coalesce(s.entry->>'source', '') NOT IN ('template', 'model', 'default', 'user')
     OR octet_length(s.entry->>'content') > max_file_bytes
     OR s.entry->>'sha256' IS DISTINCT FROM encode(sha256(convert_to(s.entry->>'content', 'UTF8')), 'hex');
  IF bad > 0 THEN
    RAISE EXCEPTION 'studio code version has % invalid source files', bad USING ERRCODE = 'check_violation';
  END IF;
  IF (SELECT count(DISTINCT s.entry->>'path') FROM jsonb_array_elements(NEW.sources) AS s(entry)) <> file_count THEN
    RAISE EXCEPTION 'studio code version lists a file twice' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(octet_length(s.entry->>'content')), 0)::integer,
         encode(sha256(convert_to(string_agg((s.entry->>'sha256') || '  ' || (s.entry->>'path'), E'\n' ORDER BY (s.entry->>'path') COLLATE "C"), 'UTF8')), 'hex')
  INTO total_bytes, computed
  FROM jsonb_array_elements(NEW.sources) AS s(entry);
  IF total_bytes > max_source_bytes THEN
    RAISE EXCEPTION 'studio code source is too large: % bytes', total_bytes USING ERRCODE = 'check_violation';
  END IF;
  IF computed <> NEW.source_hash THEN
    RAISE EXCEPTION 'studio code source hash does not match its files' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.parent_version_id IS NOT NULL THEN
    SELECT * INTO parent FROM public.studio_code_versions v
    WHERE v.id = NEW.parent_version_id AND v.project_id = NEW.project_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'the parent version belongs to another project' USING ERRCODE = 'check_violation';
    END IF;
    IF parent.id IS DISTINCT FROM project.head_version_id THEN
      RAISE EXCEPTION 'the parent version is no longer the project''s head' USING ERRCODE = '40001';
    END IF;
    IF parent.status <> 'scaffold' AND parent.source_hash = NEW.source_hash
       AND parent.template_version = NEW.template_version THEN
      RAISE EXCEPTION 'studio code version is unchanged: it equals its parent' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF tier.is_demo THEN
    PERFORM public.studio_require_storage(guest, total_bytes);
  END IF;
  NEW.source_bytes := total_bytes;
  NEW.created_at := now();
  RETURN NEW;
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
CREATE OR REPLACE FUNCTION list_stalled_studio_runs(p_limit integer)
RETURNS TABLE (run_id uuid, workspace_id uuid, user_id uuid, mission text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  SELECT r.id, r.workspace_id, r.created_by, r.mission
  FROM public.runs r
  WHERE r.mission IN ('studio', 'studio-ship', 'build-batch')
    AND r.created_by IS NOT NULL
    AND r.status NOT IN ('completed', 'failed')
    AND (r.lease_expires_at IS NULL OR r.lease_expires_at < now())
    AND r.created_at < now() - interval '1 minute'
    AND (
      r.mission <> 'build-batch'
      OR NOT EXISTS (
        SELECT 1 FROM public.run_events e
        WHERE e.run_id = r.id
          AND e.seq = (SELECT max(m.seq) FROM public.run_events m WHERE m.run_id = r.id)
          AND e.type = 'policy.decided'
          AND e.payload->>'policyId' = 'build-batch'
          AND e.payload->>'tool' = 'build.wait'
      )
      OR NOT EXISTS (
        SELECT 1 FROM public.build_batch_items i
        WHERE i.batch_run_id = r.id AND i.status IN ('queued', 'claimed', 'started')
      )
      OR EXISTS (
        SELECT 1 FROM public.build_batch_items i
        WHERE i.batch_run_id = r.id
          AND (
            i.status = 'started'
            OR (
              i.status IN ('queued', 'claimed')
              AND (i.next_attempt_at <= now() OR i.created_at <= now() - interval '24 hours')
            )
          )
      )
    )
  ORDER BY r.created_at
  LIMIT least(greatest(coalesce(p_limit, 1), 1), 20);
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION enqueue_build_items(uuid, text[]) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION claim_next_build_item(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
ALTER FUNCTION delete_workspace_data(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_code_version_guard() OWNER TO delegate_definer;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
ALTER FUNCTION list_stalled_studio_runs(integer) OWNER TO delegate_definer;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  enqueue_build_items(uuid, text[]),
  claim_next_build_item(uuid),
  studio_code_version_guard()
FROM PUBLIC;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION enqueue_build_items(uuid, text[]), claim_next_build_item(uuid) TO delegate_app;
--> statement-breakpoint
RESET ROLE;
