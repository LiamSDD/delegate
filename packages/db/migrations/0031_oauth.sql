ALTER TABLE "api_tokens" ADD COLUMN "audience" text;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "scopes" text[];--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_oauth_fields" CHECK (("api_tokens"."audience" is null) = ("api_tokens"."expires_at" is null) and ("api_tokens"."audience" is null) = ("api_tokens"."scopes" is null));--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_audience_format" CHECK ("api_tokens"."audience" is null or ("api_tokens"."audience" ~ '^https?://' and char_length("api_tokens"."audience") <= 300));--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_scopes_known" CHECK ("api_tokens"."scopes" is null or (cardinality("api_tokens"."scopes") between 1 and 2 and "api_tokens"."scopes" <@ array['missions:run', 'agents:run']::text[]));--> statement-breakpoint
GRANT SELECT (audience, scopes, expires_at) ON TABLE api_tokens TO delegate_app;--> statement-breakpoint
GRANT UPDATE (revoked_at) ON TABLE api_tokens TO delegate_definer;--> statement-breakpoint
CREATE TABLE "oauth_clients" (
	"client_id" text PRIMARY KEY NOT NULL,
	"client_name" text NOT NULL,
	"redirect_uris" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_clients_client_id_format" CHECK ("oauth_clients"."client_id" ~ '^dlgoc_[A-Za-z0-9_-]{22}$'),
	CONSTRAINT "oauth_clients_name_length" CHECK (char_length("oauth_clients"."client_name") between 1 and 120),
	CONSTRAINT "oauth_clients_redirect_uris_count" CHECK (cardinality("oauth_clients"."redirect_uris") between 1 and 10)
);
--> statement-breakpoint
CREATE TABLE "oauth_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid NOT NULL,
	"client_id" text NOT NULL,
	"client_name" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"resource" text NOT NULL,
	"scopes" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_grants_client_id_length" CHECK (char_length("oauth_grants"."client_id") between 1 and 2048),
	CONSTRAINT "oauth_grants_client_name_length" CHECK (char_length("oauth_grants"."client_name") between 1 and 120),
	CONSTRAINT "oauth_grants_redirect_uri_length" CHECK (char_length("oauth_grants"."redirect_uri") between 1 and 2048),
	CONSTRAINT "oauth_grants_resource_format" CHECK ("oauth_grants"."resource" ~ '^https?://' and char_length("oauth_grants"."resource") <= 300),
	CONSTRAINT "oauth_grants_scopes_known" CHECK (cardinality("oauth_grants"."scopes") between 1 and 2 and "oauth_grants"."scopes" <@ array['missions:run', 'agents:run']::text[])
);
--> statement-breakpoint
CREATE TABLE "oauth_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"code_sha256" text NOT NULL,
	"code_challenge" text NOT NULL,
	"code_challenge_method" text DEFAULT 'S256' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"token_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oauth_codes_code_sha256_unique" UNIQUE("code_sha256"),
	CONSTRAINT "oauth_codes_code_sha256_format" CHECK ("oauth_codes"."code_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "oauth_codes_challenge_format" CHECK ("oauth_codes"."code_challenge" ~ '^[A-Za-z0-9_-]{43}$'),
	CONSTRAINT "oauth_codes_challenge_method" CHECK ("oauth_codes"."code_challenge_method" = 'S256'),
	CONSTRAINT "oauth_codes_lifetime" CHECK ("oauth_codes"."expires_at" <= "oauth_codes"."created_at" + interval '10 minutes')
);
--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD CONSTRAINT "oauth_grants_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_grants" ADD CONSTRAINT "oauth_grants_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_codes" ADD CONSTRAINT "oauth_codes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_codes" ADD CONSTRAINT "oauth_codes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_codes" ADD CONSTRAINT "oauth_codes_grant_id_oauth_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."oauth_grants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_codes" ADD CONSTRAINT "oauth_codes_token_id_api_tokens_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."api_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "oauth_grants_workspace_idx" ON "oauth_grants" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "oauth_codes_workspace_idx" ON "oauth_codes" USING btree ("workspace_id","created_at");--> statement-breakpoint
ALTER TABLE "oauth_clients" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "oauth_grants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "oauth_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE oauth_clients FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE oauth_grants FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE oauth_codes FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "oauth_clients_select" ON "oauth_clients" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (true);--> statement-breakpoint
CREATE POLICY "oauth_clients_insert" ON "oauth_clients" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "oauth_grants_select" ON "oauth_grants" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("oauth_grants"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "oauth_grants_insert" ON "oauth_grants" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("oauth_grants"."workspace_id") in ('owner', 'admin') and "oauth_grants"."created_by" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "oauth_grants_definer_select" ON "oauth_grants" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "oauth_grants_definer_delete" ON "oauth_grants" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "oauth_codes_select" ON "oauth_codes" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("oauth_codes"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "oauth_codes_insert" ON "oauth_codes" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("oauth_codes"."workspace_id") in ('owner', 'admin') and "oauth_codes"."created_by" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "oauth_codes_update" ON "oauth_codes" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("oauth_codes"."workspace_id") in ('owner', 'admin')) WITH CHECK (app_workspace_role("oauth_codes"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "oauth_codes_definer_select" ON "oauth_codes" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "oauth_codes_definer_update" ON "oauth_codes" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "oauth_codes_definer_delete" ON "oauth_codes" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE oauth_clients TO delegate_app;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE oauth_grants TO delegate_app;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE oauth_codes TO delegate_app;--> statement-breakpoint
GRANT UPDATE (token_id) ON TABLE oauth_codes TO delegate_app;--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE oauth_grants TO delegate_definer;--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE oauth_codes TO delegate_definer;--> statement-breakpoint
GRANT UPDATE (used_at) ON TABLE oauth_codes TO delegate_definer;--> statement-breakpoint
CREATE TABLE "a2a_push_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid NOT NULL,
	"url" text NOT NULL,
	"origin" text NOT NULL,
	"context_id" text NOT NULL,
	"token_ciphertext" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_status" integer,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "a2a_push_configs_url_https" CHECK ("a2a_push_configs"."url" ~ '^https://' and char_length("a2a_push_configs"."url") <= 2048),
	CONSTRAINT "a2a_push_configs_origin_format" CHECK ("a2a_push_configs"."origin" ~ '^https?://[^/]+$' and char_length("a2a_push_configs"."origin") <= 300),
	CONSTRAINT "a2a_push_configs_context_id_length" CHECK (char_length("a2a_push_configs"."context_id") between 1 and 64),
	CONSTRAINT "a2a_push_configs_attempts_range" CHECK ("a2a_push_configs"."attempts" between 0 and 10)
);
--> statement-breakpoint
ALTER TABLE "a2a_push_configs" ADD CONSTRAINT "a2a_push_configs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "a2a_push_configs" ADD CONSTRAINT "a2a_push_configs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "a2a_push_configs" ADD CONSTRAINT "a2a_push_configs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "a2a_push_configs_run_idx" ON "a2a_push_configs" USING btree ("run_id","created_at");--> statement-breakpoint
ALTER TABLE "a2a_push_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE a2a_push_configs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "a2a_push_configs_select" ON "a2a_push_configs" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("a2a_push_configs"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "a2a_push_configs_insert" ON "a2a_push_configs" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("a2a_push_configs"."workspace_id") in ('owner', 'admin', 'operator') and "a2a_push_configs"."created_by" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "a2a_push_configs_update" ON "a2a_push_configs" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("a2a_push_configs"."workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("a2a_push_configs"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "a2a_push_configs_delete" ON "a2a_push_configs" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("a2a_push_configs"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON TABLE a2a_push_configs TO delegate_app;--> statement-breakpoint
GRANT UPDATE (attempts, last_status, delivered_at) ON TABLE a2a_push_configs TO delegate_app;--> statement-breakpoint
CREATE OR REPLACE FUNCTION oauth_code_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := now();
    NEW.used_at := NULL;
    NEW.token_id := NULL;
    NEW.created_by := coalesce(nullif(current_setting('app.user_id', true), '')::uuid, NEW.created_by);
  ELSE
    NEW.workspace_id := OLD.workspace_id;
    NEW.created_by := OLD.created_by;
    NEW.grant_id := OLD.grant_id;
    NEW.code_sha256 := OLD.code_sha256;
    NEW.code_challenge := OLD.code_challenge;
    NEW.code_challenge_method := OLD.code_challenge_method;
    NEW.expires_at := OLD.expires_at;
    NEW.created_at := OLD.created_at;
    IF OLD.used_at IS NOT NULL THEN
      NEW.used_at := OLD.used_at;
    END IF;
    IF OLD.token_id IS NOT NULL THEN
      NEW.token_id := OLD.token_id;
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER oauth_codes_defaults
BEFORE INSERT OR UPDATE ON oauth_codes
FOR EACH ROW EXECUTE FUNCTION oauth_code_defaults();
--> statement-breakpoint
DROP FUNCTION resolve_api_token(text, text);
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
CREATE FUNCTION resolve_api_token(p_prefix text, p_hash text)
RETURNS TABLE (token_id uuid, workspace_id uuid, user_id uuid, audience text, scopes text[])
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.api_tokens%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.api_tokens t
  WHERE t.prefix = p_prefix AND t.token_hash = p_hash AND t.revoked_at IS NULL
    AND (t.expires_at IS NULL OR t.expires_at > now());
  IF NOT FOUND THEN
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
  IF hit.last_used_at IS NULL OR hit.last_used_at < now() - interval '1 minute' THEN
    UPDATE public.api_tokens SET last_used_at = now() WHERE id = hit.id;
  END IF;
  token_id := hit.id;
  workspace_id := hit.workspace_id;
  user_id := hit.created_by;
  audience := hit.audience;
  scopes := hit.scopes;
  RETURN NEXT;
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION consume_oauth_code(p_code_sha256 text)
RETURNS TABLE (code_id uuid, workspace_id uuid, user_id uuid, client_id text, client_name text, redirect_uri text, code_challenge text, resource text, scopes text[])
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.oauth_codes%ROWTYPE;
  granted public.oauth_grants%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.oauth_codes c WHERE c.code_sha256 = p_code_sha256 FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF hit.used_at IS NOT NULL THEN
    IF hit.token_id IS NOT NULL THEN
      UPDATE public.api_tokens SET revoked_at = now() WHERE id = hit.token_id AND revoked_at IS NULL;
    END IF;
    RETURN;
  END IF;
  UPDATE public.oauth_codes SET used_at = now() WHERE id = hit.id;
  IF hit.expires_at <= now() THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.members m
    WHERE m.workspace_id = hit.workspace_id
      AND m.user_id = hit.created_by
      AND m.role IN ('owner', 'admin')
  ) THEN
    RETURN;
  END IF;
  SELECT * INTO granted FROM public.oauth_grants g WHERE g.id = hit.grant_id;
  code_id := hit.id;
  workspace_id := hit.workspace_id;
  user_id := hit.created_by;
  client_id := granted.client_id;
  client_name := granted.client_name;
  redirect_uri := granted.redirect_uri;
  code_challenge := hit.code_challenge;
  resource := granted.resource;
  scopes := granted.scopes;
  RETURN NEXT;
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
ALTER FUNCTION oauth_code_defaults() OWNER TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
ALTER FUNCTION resolve_api_token(text, text) OWNER TO delegate_definer;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
ALTER FUNCTION consume_oauth_code(text) OWNER TO delegate_definer;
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
  oauth_code_defaults(),
  resolve_api_token(text, text),
  consume_oauth_code(text)
FROM PUBLIC;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  resolve_api_token(text, text),
  consume_oauth_code(text)
TO delegate_app;
--> statement-breakpoint
RESET ROLE;
