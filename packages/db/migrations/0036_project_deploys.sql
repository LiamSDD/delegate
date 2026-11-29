CREATE TABLE "hosting_connections" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"provider" text DEFAULT 'vercel' NOT NULL,
	"ciphertext" text NOT NULL,
	"key_tail" text NOT NULL,
	"account_id" text NOT NULL,
	"account_name" text NOT NULL,
	"account_username" text NOT NULL,
	"team_id" text,
	"team_name" text,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hosting_connections_provider_known" CHECK ("provider" IN ('vercel')),
	CONSTRAINT "hosting_connections_ciphertext_length" CHECK (char_length("ciphertext") BETWEEN 1 AND 4096),
	CONSTRAINT "hosting_connections_key_tail_length" CHECK (char_length("key_tail") <= 4),
	CONSTRAINT "hosting_connections_account_lengths" CHECK (
		char_length("account_id") BETWEEN 1 AND 100
		AND char_length("account_name") BETWEEN 1 AND 200
		AND char_length("account_username") BETWEEN 1 AND 100
		AND ("team_id" IS NULL OR char_length("team_id") BETWEEN 1 AND 100)
		AND ("team_name" IS NULL OR char_length("team_name") BETWEEN 1 AND 200)
	)
);
--> statement-breakpoint
ALTER TABLE "hosting_connections" ADD CONSTRAINT "hosting_connections_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hosting_connections" ADD CONSTRAINT "hosting_connections_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE hosting_connections ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE hosting_connections FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "hosting_connections_select" ON "hosting_connections" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "hosting_connections_insert" ON "hosting_connections" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY "hosting_connections_update" ON "hosting_connections" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY "hosting_connections_delete" ON "hosting_connections" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY "hosting_connections_definer_select" ON "hosting_connections" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "hosting_connections_definer_delete" ON "hosting_connections" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);
--> statement-breakpoint
GRANT SELECT (workspace_id, provider, key_tail, account_id, account_name, account_username, team_id, team_name, created_by, created_at, updated_at) ON TABLE hosting_connections TO delegate_app;
--> statement-breakpoint
GRANT INSERT (workspace_id, provider, ciphertext, key_tail, account_id, account_name, account_username, team_id, team_name) ON TABLE hosting_connections TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (ciphertext, key_tail, account_id, account_name, account_username, team_id, team_name, updated_at) ON TABLE hosting_connections TO delegate_app;
--> statement-breakpoint
GRANT DELETE ON TABLE hosting_connections TO delegate_app;
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE hosting_connections TO delegate_definer;
--> statement-breakpoint
CREATE TABLE "studio_deploy_targets" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"tier" text NOT NULL,
	"provider" text DEFAULT 'vercel' NOT NULL,
	"provider_project_id" text,
	"provider_project_name" text,
	"auto_deploy" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_deploy_targets_tier_known" CHECK ("tier" IN ('kit', 'code')),
	CONSTRAINT "studio_deploy_targets_provider_known" CHECK ("provider" IN ('vercel')),
	CONSTRAINT "studio_deploy_targets_project_fields" CHECK (
		("provider_project_id" IS NULL) = ("provider_project_name" IS NULL)
		AND ("provider_project_id" IS NULL OR char_length("provider_project_id") BETWEEN 1 AND 100)
		AND ("provider_project_name" IS NULL OR "provider_project_name" ~ '^[a-z0-9][a-z0-9._-]{0,99}$')
	)
);
--> statement-breakpoint
ALTER TABLE "studio_deploy_targets" ADD CONSTRAINT "studio_deploy_targets_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "studio_deploy_targets_workspace_idx" ON "studio_deploy_targets" USING btree ("workspace_id");
--> statement-breakpoint
ALTER TABLE studio_deploy_targets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_deploy_targets FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "studio_deploy_targets_select" ON "studio_deploy_targets" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_deploy_targets_insert" ON "studio_deploy_targets" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_deploy_targets_update" ON "studio_deploy_targets" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_deploy_targets_definer_select" ON "studio_deploy_targets" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "studio_deploy_targets_definer_delete" ON "studio_deploy_targets" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);
--> statement-breakpoint
GRANT SELECT, INSERT (project_id, workspace_id, tier, provider, provider_project_id, provider_project_name, auto_deploy) ON TABLE studio_deploy_targets TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (provider_project_id, provider_project_name, auto_deploy, updated_at) ON TABLE studio_deploy_targets TO delegate_app;
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_deploy_targets TO delegate_definer;
--> statement-breakpoint
CREATE TABLE "studio_deploys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"trigger" text NOT NULL,
	"status" text DEFAULT 'uploading' NOT NULL,
	"provider_deployment_id" text,
	"url" text,
	"error" text,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_deploys_trigger_known" CHECK ("trigger" IN ('manual', 'auto', 'redeploy', 'rollback')),
	CONSTRAINT "studio_deploys_status_known" CHECK ("status" IN ('uploading', 'building', 'ready', 'failed', 'canceled')),
	CONSTRAINT "studio_deploys_version_number" CHECK ("version_number" >= 0),
	CONSTRAINT "studio_deploys_deployment_id_length" CHECK ("provider_deployment_id" IS NULL OR char_length("provider_deployment_id") BETWEEN 1 AND 100),
	CONSTRAINT "studio_deploys_url_https" CHECK ("url" IS NULL OR (char_length("url") <= 2048 AND "url" ~ '^https://[a-z0-9.-]+(/[^[:space:]]*)?$')),
	CONSTRAINT "studio_deploys_error_length" CHECK ("error" IS NULL OR char_length("error") BETWEEN 1 AND 500),
	CONSTRAINT "studio_deploys_ready_fields" CHECK ("status" <> 'ready' OR ("provider_deployment_id" IS NOT NULL AND "url" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "studio_deploys" ADD CONSTRAINT "studio_deploys_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_deploys" ADD CONSTRAINT "studio_deploys_target_fk" FOREIGN KEY ("project_id") REFERENCES "public"."studio_deploy_targets"("project_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_deploys" ADD CONSTRAINT "studio_deploys_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "studio_deploys_project_idx" ON "studio_deploys" USING btree ("project_id", "created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "studio_deploys_auto_once" ON "studio_deploys" USING btree ("project_id", "version_id") WHERE "trigger" = 'auto';
--> statement-breakpoint
ALTER TABLE studio_deploys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_deploys FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "studio_deploys_select" ON "studio_deploys" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_deploys_insert" ON "studio_deploys" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_deploys_update" ON "studio_deploys" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
GRANT SELECT, INSERT (workspace_id, project_id, version_id, version_number, trigger, status, provider_deployment_id, url, error) ON TABLE studio_deploys TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (status, provider_deployment_id, url, error, updated_at) ON TABLE studio_deploys TO delegate_app;
--> statement-breakpoint
CREATE POLICY "studio_deploys_definer_select" ON "studio_deploys" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
GRANT SELECT ON TABLE studio_deploys TO delegate_definer;
--> statement-breakpoint
CREATE TABLE "studio_previews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tier" text NOT NULL,
	"version_id" uuid NOT NULL,
	"sandbox_kind" text NOT NULL,
	"sandbox_id" text,
	"port" integer NOT NULL,
	"url" text,
	"status" text DEFAULT 'starting' NOT NULL,
	"error" text,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_previews_tier_known" CHECK ("tier" IN ('kit', 'code')),
	CONSTRAINT "studio_previews_sandbox_kind_known" CHECK ("sandbox_kind" IN ('local', 'vercel')),
	CONSTRAINT "studio_previews_sandbox_id_format" CHECK ("sandbox_id" IS NULL OR "sandbox_id" ~ '^[A-Za-z0-9_-]{1,128}$'),
	CONSTRAINT "studio_previews_port_range" CHECK ("port" BETWEEN 1024 AND 65535),
	CONSTRAINT "studio_previews_status_known" CHECK ("status" IN ('starting', 'running', 'stopped', 'failed')),
	CONSTRAINT "studio_previews_url_format" CHECK ("url" IS NULL OR (char_length("url") <= 2048 AND "url" ~ '^https?://[a-z0-9.-]+(:[0-9]{1,5})?(/[^[:space:]]*)?$')),
	CONSTRAINT "studio_previews_error_length" CHECK ("error" IS NULL OR char_length("error") BETWEEN 1 AND 500),
	CONSTRAINT "studio_previews_window" CHECK ("expires_at" > "started_at" AND "expires_at" <= "started_at" + interval '45 minutes')
);
--> statement-breakpoint
ALTER TABLE "studio_previews" ADD CONSTRAINT "studio_previews_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_previews" ADD CONSTRAINT "studio_previews_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "studio_previews_project_idx" ON "studio_previews" USING btree ("project_id", "started_at");
--> statement-breakpoint
ALTER TABLE studio_previews ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_previews FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "studio_previews_select" ON "studio_previews" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_previews_insert" ON "studio_previews" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_previews_update" ON "studio_previews" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_previews_definer_delete" ON "studio_previews" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "studio_previews_definer_select" ON "studio_previews" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
GRANT SELECT, INSERT (workspace_id, project_id, tier, version_id, sandbox_kind, sandbox_id, port, url, status, error, expires_at) ON TABLE studio_previews TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (sandbox_id, url, status, error, updated_at) ON TABLE studio_previews TO delegate_app;
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_previews TO delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_deploy_project_check()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.tier = 'kit' AND NOT EXISTS (
    SELECT 1 FROM public.studio_projects p WHERE p.id = NEW.project_id AND p.workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'studio deploy: studio project not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF NEW.tier = 'code' AND NOT EXISTS (
    SELECT 1 FROM public.studio_code_projects p WHERE p.id = NEW.project_id AND p.workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'studio deploy: studio project not found' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_deploy_targets_project_check
BEFORE INSERT ON studio_deploy_targets
FOR EACH ROW EXECUTE FUNCTION studio_deploy_project_check();
--> statement-breakpoint
CREATE TRIGGER studio_previews_project_check
BEFORE INSERT ON studio_previews
FOR EACH ROW EXECUTE FUNCTION studio_deploy_project_check();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_deploys_match_target()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.studio_deploy_targets t
    WHERE t.project_id = NEW.project_id AND t.workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'studio deploy: the project has no deploy target in this workspace' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_deploys_match_target
BEFORE INSERT ON studio_deploys
FOR EACH ROW EXECUTE FUNCTION studio_deploys_match_target();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_deploy_project_removed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  DELETE FROM public.studio_deploy_targets t WHERE t.project_id = OLD.id AND t.workspace_id = OLD.workspace_id;
  DELETE FROM public.studio_previews p WHERE p.project_id = OLD.id AND p.workspace_id = OLD.workspace_id;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_projects_remove_deploys
AFTER DELETE ON studio_projects
FOR EACH ROW EXECUTE FUNCTION studio_deploy_project_removed();
--> statement-breakpoint
CREATE TRIGGER studio_code_projects_remove_deploys
AFTER DELETE ON studio_code_projects
FOR EACH ROW EXECUTE FUNCTION studio_deploy_project_removed();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION hosting_connection_secret(p_workspace_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  sealed text;
BEGIN
  IF p_workspace_id IS NULL
    OR coalesce(public.app_workspace_role(p_workspace_id), '') NOT IN ('owner', 'admin', 'operator') THEN
    RETURN NULL;
  END IF;
  SELECT h.ciphertext INTO sealed FROM public.hosting_connections h WHERE h.workspace_id = p_workspace_id;
  RETURN sealed;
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
    'studioEmbeds', (SELECT count(*) FROM public.studio_embeds e WHERE e.workspace_id = p_workspace_id),
    'studioEmbedSnapshots', (SELECT count(*) FROM public.studio_embed_snapshots s WHERE s.workspace_id = p_workspace_id),
    'customAgents', (SELECT count(*) FROM public.custom_agents a WHERE a.workspace_id = p_workspace_id),
    'oauthGrants', (SELECT count(*) FROM public.oauth_grants g WHERE g.workspace_id = p_workspace_id),
    'oauthCodes', (SELECT count(*) FROM public.oauth_codes c WHERE c.workspace_id = p_workspace_id),
    'hostingConnections', (SELECT count(*) FROM public.hosting_connections h WHERE h.workspace_id = p_workspace_id),
    'studioDeployTargets', (SELECT count(*) FROM public.studio_deploy_targets t WHERE t.workspace_id = p_workspace_id),
    'studioDeploys', (SELECT count(*) FROM public.studio_deploys d WHERE d.workspace_id = p_workspace_id),
    'studioPreviews', (SELECT count(*) FROM public.studio_previews p WHERE p.workspace_id = p_workspace_id),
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
  DELETE FROM public.oauth_codes c WHERE c.workspace_id = p_workspace_id;
  DELETE FROM public.oauth_grants g WHERE g.workspace_id = p_workspace_id;
  DELETE FROM public.api_tokens t WHERE t.workspace_id = p_workspace_id;
  DELETE FROM public.workspace_settings s WHERE s.workspace_id = p_workspace_id;
  DELETE FROM public.model_credentials c WHERE c.workspace_id = p_workspace_id;
  DELETE FROM public.model_settings s WHERE s.workspace_id = p_workspace_id;
  DELETE FROM public.model_spend s WHERE s.workspace_id = p_workspace_id;
  DELETE FROM public.model_spend_runs s WHERE s.workspace_id = p_workspace_id;
  DELETE FROM public.custom_agents a WHERE a.workspace_id = p_workspace_id;
  DELETE FROM public.studio_previews p WHERE p.workspace_id = p_workspace_id;
  DELETE FROM public.studio_deploy_targets t WHERE t.workspace_id = p_workspace_id;
  DELETE FROM public.hosting_connections h WHERE h.workspace_id = p_workspace_id;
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
ALTER FUNCTION studio_deploy_project_removed() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION hosting_connection_secret(uuid) OWNER TO delegate_definer;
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
  studio_deploy_project_removed(),
  hosting_connection_secret(uuid)
FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION hosting_connection_secret(uuid) TO delegate_app;
--> statement-breakpoint
RESET ROLE;
