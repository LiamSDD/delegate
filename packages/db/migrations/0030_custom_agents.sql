CREATE TABLE "custom_agents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"spec" jsonb NOT NULL,
	"spec_hash" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"webhook_token_prefix" text,
	"webhook_token_sha256" text,
	"last_scheduled_at" timestamp with time zone,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custom_agents_workspace_slug_unique" UNIQUE("workspace_id","slug"),
	CONSTRAINT "custom_agents_slug_format" CHECK ("custom_agents"."slug" ~ '^[a-z0-9][a-z0-9-]{0,47}$'),
	CONSTRAINT "custom_agents_slug_matches_spec" CHECK ("custom_agents"."slug" = "custom_agents"."spec"->>'slug'),
	CONSTRAINT "custom_agents_status" CHECK ("custom_agents"."status" in ('active', 'archived')),
	CONSTRAINT "custom_agents_version_positive" CHECK ("custom_agents"."version" > 0),
	CONSTRAINT "custom_agents_spec_hash_format" CHECK ("custom_agents"."spec_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "custom_agents_spec_size" CHECK (octet_length("custom_agents"."spec"::text) <= 262144),
	CONSTRAINT "custom_agents_webhook_token_pair" CHECK (("custom_agents"."webhook_token_prefix" is null) = ("custom_agents"."webhook_token_sha256" is null)),
	CONSTRAINT "custom_agents_webhook_prefix_format" CHECK ("custom_agents"."webhook_token_prefix" is null or "custom_agents"."webhook_token_prefix" ~ '^dlgtr_[A-Za-z0-9_-]{8}$'),
	CONSTRAINT "custom_agents_webhook_hash_format" CHECK ("custom_agents"."webhook_token_sha256" is null or "custom_agents"."webhook_token_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "custom_agents" ADD CONSTRAINT "custom_agents_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_agents" ADD CONSTRAINT "custom_agents_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "custom_agents_webhook_prefix_unique" ON "custom_agents" USING btree ("webhook_token_prefix") WHERE "custom_agents"."webhook_token_prefix" is not null;--> statement-breakpoint
CREATE INDEX "custom_agents_workspace_idx" ON "custom_agents" USING btree ("workspace_id","updated_at");--> statement-breakpoint
ALTER TABLE "custom_agents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE custom_agents FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "custom_agents_select" ON "custom_agents" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("custom_agents"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "custom_agents_insert" ON "custom_agents" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("custom_agents"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "custom_agents_update" ON "custom_agents" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("custom_agents"."workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("custom_agents"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "custom_agents_delete" ON "custom_agents" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("custom_agents"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "custom_agents_definer_select" ON "custom_agents" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "custom_agents_definer_update" ON "custom_agents" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "custom_agents_definer_delete" ON "custom_agents" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE custom_agents TO delegate_app;--> statement-breakpoint
GRANT SELECT, UPDATE, DELETE ON TABLE custom_agents TO delegate_definer;--> statement-breakpoint
CREATE OR REPLACE FUNCTION custom_agent_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := now();
    NEW.updated_at := now();
    NEW.created_by := nullif(current_setting('app.user_id', true), '')::uuid;
  ELSE
    NEW.workspace_id := OLD.workspace_id;
    NEW.created_by := OLD.created_by;
    NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER custom_agents_defaults
BEFORE INSERT OR UPDATE ON custom_agents
FOR EACH ROW EXECUTE FUNCTION custom_agent_defaults();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_agent_webhook_token(p_prefix text, p_sha text)
RETURNS TABLE (agent_id uuid, workspace_id uuid, user_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.custom_agents%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.custom_agents a
  WHERE a.webhook_token_prefix = p_prefix AND a.webhook_token_sha256 = p_sha AND a.status = 'active';
  IF NOT FOUND OR hit.created_by IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.members m
    WHERE m.workspace_id = hit.workspace_id
      AND m.user_id = hit.created_by
      AND m.role IN ('owner', 'admin', 'operator')
  ) THEN
    RETURN;
  END IF;
  agent_id := hit.id;
  workspace_id := hit.workspace_id;
  user_id := hit.created_by;
  RETURN NEXT;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION scheduled_agent_candidates()
RETURNS TABLE (agent_id uuid, workspace_id uuid, created_by uuid, triggers jsonb, last_scheduled_at timestamp with time zone, created_at timestamp with time zone)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT a.id, a.workspace_id, a.created_by, a.spec->'triggers', a.last_scheduled_at, a.created_at
  FROM public.custom_agents a
  WHERE a.status = 'active'
    AND jsonb_typeof(a.spec->'triggers') = 'array'
    AND a.spec->'triggers' @> '[{"kind": "schedule"}]'::jsonb
  ORDER BY a.created_at, a.id
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION claim_scheduled_agent(p_agent_id uuid, p_fire_at timestamp with time zone, p_now timestamp with time zone)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_fire_at > p_now THEN
    RETURN false;
  END IF;
  UPDATE public.custom_agents a
  SET last_scheduled_at = p_now
  WHERE a.id = p_agent_id
    AND a.status = 'active'
    AND coalesce(a.last_scheduled_at, a.created_at) < p_fire_at;
  RETURN FOUND;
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
    'studioEmbeds', (SELECT count(*) FROM public.studio_embeds e WHERE e.workspace_id = p_workspace_id),
    'studioEmbedSnapshots', (SELECT count(*) FROM public.studio_embed_snapshots s WHERE s.workspace_id = p_workspace_id),
    'customAgents', (SELECT count(*) FROM public.custom_agents a WHERE a.workspace_id = p_workspace_id),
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
  DELETE FROM public.studio_embeds e WHERE e.workspace_id = p_workspace_id;
  DELETE FROM public.studio_embed_snapshots s WHERE s.workspace_id = p_workspace_id;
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
  DELETE FROM public.custom_agents a WHERE a.workspace_id = p_workspace_id;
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
ALTER FUNCTION custom_agent_defaults() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION resolve_agent_webhook_token(text, text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION scheduled_agent_candidates() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION claim_scheduled_agent(uuid, timestamp with time zone, timestamp with time zone) OWNER TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
ALTER FUNCTION delete_workspace_data(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  custom_agent_defaults(),
  resolve_agent_webhook_token(text, text),
  scheduled_agent_candidates(),
  claim_scheduled_agent(uuid, timestamp with time zone, timestamp with time zone)
FROM PUBLIC;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  resolve_agent_webhook_token(text, text),
  scheduled_agent_candidates(),
  claim_scheduled_agent(uuid, timestamp with time zone, timestamp with time zone)
TO delegate_app;
--> statement-breakpoint
RESET ROLE;
