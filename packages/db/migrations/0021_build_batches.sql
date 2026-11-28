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
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION enqueue_build_items(uuid, text[]) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION claim_next_build_item(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION delete_workspace_data(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  enqueue_build_items(uuid, text[]),
  claim_next_build_item(uuid)
FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION enqueue_build_items(uuid, text[]), claim_next_build_item(uuid) TO delegate_app;
