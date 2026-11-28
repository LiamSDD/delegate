CREATE TABLE "model_credentials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"provider_id" text NOT NULL,
	"label" text NOT NULL,
	"ciphertext" text NOT NULL,
	"field_names" text[] NOT NULL,
	"key_tail" text NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"last_status" text,
	CONSTRAINT "model_credentials_provider_format" CHECK ("model_credentials"."provider_id" ~ '^[a-z0-9-]{1,64}$'),
	CONSTRAINT "model_credentials_label_length" CHECK (char_length("model_credentials"."label") BETWEEN 1 AND 80),
	CONSTRAINT "model_credentials_key_tail_length" CHECK (char_length("model_credentials"."key_tail") <= 4),
	CONSTRAINT "model_credentials_last_status" CHECK ("model_credentials"."last_status" IS NULL OR "model_credentials"."last_status" IN ('valid', 'invalid', 'no_credit', 'needs_field', 'unreachable'))
);
--> statement-breakpoint
CREATE TABLE "model_role_assignments" (
	"workspace_id" uuid NOT NULL,
	"role" text NOT NULL,
	"position" integer NOT NULL,
	"credential_id" uuid NOT NULL,
	"model" text NOT NULL,
	"context_window" integer,
	"supports_tools" boolean DEFAULT true NOT NULL,
	CONSTRAINT "model_role_assignments_pk" PRIMARY KEY ("workspace_id", "role", "position"),
	CONSTRAINT "model_role_assignments_role" CHECK ("model_role_assignments"."role" IN ('planner', 'worker', 'fast')),
	CONSTRAINT "model_role_assignments_position" CHECK ("model_role_assignments"."position" BETWEEN 0 AND 2),
	CONSTRAINT "model_role_assignments_model_length" CHECK (char_length("model_role_assignments"."model") BETWEEN 1 AND 200),
	CONSTRAINT "model_role_assignments_context_positive" CHECK ("model_role_assignments"."context_window" IS NULL OR "model_role_assignments"."context_window" > 0)
);
--> statement-breakpoint
CREATE TABLE "model_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"fallback_to_free" boolean DEFAULT false NOT NULL,
	"use_free_models" boolean DEFAULT false NOT NULL,
	"run_cap_micro_usd" bigint DEFAULT 2000000 NOT NULL,
	"month_cap_micro_usd" bigint DEFAULT 20000000 NOT NULL,
	"unpriced_token_cap" integer DEFAULT 300000 NOT NULL,
	CONSTRAINT "model_settings_caps_positive" CHECK ("model_settings"."run_cap_micro_usd" > 0 AND "model_settings"."month_cap_micro_usd" > 0 AND "model_settings"."unpriced_token_cap" > 0),
	CONSTRAINT "model_settings_run_within_month" CHECK ("model_settings"."run_cap_micro_usd" <= "model_settings"."month_cap_micro_usd")
);
--> statement-breakpoint
CREATE TABLE "model_spend" (
	"workspace_id" uuid NOT NULL,
	"month" date NOT NULL,
	"micro_usd" bigint DEFAULT 0 NOT NULL,
	"tokens" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "model_spend_pk" PRIMARY KEY ("workspace_id", "month"),
	CONSTRAINT "model_spend_month_start" CHECK (extract(day from "model_spend"."month") = 1),
	CONSTRAINT "model_spend_nonnegative" CHECK ("model_spend"."micro_usd" >= 0 AND "model_spend"."tokens" >= 0)
);
--> statement-breakpoint
CREATE TABLE "model_spend_runs" (
	"workspace_id" uuid NOT NULL,
	"run_id" uuid PRIMARY KEY NOT NULL,
	"month" date NOT NULL,
	"micro_usd" bigint NOT NULL,
	"tokens" bigint NOT NULL,
	"settled_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "model_spend_runs" ADD CONSTRAINT "model_spend_runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_spend_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE model_spend_runs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "model_spend_runs_select" ON "model_spend_runs" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("model_spend_runs"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "model_spend_runs_definer_all" ON "model_spend_runs" AS PERMISSIVE FOR ALL TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
GRANT SELECT ON TABLE model_spend_runs TO delegate_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON TABLE model_spend_runs TO delegate_definer;--> statement-breakpoint
ALTER TABLE "model_credentials" ADD CONSTRAINT "model_credentials_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_credentials" ADD CONSTRAINT "model_credentials_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_role_assignments" ADD CONSTRAINT "model_role_assignments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_role_assignments" ADD CONSTRAINT "model_role_assignments_credential_id_model_credentials_id_fk" FOREIGN KEY ("credential_id") REFERENCES "public"."model_credentials"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_settings" ADD CONSTRAINT "model_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_spend" ADD CONSTRAINT "model_spend_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "model_credentials_workspace_idx" ON "model_credentials" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "model_role_assignments_credential_idx" ON "model_role_assignments" USING btree ("credential_id");--> statement-breakpoint
ALTER TABLE "model_credentials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "model_role_assignments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "model_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "model_spend" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE model_credentials FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE model_role_assignments FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE model_settings FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE model_spend FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "model_credentials_select" ON "model_credentials" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("model_credentials"."workspace_id") in ('owner', 'admin', 'operator', 'viewer') AND ("model_credentials"."expires_at" IS NULL OR "model_credentials"."expires_at" > now()));--> statement-breakpoint
CREATE POLICY "model_credentials_insert" ON "model_credentials" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("model_credentials"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "model_credentials_update" ON "model_credentials" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("model_credentials"."workspace_id") in ('owner', 'admin')) WITH CHECK (app_workspace_role("model_credentials"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "model_credentials_delete" ON "model_credentials" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("model_credentials"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "model_credentials_definer_select" ON "model_credentials" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "model_credentials_definer_delete" ON "model_credentials" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "model_role_assignments_select" ON "model_role_assignments" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("model_role_assignments"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "model_role_assignments_insert" ON "model_role_assignments" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("model_role_assignments"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "model_role_assignments_update" ON "model_role_assignments" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("model_role_assignments"."workspace_id") in ('owner', 'admin')) WITH CHECK (app_workspace_role("model_role_assignments"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "model_role_assignments_delete" ON "model_role_assignments" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("model_role_assignments"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "model_role_assignments_definer_all" ON "model_role_assignments" AS PERMISSIVE FOR ALL TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "model_settings_select" ON "model_settings" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("model_settings"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "model_settings_insert" ON "model_settings" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("model_settings"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "model_settings_update" ON "model_settings" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("model_settings"."workspace_id") in ('owner', 'admin')) WITH CHECK (app_workspace_role("model_settings"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "model_settings_delete" ON "model_settings" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("model_settings"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "model_settings_definer_all" ON "model_settings" AS PERMISSIVE FOR ALL TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "model_spend_select" ON "model_spend" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("model_spend"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "model_spend_definer_all" ON "model_spend" AS PERMISSIVE FOR ALL TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE model_credentials, model_role_assignments, model_settings TO delegate_app;--> statement-breakpoint
GRANT SELECT ON TABLE model_spend TO delegate_app;--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE model_credentials TO delegate_definer;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE model_role_assignments, model_settings, model_spend TO delegate_definer;--> statement-breakpoint
CREATE OR REPLACE FUNCTION model_credential_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  ws record;
BEGIN
  SELECT w.created_at, w.retention_days INTO ws FROM public.workspaces w WHERE w.id = NEW.workspace_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'workspace % does not exist', NEW.workspace_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  NEW.expires_at := CASE
    WHEN ws.retention_days IS NULL THEN NULL
    ELSE ws.created_at + make_interval(days => ws.retention_days)
  END;
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := now();
    NEW.created_by := nullif(current_setting('app.user_id', true), '')::uuid;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER model_credentials_defaults
BEFORE INSERT OR UPDATE ON model_credentials
FOR EACH ROW EXECUTE FUNCTION model_credential_defaults();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION model_assignment_same_workspace()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.model_credentials c
    WHERE c.id = NEW.credential_id AND c.workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'model_role_assignments: credential belongs to another workspace' USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER model_role_assignments_same_workspace
BEFORE INSERT OR UPDATE ON model_role_assignments
FOR EACH ROW EXECUTE FUNCTION model_assignment_same_workspace();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION record_model_spend(p_workspace_id uuid, p_month date, p_micro_usd bigint, p_tokens bigint, p_run_id uuid DEFAULT NULL)
RETURNS bigint
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  total bigint;
  month_start date := date_trunc('month', p_month)::date;
  claimed uuid;
BEGIN
  IF coalesce(public.app_workspace_role(p_workspace_id), '') NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'record_model_spend: workspace not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF p_micro_usd < 0 OR p_tokens < 0 THEN
    RAISE EXCEPTION 'record_model_spend: amounts must not be negative' USING ERRCODE = 'check_violation';
  END IF;
  IF p_run_id IS NOT NULL THEN
    INSERT INTO public.model_spend_runs (workspace_id, run_id, month, micro_usd, tokens)
    VALUES (p_workspace_id, p_run_id, month_start, p_micro_usd, p_tokens)
    ON CONFLICT (run_id) DO NOTHING
    RETURNING run_id INTO claimed;
    IF claimed IS NULL THEN
      SELECT s.micro_usd INTO total FROM public.model_spend s
      WHERE s.workspace_id = p_workspace_id AND s.month = month_start;
      RETURN coalesce(total, 0);
    END IF;
  END IF;
  INSERT INTO public.model_spend AS s (workspace_id, month, micro_usd, tokens)
  VALUES (p_workspace_id, month_start, p_micro_usd, p_tokens)
  ON CONFLICT (workspace_id, month) DO UPDATE
    SET micro_usd = s.micro_usd + EXCLUDED.micro_usd, tokens = s.tokens + EXCLUDED.tokens
  RETURNING s.micro_usd INTO total;
  RETURN total;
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
ALTER FUNCTION model_credential_defaults() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION model_assignment_same_workspace() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION record_model_spend(uuid, date, bigint, bigint, uuid) OWNER TO delegate_definer;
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
  model_credential_defaults(),
  model_assignment_same_workspace(),
  record_model_spend(uuid, date, bigint, bigint, uuid)
FROM PUBLIC;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION record_model_spend(uuid, date, bigint, bigint, uuid) TO delegate_app;
--> statement-breakpoint
RESET ROLE;
