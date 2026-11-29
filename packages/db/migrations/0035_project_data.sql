CREATE TABLE "studio_project_services" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"tier" text NOT NULL,
	"kit_project_id" uuid,
	"code_project_id" uuid,
	"table_count" integer DEFAULT 0 NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"data_bytes" bigint DEFAULT 0 NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_project_services_project_workspace_unique" UNIQUE("project_id","workspace_id"),
	CONSTRAINT "studio_project_services_tier_known" CHECK ("tier" in ('kit', 'code')),
	CONSTRAINT "studio_project_services_tier_fields" CHECK (
		("tier" = 'kit' AND "kit_project_id" = "project_id" AND "code_project_id" IS NULL)
		OR ("tier" = 'code' AND "code_project_id" = "project_id" AND "kit_project_id" IS NULL)
	),
	CONSTRAINT "studio_project_services_table_quota" CHECK ("table_count" between 0 and 20),
	CONSTRAINT "studio_project_services_row_quota" CHECK ("row_count" between 0 and 10000),
	CONSTRAINT "studio_project_services_byte_quota" CHECK ("data_bytes" between 0 and 10485760)
);
--> statement-breakpoint
CREATE TABLE "studio_data_tables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"columns" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"public_read" boolean DEFAULT false NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_data_tables_project_name_unique" UNIQUE("project_id","name"),
	CONSTRAINT "studio_data_tables_identity_unique" UNIQUE("id","project_id","workspace_id"),
	CONSTRAINT "studio_data_tables_name_format" CHECK ("name" ~ '^[a-z][a-z0-9_]{0,47}$'),
	CONSTRAINT "studio_data_tables_columns_bounded" CHECK (jsonb_typeof("columns") = 'array' and jsonb_array_length("columns") <= 40 and octet_length("columns"::text) <= 32768),
	CONSTRAINT "studio_data_tables_counts_nonnegative" CHECK ("row_count" >= 0 and "bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "studio_data_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"table_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"data" jsonb NOT NULL,
	"bytes" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_data_rows_data_object" CHECK (jsonb_typeof("data") = 'object'),
	CONSTRAINT "studio_data_rows_bytes_bounded" CHECK ("bytes" between 0 and 131072)
);
--> statement-breakpoint
CREATE TABLE "studio_data_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "studio_data_keys_prefix_unique" UNIQUE("prefix"),
	CONSTRAINT "studio_data_keys_prefix_format" CHECK ("prefix" ~ '^dpd_[A-Za-z0-9_-]{8}$'),
	CONSTRAINT "studio_data_keys_hash_format" CHECK ("key_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_data_keys_name_length" CHECK (char_length("name") between 1 and 60)
);
--> statement-breakpoint
CREATE TABLE "studio_project_secrets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"ciphertext" text NOT NULL,
	"hint" text NOT NULL,
	"integration" text,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_project_secrets_project_name_unique" UNIQUE("project_id","name"),
	CONSTRAINT "studio_project_secrets_name_format" CHECK ("name" ~ '^[A-Z][A-Z0-9_]{1,63}$'),
	CONSTRAINT "studio_project_secrets_sealed" CHECK ("ciphertext" ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$' and char_length("ciphertext") <= 16384),
	CONSTRAINT "studio_project_secrets_hint_length" CHECK (char_length("hint") <= 16),
	CONSTRAINT "studio_project_secrets_integration_known" CHECK ("integration" IS NULL OR "integration" in ('stripe', 'resend', 'model', 'github', 'slack', 'discord', 'webhook', 'postgres'))
);
--> statement-breakpoint
CREATE TABLE "studio_project_integrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"env_names" text[] DEFAULT '{}'::text[] NOT NULL,
	"last_test_at" timestamp with time zone,
	"last_test_ok" boolean,
	"last_test_detail" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_project_integrations_project_kind_unique" UNIQUE("project_id","kind"),
	CONSTRAINT "studio_project_integrations_kind_known" CHECK ("kind" in ('stripe', 'resend', 'model', 'github', 'slack', 'discord', 'webhook', 'postgres')),
	CONSTRAINT "studio_project_integrations_settings_bounded" CHECK (jsonb_typeof("settings") = 'object' and octet_length("settings"::text) <= 4096),
	CONSTRAINT "studio_project_integrations_env_names_bounded" CHECK (cardinality("env_names") <= 8),
	CONSTRAINT "studio_project_integrations_detail_length" CHECK ("last_test_detail" IS NULL OR char_length("last_test_detail") <= 300)
);
--> statement-breakpoint
ALTER TABLE "studio_project_services" ADD CONSTRAINT "studio_project_services_kit_fk" FOREIGN KEY ("kit_project_id","workspace_id") REFERENCES "public"."studio_projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_project_services" ADD CONSTRAINT "studio_project_services_code_fk" FOREIGN KEY ("code_project_id","workspace_id") REFERENCES "public"."studio_code_projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_project_services" ADD CONSTRAINT "studio_project_services_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_data_tables" ADD CONSTRAINT "studio_data_tables_services_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_project_services"("project_id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_data_rows" ADD CONSTRAINT "studio_data_rows_table_fk" FOREIGN KEY ("table_id","project_id","workspace_id") REFERENCES "public"."studio_data_tables"("id","project_id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_data_keys" ADD CONSTRAINT "studio_data_keys_services_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_project_services"("project_id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_data_keys" ADD CONSTRAINT "studio_data_keys_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_project_secrets" ADD CONSTRAINT "studio_project_secrets_services_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_project_services"("project_id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_project_secrets" ADD CONSTRAINT "studio_project_secrets_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_project_integrations" ADD CONSTRAINT "studio_project_integrations_services_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_project_services"("project_id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "studio_project_services_workspace_idx" ON "studio_project_services" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "studio_project_services_kit_idx" ON "studio_project_services" USING btree ("kit_project_id");--> statement-breakpoint
CREATE INDEX "studio_project_services_code_idx" ON "studio_project_services" USING btree ("code_project_id");--> statement-breakpoint
CREATE INDEX "studio_data_rows_table_created_idx" ON "studio_data_rows" USING btree ("table_id","created_at");--> statement-breakpoint
CREATE INDEX "studio_data_rows_project_idx" ON "studio_data_rows" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "studio_data_keys_project_idx" ON "studio_data_keys" USING btree ("project_id");--> statement-breakpoint
ALTER TABLE "studio_project_services" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "studio_data_tables" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "studio_data_rows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "studio_data_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "studio_project_secrets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "studio_project_integrations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE studio_project_services FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE studio_data_tables FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE studio_data_rows FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE studio_data_keys FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE studio_project_secrets FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE studio_project_integrations FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "studio_project_services_select" ON "studio_project_services" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_project_services_insert" ON "studio_project_services" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator') and "created_by" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "studio_project_services_definer_select" ON "studio_project_services" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_project_services_definer_update" ON "studio_project_services" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "studio_data_tables_select" ON "studio_data_tables" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_data_tables_insert" ON "studio_data_tables" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_data_tables_update" ON "studio_data_tables" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_data_tables_delete" ON "studio_data_tables" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_data_tables_definer_select" ON "studio_data_tables" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_data_tables_definer_update" ON "studio_data_tables" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "studio_data_rows_select" ON "studio_data_rows" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_data_rows_insert" ON "studio_data_rows" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_data_rows_update" ON "studio_data_rows" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_data_rows_delete" ON "studio_data_rows" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_data_keys_select" ON "studio_data_keys" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_data_keys_insert" ON "studio_data_keys" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator') and "created_by" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "studio_data_keys_update" ON "studio_data_keys" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_data_keys_definer_select" ON "studio_data_keys" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_data_keys_definer_update" ON "studio_data_keys" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "studio_project_secrets_select" ON "studio_project_secrets" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_project_secrets_insert" ON "studio_project_secrets" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_project_secrets_update" ON "studio_project_secrets" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_project_secrets_delete" ON "studio_project_secrets" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_project_integrations_select" ON "studio_project_integrations" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_project_integrations_insert" ON "studio_project_integrations" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_project_integrations_update" ON "studio_project_integrations" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_project_integrations_delete" ON "studio_project_integrations" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
GRANT SELECT ON TABLE studio_project_services TO delegate_app;--> statement-breakpoint
GRANT INSERT (project_id, workspace_id, tier, kit_project_id, code_project_id, created_by) ON TABLE studio_project_services TO delegate_app;--> statement-breakpoint
GRANT SELECT ON TABLE studio_project_services TO delegate_definer;--> statement-breakpoint
GRANT UPDATE (table_count, row_count, data_bytes) ON TABLE studio_project_services TO delegate_definer;--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_data_tables TO delegate_app;--> statement-breakpoint
GRANT INSERT (id, project_id, workspace_id, name, columns, public_read) ON TABLE studio_data_tables TO delegate_app;--> statement-breakpoint
GRANT UPDATE (name, columns, public_read, updated_at) ON TABLE studio_data_tables TO delegate_app;--> statement-breakpoint
GRANT SELECT ON TABLE studio_data_tables TO delegate_definer;--> statement-breakpoint
GRANT UPDATE (row_count, bytes) ON TABLE studio_data_tables TO delegate_definer;--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_data_rows TO delegate_app;--> statement-breakpoint
GRANT INSERT (id, table_id, project_id, workspace_id, data) ON TABLE studio_data_rows TO delegate_app;--> statement-breakpoint
GRANT UPDATE (data, updated_at) ON TABLE studio_data_rows TO delegate_app;--> statement-breakpoint
GRANT SELECT (id, project_id, workspace_id, created_by, name, prefix, created_at, last_used_at, revoked_at) ON TABLE studio_data_keys TO delegate_app;--> statement-breakpoint
GRANT INSERT (id, project_id, workspace_id, created_by, name, prefix, key_hash) ON TABLE studio_data_keys TO delegate_app;--> statement-breakpoint
GRANT UPDATE (revoked_at) ON TABLE studio_data_keys TO delegate_app;--> statement-breakpoint
GRANT SELECT ON TABLE studio_data_keys TO delegate_definer;--> statement-breakpoint
GRANT UPDATE (last_used_at) ON TABLE studio_data_keys TO delegate_definer;--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_project_secrets TO delegate_app;--> statement-breakpoint
GRANT INSERT (id, project_id, workspace_id, name, ciphertext, hint, integration, created_by) ON TABLE studio_project_secrets TO delegate_app;--> statement-breakpoint
GRANT UPDATE (ciphertext, hint, integration, updated_at) ON TABLE studio_project_secrets TO delegate_app;--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_project_integrations TO delegate_app;--> statement-breakpoint
GRANT INSERT (id, project_id, workspace_id, kind, settings, env_names) ON TABLE studio_project_integrations TO delegate_app;--> statement-breakpoint
GRANT UPDATE (settings, env_names, last_test_at, last_test_ok, last_test_detail, updated_at) ON TABLE studio_project_integrations TO delegate_app;--> statement-breakpoint
GRANT SELECT (id, project_id, name, columns, public_read, created_at, updated_at) ON TABLE studio_data_tables TO delegate_public_reader;--> statement-breakpoint
GRANT SELECT (id, table_id, project_id, data, created_at, updated_at) ON TABLE studio_data_rows TO delegate_public_reader;--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_data_row_defaults()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.id := OLD.id;
    NEW.table_id := OLD.table_id;
    NEW.project_id := OLD.project_id;
    NEW.workspace_id := OLD.workspace_id;
    NEW.created_at := OLD.created_at;
  ELSE
    NEW.created_at := now();
  END IF;
  NEW.updated_at := now();
  NEW.bytes := octet_length(NEW.data::text);
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_data_rows_defaults
BEFORE INSERT OR UPDATE ON studio_data_rows
FOR EACH ROW EXECUTE FUNCTION studio_data_row_defaults();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_data_key_keep_revoked()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL THEN
    NEW.revoked_at := OLD.revoked_at;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_data_keys_keep_revoked
BEFORE UPDATE ON studio_data_keys
FOR EACH ROW EXECUTE FUNCTION studio_data_key_keep_revoked();
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_data_count_rows()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.studio_data_tables t
    SET row_count = t.row_count + d.n, bytes = t.bytes + d.b
    FROM (SELECT r.table_id, count(*)::integer AS n, coalesce(sum(r.bytes), 0)::bigint AS b FROM new_rows r GROUP BY r.table_id) d
    WHERE t.id = d.table_id;
    UPDATE public.studio_project_services s
    SET row_count = s.row_count + d.n, data_bytes = s.data_bytes + d.b
    FROM (SELECT r.project_id, count(*)::integer AS n, coalesce(sum(r.bytes), 0)::bigint AS b FROM new_rows r GROUP BY r.project_id) d
    WHERE s.project_id = d.project_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.studio_data_tables t
    SET row_count = greatest(t.row_count - d.n, 0), bytes = greatest(t.bytes - d.b, 0)
    FROM (SELECT r.table_id, count(*)::integer AS n, coalesce(sum(r.bytes), 0)::bigint AS b FROM old_rows r GROUP BY r.table_id) d
    WHERE t.id = d.table_id;
    UPDATE public.studio_project_services s
    SET row_count = greatest(s.row_count - d.n, 0), data_bytes = greatest(s.data_bytes - d.b, 0)
    FROM (SELECT r.project_id, count(*)::integer AS n, coalesce(sum(r.bytes), 0)::bigint AS b FROM old_rows r GROUP BY r.project_id) d
    WHERE s.project_id = d.project_id;
  ELSE
    UPDATE public.studio_data_tables t
    SET bytes = greatest(t.bytes + d.b, 0)
    FROM (
      SELECT n.table_id, sum(n.bytes - o.bytes)::bigint AS b
      FROM new_rows n JOIN old_rows o ON o.id = n.id GROUP BY n.table_id
    ) d
    WHERE t.id = d.table_id AND d.b <> 0;
    UPDATE public.studio_project_services s
    SET data_bytes = greatest(s.data_bytes + d.b, 0)
    FROM (
      SELECT n.project_id, sum(n.bytes - o.bytes)::bigint AS b
      FROM new_rows n JOIN old_rows o ON o.id = n.id GROUP BY n.project_id
    ) d
    WHERE s.project_id = d.project_id AND d.b <> 0;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_data_count_tables()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.studio_project_services s
    SET table_count = s.table_count + d.n
    FROM (SELECT t.project_id, count(*)::integer AS n FROM new_tables t GROUP BY t.project_id) d
    WHERE s.project_id = d.project_id;
  ELSE
    UPDATE public.studio_project_services s
    SET table_count = greatest(s.table_count - d.n, 0)
    FROM (SELECT t.project_id, count(*)::integer AS n FROM old_tables t GROUP BY t.project_id) d
    WHERE s.project_id = d.project_id;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_data_storage_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF pg_database_size(current_database()) >= 450887680 THEN
    RAISE EXCEPTION 'project storage is full: the database is at its ceiling' USING ERRCODE = '53100';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_data_project_open(p_project_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.studio_project_services s
    LEFT JOIN public.studio_projects k ON k.id = s.kit_project_id
    LEFT JOIN public.studio_code_projects c ON c.id = s.code_project_id
    WHERE s.project_id = p_project_id
      AND (
        (s.tier = 'kit' AND k.status = 'active' AND (k.expires_at IS NULL OR k.expires_at > now()))
        OR (s.tier = 'code' AND c.status = 'active' AND (c.expires_at IS NULL OR c.expires_at > now()))
      )
  );
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_data_origins(p_project_id uuid)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NOT public.studio_data_project_open(p_project_id) THEN
    RETURN ARRAY[]::text[];
  END IF;
  RETURN coalesce((
    SELECT array_agg(DISTINCT o.origin ORDER BY o.origin)
    FROM (
      SELECT unnest(e.origins) AS origin FROM public.studio_embeds e
      WHERE e.project_id = p_project_id AND e.status = 'active'
      UNION
      SELECT substring(e.deployment_url FROM '^https://[^/]+') FROM public.studio_embeds e
      WHERE e.project_id = p_project_id AND e.status = 'active' AND e.deployment_url IS NOT NULL
    ) o
    WHERE o.origin IS NOT NULL
  ), ARRAY[]::text[]);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_studio_data_key(p_prefix text, p_hash text)
RETURNS TABLE (key_id uuid, project_id uuid, workspace_id uuid, user_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.studio_data_keys%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.studio_data_keys k
  WHERE k.prefix = p_prefix AND k.key_hash = p_hash AND k.revoked_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF NOT public.studio_data_project_open(hit.project_id) THEN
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
    UPDATE public.studio_data_keys SET last_used_at = now() WHERE id = hit.id;
  END IF;
  key_id := hit.id;
  project_id := hit.project_id;
  workspace_id := hit.workspace_id;
  user_id := hit.created_by;
  RETURN NEXT;
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
CREATE TRIGGER studio_data_rows_count_insert
AFTER INSERT ON studio_data_rows
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION studio_data_count_rows();
--> statement-breakpoint
CREATE TRIGGER studio_data_rows_count_update
AFTER UPDATE ON studio_data_rows
REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
FOR EACH STATEMENT EXECUTE FUNCTION studio_data_count_rows();
--> statement-breakpoint
CREATE TRIGGER studio_data_rows_count_delete
AFTER DELETE ON studio_data_rows
REFERENCING OLD TABLE AS old_rows
FOR EACH STATEMENT EXECUTE FUNCTION studio_data_count_rows();
--> statement-breakpoint
CREATE TRIGGER studio_data_rows_storage_guard
BEFORE INSERT OR UPDATE ON studio_data_rows
FOR EACH STATEMENT EXECUTE FUNCTION studio_data_storage_guard();
--> statement-breakpoint
CREATE TRIGGER studio_data_tables_count_insert
AFTER INSERT ON studio_data_tables
REFERENCING NEW TABLE AS new_tables
FOR EACH STATEMENT EXECUTE FUNCTION studio_data_count_tables();
--> statement-breakpoint
CREATE TRIGGER studio_data_tables_count_delete
AFTER DELETE ON studio_data_tables
REFERENCING OLD TABLE AS old_tables
FOR EACH STATEMENT EXECUTE FUNCTION studio_data_count_tables();
--> statement-breakpoint
CREATE POLICY "studio_data_tables_public_select" ON "studio_data_tables" AS PERMISSIVE FOR SELECT TO "delegate_public_reader" USING ("public_read" AND studio_data_project_open("project_id"));--> statement-breakpoint
CREATE POLICY "studio_data_rows_public_select" ON "studio_data_rows" AS PERMISSIVE FOR SELECT TO "delegate_public_reader" USING (EXISTS (SELECT 1 FROM studio_data_tables t WHERE t.id = "studio_data_rows"."table_id" AND t.public_read));--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  studio_data_count_rows(),
  studio_data_count_tables(),
  studio_data_storage_guard(),
  studio_data_project_open(uuid),
  studio_data_origins(uuid),
  resolve_studio_data_key(text, text)
FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_studio_data_key(text, text), studio_data_origins(uuid) TO delegate_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION studio_data_project_open(uuid) TO delegate_app, delegate_public_reader;
--> statement-breakpoint
RESET ROLE;
