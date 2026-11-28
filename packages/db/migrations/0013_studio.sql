CREATE TABLE "studio_ai_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"origins" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "studio_ai_keys_prefix_unique" UNIQUE("prefix"),
	CONSTRAINT "studio_ai_keys_prefix_format" CHECK ("studio_ai_keys"."prefix" ~ '^dpk_[A-Za-z0-9_-]{8}$'),
	CONSTRAINT "studio_ai_keys_hash_format" CHECK ("studio_ai_keys"."key_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_ai_keys_origins_bounded" CHECK (jsonb_typeof("studio_ai_keys"."origins") = 'array' and jsonb_array_length("studio_ai_keys"."origins") between 1 and 3)
);
--> statement-breakpoint
ALTER TABLE "studio_ai_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "studio_blobs" (
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"media_type" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_blobs_pk" PRIMARY KEY("project_id","sha256"),
	CONSTRAINT "studio_blobs_hash_format" CHECK ("studio_blobs"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_blobs_size_bounded" CHECK ("studio_blobs"."size" = octet_length("studio_blobs"."bytes") and "studio_blobs"."size" between 1 and 262144),
	CONSTRAINT "studio_blobs_media_type_length" CHECK (char_length("studio_blobs"."media_type") between 3 and 80)
);
--> statement-breakpoint
ALTER TABLE "studio_blobs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "studio_denied_identities" (
	"github_user_id" bigint PRIMARY KEY NOT NULL,
	"github_login" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_denied_identities_reason_length" CHECK (char_length("studio_denied_identities"."reason") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "studio_denied_identities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "studio_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"name" text NOT NULL,
	"archetype" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"head_version_id" uuid,
	"active_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "studio_projects_id_workspace_unique" UNIQUE("id","workspace_id"),
	CONSTRAINT "studio_projects_name_length" CHECK (char_length("studio_projects"."name") between 1 and 80),
	CONSTRAINT "studio_projects_archetype_known" CHECK ("studio_projects"."archetype" in ('landing', 'business', 'portfolio', 'docs', 'dashboard', 'tracker', 'directory', 'intake')),
	CONSTRAINT "studio_projects_status_known" CHECK ("studio_projects"."status" in ('active', 'archived'))
);
--> statement-breakpoint
ALTER TABLE "studio_projects" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "studio_publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"status" text DEFAULT 'live' NOT NULL,
	"spec_hash" text NOT NULL,
	"output_hash" text NOT NULL,
	"kit_version" text NOT NULL,
	"run_id" uuid NOT NULL,
	"published_by" uuid,
	"github_user_id" bigint NOT NULL,
	"github_login" text NOT NULL,
	"reports" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"suspended_reason" text,
	CONSTRAINT "studio_publications_slug_unique" UNIQUE("slug"),
	CONSTRAINT "studio_publications_run_unique" UNIQUE("run_id"),
	CONSTRAINT "studio_publications_kit_version_format" CHECK ("studio_publications"."kit_version" ~ '^[0-9]{1,4}(\.[0-9]{1,4}){2}$'),
	CONSTRAINT "studio_publications_slug_format" CHECK ("studio_publications"."slug" ~ '^[A-Za-z0-9_-]{22}$'),
	CONSTRAINT "studio_publications_status_known" CHECK ("studio_publications"."status" in ('live', 'suspended', 'revoked', 'expired')),
	CONSTRAINT "studio_publications_hash_format" CHECK ("studio_publications"."spec_hash" ~ '^[0-9a-f]{64}$' and "studio_publications"."output_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_publications_reports_nonnegative" CHECK ("studio_publications"."reports" >= 0),
	CONSTRAINT "studio_publications_expiry_after_creation" CHECK ("studio_publications"."expires_at" > "studio_publications"."created_at")
);
--> statement-breakpoint
ALTER TABLE "studio_publications" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "studio_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"publication_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"reporter_hash" text NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_reports_publication_reporter_unique" UNIQUE("publication_id","reporter_hash"),
	CONSTRAINT "studio_reports_reporter_format" CHECK ("studio_reports"."reporter_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_reports_reason_known" CHECK ("studio_reports"."reason" in ('phishing', 'scam', 'malware', 'impersonation', 'illegal', 'other')),
	CONSTRAINT "studio_reports_note_length" CHECK ("studio_reports"."note" is null or char_length("studio_reports"."note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "studio_reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "studio_totals" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"bytes" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "studio_totals_single_row" CHECK ("studio_totals"."id"),
	CONSTRAINT "studio_totals_bytes_nonnegative" CHECK ("studio_totals"."bytes" >= 0)
);
--> statement-breakpoint
ALTER TABLE "studio_totals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "studio_usage" (
	"scope" text NOT NULL,
	"subject" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"used" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "studio_usage_pk" PRIMARY KEY("scope","subject","window_start"),
	CONSTRAINT "studio_usage_expiry_after_window" CHECK ("studio_usage"."expires_at" > "studio_usage"."window_start"),
	CONSTRAINT "studio_usage_scope_format" CHECK ("studio_usage"."scope" ~ '^[a-z][a-z0-9.-]{0,63}$'),
	CONSTRAINT "studio_usage_subject_length" CHECK (char_length("studio_usage"."subject") between 1 and 200),
	CONSTRAINT "studio_usage_used_nonnegative" CHECK ("studio_usage"."used" >= 0)
);
--> statement-breakpoint
ALTER TABLE "studio_usage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "studio_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"parent_version_id" uuid,
	"run_id" uuid NOT NULL,
	"label" text NOT NULL,
	"spec" jsonb NOT NULL,
	"spec_hash" text NOT NULL,
	"output_hash" text NOT NULL,
	"kit_version" text NOT NULL,
	"mode" text NOT NULL,
	"status" text NOT NULL,
	"blocks" jsonb NOT NULL,
	"checks" jsonb,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_versions_id_project_unique" UNIQUE("id","project_id"),
	CONSTRAINT "studio_versions_project_number_unique" UNIQUE("project_id","number"),
	CONSTRAINT "studio_versions_number_nonnegative" CHECK ("studio_versions"."number" >= 0),
	CONSTRAINT "studio_versions_label_length" CHECK (char_length("studio_versions"."label") between 1 and 120),
	CONSTRAINT "studio_versions_hash_format" CHECK ("studio_versions"."spec_hash" ~ '^[0-9a-f]{64}$' and "studio_versions"."output_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_versions_kit_version_format" CHECK ("studio_versions"."kit_version" ~ '^[0-9]{1,4}(\.[0-9]{1,4}){2}$'),
	CONSTRAINT "studio_versions_mode_known" CHECK ("studio_versions"."mode" in ('model', 'mixed', 'fallback', 'user')),
	CONSTRAINT "studio_versions_status_known" CHECK ("studio_versions"."status" in ('scaffold', 'checked', 'partial')),
	CONSTRAINT "studio_versions_spec_is_bounded_object" CHECK (jsonb_typeof("studio_versions"."spec") = 'object' and octet_length("studio_versions"."spec"::text) <= 131072),
	CONSTRAINT "studio_versions_spec_belongs_to_project" CHECK ("studio_versions"."spec"->>'projectId' = "studio_versions"."project_id"::text)
);
--> statement-breakpoint
ALTER TABLE "studio_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "run_events" DROP CONSTRAINT "run_events_type_known";--> statement-breakpoint
ALTER TABLE "studio_ai_keys" ADD CONSTRAINT "studio_ai_keys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_ai_keys" ADD CONSTRAINT "studio_ai_keys_project_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_blobs" ADD CONSTRAINT "studio_blobs_project_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_projects" ADD CONSTRAINT "studio_projects_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_projects" ADD CONSTRAINT "studio_projects_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_publications" ADD CONSTRAINT "studio_publications_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_publications" ADD CONSTRAINT "studio_publications_project_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_publications" ADD CONSTRAINT "studio_publications_version_fk" FOREIGN KEY ("version_id","project_id") REFERENCES "public"."studio_versions"("id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_reports" ADD CONSTRAINT "studio_reports_publication_id_studio_publications_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."studio_publications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_versions" ADD CONSTRAINT "studio_versions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_versions" ADD CONSTRAINT "studio_versions_project_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_versions" ADD CONSTRAINT "studio_versions_run_fk" FOREIGN KEY ("run_id","workspace_id") REFERENCES "public"."runs"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "studio_ai_keys_project_idx" ON "studio_ai_keys" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "studio_projects_workspace_updated_idx" ON "studio_projects" USING btree ("workspace_id","updated_at");--> statement-breakpoint
CREATE INDEX "studio_projects_expires_idx" ON "studio_projects" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "studio_publications_workspace_status_idx" ON "studio_publications" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "studio_publications_github_user_idx" ON "studio_publications" USING btree ("github_user_id","created_at");--> statement-breakpoint
CREATE INDEX "studio_usage_expires_idx" ON "studio_usage" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "studio_versions_run_idx" ON "studio_versions" USING btree ("run_id");--> statement-breakpoint
ALTER TABLE "run_events" ADD CONSTRAINT "run_events_type_known" CHECK ("run_events"."type" ~ '^[a-z][a-z0-9_]{0,31}(\.[a-z][a-z0-9_]{0,31}){1,3}$');--> statement-breakpoint
CREATE POLICY "studio_ai_keys_select" ON "studio_ai_keys" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("studio_ai_keys"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_ai_keys_insert" ON "studio_ai_keys" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("studio_ai_keys"."workspace_id") in ('owner', 'admin', 'operator') and "studio_ai_keys"."created_by" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "studio_ai_keys_update" ON "studio_ai_keys" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("studio_ai_keys"."workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("studio_ai_keys"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_ai_keys_definer_select" ON "studio_ai_keys" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_blobs_select" ON "studio_blobs" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("studio_blobs"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_blobs_insert" ON "studio_blobs" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("studio_blobs"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_blobs_definer_select" ON "studio_blobs" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_denied_identities_definer_select" ON "studio_denied_identities" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_denied_identities_definer_insert" ON "studio_denied_identities" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "studio_denied_identities_definer_delete" ON "studio_denied_identities" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_projects_select" ON "studio_projects" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("studio_projects"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_projects_insert" ON "studio_projects" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("studio_projects"."workspace_id") in ('owner', 'admin', 'operator') and "studio_projects"."created_by" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "studio_projects_update" ON "studio_projects" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("studio_projects"."workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("studio_projects"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_projects_definer_select" ON "studio_projects" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_projects_definer_update" ON "studio_projects" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "studio_projects_definer_delete" ON "studio_projects" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_publications_select" ON "studio_publications" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("studio_publications"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_publications_definer_select" ON "studio_publications" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_publications_definer_insert" ON "studio_publications" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "studio_publications_definer_update" ON "studio_publications" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "studio_reports_select" ON "studio_reports" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("studio_reports"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_reports_definer_select" ON "studio_reports" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_reports_definer_insert" ON "studio_reports" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "studio_reports_definer_delete" ON "studio_reports" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_totals_definer_select" ON "studio_totals" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_totals_definer_insert" ON "studio_totals" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "studio_totals_definer_update" ON "studio_totals" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "studio_usage_definer_select" ON "studio_usage" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_usage_definer_insert" ON "studio_usage" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "studio_usage_definer_update" ON "studio_usage" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "studio_usage_definer_delete" ON "studio_usage" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_versions_select" ON "studio_versions" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("studio_versions"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_versions_insert" ON "studio_versions" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("studio_versions"."workspace_id") in ('owner', 'admin', 'operator') and "studio_versions"."created_by" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "studio_versions_definer_select" ON "studio_versions" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
ALTER TABLE studio_projects FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_versions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_blobs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_publications FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_reports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_ai_keys FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_usage FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_denied_identities FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_totals FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE studio_projects TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (name, archetype, status, active_run_id, updated_at) ON TABLE studio_projects TO delegate_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE studio_versions, studio_blobs TO delegate_app;
--> statement-breakpoint
GRANT SELECT ON TABLE studio_publications TO delegate_app;
--> statement-breakpoint
GRANT SELECT (id, publication_id, workspace_id, reason, created_at) ON TABLE studio_reports TO delegate_app;
--> statement-breakpoint
GRANT SELECT (id, project_id, workspace_id, created_by, prefix, origins, created_at, expires_at, revoked_at) ON TABLE studio_ai_keys TO delegate_app;
--> statement-breakpoint
GRANT INSERT ON TABLE studio_ai_keys TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (revoked_at) ON TABLE studio_ai_keys TO delegate_app;
--> statement-breakpoint
GRANT SELECT ON TABLE studio_versions, studio_blobs, studio_ai_keys TO delegate_definer;
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_projects TO delegate_definer;
--> statement-breakpoint
GRANT UPDATE (head_version_id, name, archetype, updated_at, expires_at) ON TABLE studio_projects TO delegate_definer;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE studio_publications, studio_reports TO delegate_definer;
--> statement-breakpoint
GRANT DELETE ON TABLE studio_reports TO delegate_definer;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON TABLE studio_denied_identities TO delegate_definer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE studio_totals TO delegate_definer;
--> statement-breakpoint
GRANT SELECT ON TABLE approvals, runs TO delegate_definer;
--> statement-breakpoint
GRANT UPDATE (status, reports, suspended_reason) ON TABLE studio_publications TO delegate_definer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE studio_usage TO delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_workspace_tier(p_workspace_id uuid)
RETURNS TABLE (is_demo boolean, retention_days integer, github_user_id bigint, github_login text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  SELECT w.is_demo, w.retention_days, gi.github_user_id, gi.github_login
  FROM public.workspaces w
  LEFT JOIN LATERAL (
    SELECT i.github_user_id, i.github_login
    FROM public.github_installations i
    WHERE i.workspace_id = w.id AND i.github_user_id IS NOT NULL AND i.github_login IS NOT NULL
    ORDER BY i.created_at
    LIMIT 1
  ) gi ON true
  WHERE w.id = p_workspace_id;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_project_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  tier record;
  allowed integer;
  active integer;
BEGIN
  SELECT * INTO tier FROM public.studio_workspace_tier(NEW.workspace_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'workspace % does not exist', NEW.workspace_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('studio_projects:' || NEW.workspace_id::text, 0));
  allowed := CASE
    WHEN NOT tier.is_demo THEN 50
    WHEN tier.github_user_id IS NOT NULL THEN 10
    ELSE 3
  END;
  SELECT count(*) INTO active
  FROM public.studio_projects p
  WHERE p.workspace_id = NEW.workspace_id AND p.status = 'active';
  IF active >= allowed THEN
    RAISE EXCEPTION 'studio project limit reached: % of %', active, allowed
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.head_version_id := NULL;
  NEW.created_at := now();
  NEW.updated_at := now();
  NEW.expires_at := CASE
    WHEN tier.is_demo THEN now() + make_interval(days => tier.retention_days)
    ELSE NULL
  END;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_projects_defaults
BEFORE INSERT ON studio_projects
FOR EACH ROW EXECUTE FUNCTION studio_project_defaults();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_storage_bytes()
RETURNS bigint
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN coalesce((SELECT t.bytes FROM public.studio_totals t WHERE t.id), 0);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_count_bytes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  delta bigint;
BEGIN
  IF TG_TABLE_NAME = 'studio_versions' THEN
    delta := CASE WHEN TG_OP = 'INSERT' THEN octet_length(NEW.spec::text) ELSE -octet_length(OLD.spec::text) END;
  ELSE
    delta := CASE WHEN TG_OP = 'INSERT' THEN NEW.size ELSE -OLD.size END;
  END IF;
  INSERT INTO public.studio_totals AS t (id, bytes) VALUES (true, greatest(delta, 0))
  ON CONFLICT (id) DO UPDATE SET bytes = greatest(t.bytes + delta, 0);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_versions_count_bytes
AFTER INSERT OR DELETE ON studio_versions
FOR EACH ROW EXECUTE FUNCTION studio_count_bytes();
--> statement-breakpoint
CREATE TRIGGER studio_blobs_count_bytes
AFTER INSERT OR DELETE ON studio_blobs
FOR EACH ROW EXECUTE FUNCTION studio_count_bytes();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_require_storage(p_anonymous boolean, p_bytes integer)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  budget constant bigint := 157286400;
  ceiling constant bigint := 450887680;
  stored bigint := public.studio_storage_bytes();
  allowed bigint := budget;
  today record;
BEGIN
  IF p_anonymous THEN
    allowed := budget * 9 / 10;
  END IF;
  IF stored + p_bytes > allowed THEN
    RAISE EXCEPTION 'studio storage is full: % of % bytes', stored, budget USING ERRCODE = '53100';
  END IF;
  IF pg_database_size(current_database()) >= ceiling THEN
    RAISE EXCEPTION 'studio storage is full: the database is at its ceiling' USING ERRCODE = '53100';
  END IF;
  IF p_anonymous THEN
    SELECT * INTO today FROM public.take_studio_quota(
      'storage.guests.day', 'all', 86400, 40960, greatest(1, ceil(p_bytes / 1024.0)::integer)
    );
    IF NOT today.allowed THEN
      RAISE EXCEPTION 'studio storage is full today: guests have used their daily allowance'
        USING ERRCODE = '53100';
    END IF;
  END IF;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_blob_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  project public.studio_projects%ROWTYPE;
  tier record;
  held integer;
BEGIN
  SELECT * INTO project FROM public.studio_projects p
  WHERE p.id = NEW.project_id AND p.workspace_id = NEW.workspace_id
  FOR UPDATE;
  IF NOT FOUND OR project.status <> 'active'
     OR (project.expires_at IS NOT NULL AND project.expires_at <= now()) THEN
    RAISE EXCEPTION 'studio project % is not open for new data', NEW.project_id
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO held FROM public.studio_blobs b WHERE b.project_id = NEW.project_id;
  IF held >= 6 THEN
    RAISE EXCEPTION 'studio dataset limit reached: 6 stored tables per project'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO tier FROM public.studio_workspace_tier(NEW.workspace_id);
  IF tier.is_demo THEN
    PERFORM public.studio_require_storage(tier.github_user_id IS NULL, NEW.size);
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_blobs_guard
BEFORE INSERT ON studio_blobs
FOR EACH ROW EXECUTE FUNCTION studio_blob_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_version_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  project public.studio_projects%ROWTYPE;
  parent public.studio_versions%ROWTYPE;
  tier record;
  allowed integer;
  latest integer;
  spec_bytes integer := octet_length(NEW.spec::text);
BEGIN
  SELECT * INTO project FROM public.studio_projects p
  WHERE p.id = NEW.project_id AND p.workspace_id = NEW.workspace_id
  FOR UPDATE;
  IF NOT FOUND OR project.status <> 'active'
     OR (project.expires_at IS NOT NULL AND project.expires_at <= now()) THEN
    RAISE EXCEPTION 'studio project % is not open for new versions', NEW.project_id
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.runs r
    WHERE r.id = NEW.run_id AND r.workspace_id = NEW.workspace_id AND r.mission = 'studio'
  ) THEN
    RAISE EXCEPTION 'a studio version must come from a studio run in the same workspace'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO tier FROM public.studio_workspace_tier(NEW.workspace_id);
  allowed := CASE WHEN tier.is_demo AND tier.github_user_id IS NULL THEN 20 ELSE 40 END;
  SELECT max(v.number) INTO latest FROM public.studio_versions v WHERE v.project_id = NEW.project_id;
  IF coalesce(latest, -1) + 1 >= allowed THEN
    RAISE EXCEPTION 'studio version limit reached: % per project', allowed
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.number <> coalesce(latest, -1) + 1 THEN
    RAISE EXCEPTION 'studio project % is at version %, not %', NEW.project_id, coalesce(latest, -1), NEW.number - 1
      USING ERRCODE = '40001';
  END IF;
  IF NEW.parent_version_id IS NOT NULL THEN
    SELECT * INTO parent FROM public.studio_versions v
    WHERE v.id = NEW.parent_version_id AND v.project_id = NEW.project_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'the parent version belongs to another project' USING ERRCODE = 'check_violation';
    END IF;
    IF parent.status <> 'scaffold' AND parent.spec_hash = NEW.spec_hash
       AND parent.kit_version = NEW.kit_version THEN
      RAISE EXCEPTION 'studio version is unchanged: it equals its parent' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF tier.is_demo AND tier.github_user_id IS NULL AND spec_bytes > 49152 THEN
    RAISE EXCEPTION 'studio spec is too large for a guest project: % bytes', spec_bytes
      USING ERRCODE = 'check_violation';
  END IF;
  IF tier.is_demo THEN
    PERFORM public.studio_require_storage(tier.github_user_id IS NULL, spec_bytes);
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_versions_guard
BEFORE INSERT ON studio_versions
FOR EACH ROW EXECUTE FUNCTION studio_version_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_version_becomes_head()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.studio_projects p
  SET head_version_id = NEW.id,
      updated_at = now(),
      name = left(coalesce(nullif(btrim(NEW.spec->>'name'), ''), p.name), 80),
      archetype = CASE
        WHEN NEW.spec->>'archetype' IN ('landing', 'business', 'portfolio', 'docs', 'dashboard', 'tracker', 'directory', 'intake')
          THEN NEW.spec->>'archetype'
        ELSE p.archetype
      END
  WHERE p.id = NEW.project_id;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_versions_become_head
AFTER INSERT ON studio_versions
FOR EACH ROW EXECUTE FUNCTION studio_version_becomes_head();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_keep_ai_key_revoked()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at THEN
    RAISE EXCEPTION 'studio AI key % is revoked and cannot be restored', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_ai_keys_keep_revoked
BEFORE UPDATE ON studio_ai_keys
FOR EACH ROW EXECUTE FUNCTION studio_keep_ai_key_revoked();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION publish_studio_version(
  p_project_id uuid,
  p_version_id uuid,
  p_run_id uuid,
  p_spec_hash text,
  p_output_hash text,
  p_kit_version text,
  p_slug text,
  p_expires_at timestamptz
)
RETURNS SETOF studio_publications
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  caller uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  project public.studio_projects%ROWTYPE;
  tier record;
  live integer;
  expiry timestamptz;
  created public.studio_publications%ROWTYPE;
BEGIN
  SELECT * INTO project FROM public.studio_projects p WHERE p.id = p_project_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'studio project not found' USING ERRCODE = '42501';
  END IF;
  IF coalesce(public.app_workspace_role(project.workspace_id), '') NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'studio project not found' USING ERRCODE = '42501';
  END IF;
  IF project.status <> 'active' OR (project.expires_at IS NOT NULL AND project.expires_at <= now()) THEN
    RAISE EXCEPTION 'the project is archived or expired' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO tier FROM public.studio_workspace_tier(project.workspace_id);
  IF tier.github_user_id IS NULL THEN
    RAISE EXCEPTION 'publishing needs a connected GitHub account' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('studio_publisher:' || tier.github_user_id::text, 0));
  IF EXISTS (SELECT 1 FROM public.studio_denied_identities d WHERE d.github_user_id = tier.github_user_id) THEN
    RAISE EXCEPTION 'this GitHub account may not publish: an earlier page was taken down'
      USING ERRCODE = '42501';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.studio_publications s
    WHERE s.status = 'suspended' AND (s.project_id = p_project_id OR s.spec_hash = p_spec_hash)
  ) THEN
    RAISE EXCEPTION 'a page of this project was taken down, so it cannot be published again'
      USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.studio_versions v
    WHERE v.id = p_version_id AND v.project_id = p_project_id
      AND v.spec_hash = p_spec_hash
      AND (v.kit_version <> p_kit_version OR v.output_hash = p_output_hash)
      AND v.status <> 'scaffold'
  ) THEN
    RAISE EXCEPTION 'the version does not match the approved hashes' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.runs r
    WHERE r.id = p_run_id AND r.workspace_id = project.workspace_id AND r.mission = 'studio-ship'
      AND r.parent_run_id IS NULL AND r.forked_from_seq IS NULL
  ) OR NOT EXISTS (
    SELECT 1 FROM public.approvals a
    WHERE a.run_id = p_run_id
      AND a.status = 'approved'
      AND a.resolved_by IS NOT NULL
      AND a.action->>'kind' = 'studio-ship'
      AND a.action->>'specHash' = p_spec_hash
      AND a.action->>'outputHash' = p_output_hash
  ) OR NOT EXISTS (
    SELECT 1 FROM public.run_events e
    WHERE e.run_id = p_run_id
      AND e.type = 'studio.ship.decided'
      AND e.payload->>'decision' = 'approved'
      AND e.payload->>'specHash' = p_spec_hash
      AND e.payload->'decidedBy'->>'type' IN ('member', 'guest')
  ) OR NOT EXISTS (
    SELECT 1 FROM public.run_events e
    WHERE e.run_id = p_run_id
      AND e.type = 'studio.ship.requested'
      AND e.payload->>'target' = 'share'
      AND e.payload->>'versionId' = p_version_id::text
      AND e.payload->>'specHash' = p_spec_hash
      AND e.payload->>'outputHash' = p_output_hash
      AND e.payload->>'kitVersion' = p_kit_version
  ) THEN
    RAISE EXCEPTION 'publishing needs a human approval of these exact bytes in a studio-ship run'
      USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.studio_publications s WHERE s.run_id = p_run_id) THEN
    RAISE EXCEPTION 'this approval was already used' USING ERRCODE = 'unique_violation';
  END IF;
  SELECT count(*) INTO live FROM public.studio_publications s
  WHERE s.workspace_id = project.workspace_id AND s.status = 'live' AND s.expires_at > now();
  IF live >= 3 THEN
    RAISE EXCEPTION 'studio publication limit reached: 3 live links per workspace'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO live FROM public.studio_publications s
  WHERE s.github_user_id = tier.github_user_id AND s.status = 'live' AND s.expires_at > now();
  IF live >= 3 THEN
    RAISE EXCEPTION 'studio publication limit reached: 3 live links per GitHub account'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO live FROM public.studio_publications s
  WHERE (s.github_user_id = tier.github_user_id OR s.workspace_id = project.workspace_id)
    AND s.created_at > now() - interval '1 day';
  IF live >= 6 THEN
    RAISE EXCEPTION 'studio publication limit reached: 6 links a day'
      USING ERRCODE = 'check_violation';
  END IF;
  expiry := least(p_expires_at, now() + interval '30 days', coalesce(project.expires_at, 'infinity'));
  IF expiry IS NULL OR expiry <= now() + interval '1 minute' THEN
    RAISE EXCEPTION 'the expiry must be in the future' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.studio_publications (
    project_id, workspace_id, version_id, slug, status, spec_hash, output_hash, kit_version, run_id,
    published_by, github_user_id, github_login, expires_at
  )
  VALUES (
    p_project_id, project.workspace_id, p_version_id, p_slug, 'live', p_spec_hash, p_output_hash, p_kit_version, p_run_id,
    caller, tier.github_user_id, tier.github_login, expiry
  )
  RETURNING * INTO created;
  RETURN NEXT created;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION revoke_studio_publication(p_publication_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.studio_publications%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.studio_publications s WHERE s.id = p_publication_id FOR UPDATE;
  IF NOT FOUND
     OR coalesce(public.app_workspace_role(hit.workspace_id), '') NOT IN ('owner', 'admin', 'operator') THEN
    RETURN false;
  END IF;
  IF hit.status NOT IN ('live', 'suspended') THEN
    RETURN false;
  END IF;
  UPDATE public.studio_publications SET status = 'revoked' WHERE id = hit.id;
  RETURN true;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION takedown_studio_publication(
  p_slug text,
  p_reason text,
  p_deny_author boolean DEFAULT true
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.studio_publications%ROWTYPE;
  why text := left(coalesce(nullif(btrim(p_reason), ''), 'Taken down by the operator'), 200);
BEGIN
  SELECT * INTO hit FROM public.studio_publications s
  WHERE s.slug = p_slug AND s.status IN ('live', 'suspended')
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE public.studio_publications SET status = 'suspended', suspended_reason = why WHERE id = hit.id;
  IF p_deny_author THEN
    INSERT INTO public.studio_denied_identities (github_user_id, github_login, reason)
    VALUES (hit.github_user_id, hit.github_login, why)
    ON CONFLICT (github_user_id) DO NOTHING;
    UPDATE public.studio_publications
    SET status = 'suspended', suspended_reason = why
    WHERE github_user_id = hit.github_user_id AND status = 'live';
  END IF;
  RETURN true;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION restore_studio_publication(p_slug text, p_allow_author boolean DEFAULT false)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.studio_publications%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.studio_publications s
  WHERE s.slug = p_slug AND s.status = 'suspended' AND s.expires_at > now()
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  DELETE FROM public.studio_reports r WHERE r.publication_id = hit.id;
  UPDATE public.studio_publications
  SET status = 'live', reports = 0, suspended_reason = NULL
  WHERE id = hit.id;
  IF p_allow_author THEN
    DELETE FROM public.studio_denied_identities d WHERE d.github_user_id = hit.github_user_id;
  END IF;
  RETURN true;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_studio_publication(p_slug text)
RETURNS TABLE (
  publication_id uuid,
  project_id uuid,
  version_id uuid,
  workspace_id uuid,
  spec_hash text,
  output_hash text,
  kit_version text,
  github_login text,
  reports integer,
  created_at timestamptz,
  expires_at timestamptz,
  is_demo boolean,
  spec jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  SELECT s.id, s.project_id, s.version_id, s.workspace_id, s.spec_hash, s.output_hash,
         s.kit_version, s.github_login, s.reports, s.created_at, s.expires_at, w.is_demo, v.spec
  FROM public.studio_publications s
  JOIN public.studio_projects p ON p.id = s.project_id
  JOIN public.studio_versions v ON v.id = s.version_id AND v.project_id = s.project_id
  JOIN public.workspaces w ON w.id = s.workspace_id
  WHERE s.slug = p_slug
    AND s.status = 'live'
    AND s.expires_at > now()
    AND p.status = 'active'
    AND (p.expires_at IS NULL OR p.expires_at > now())
    AND v.spec_hash = s.spec_hash;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_studio_publication_blobs(p_slug text)
RETURNS TABLE (sha256 text, media_type text, bytes bytea)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  SELECT b.sha256, b.media_type, b.bytes
  FROM public.resolve_studio_publication(p_slug) live
  JOIN public.studio_blobs b ON b.project_id = live.project_id
  WHERE b.sha256 IN (
    SELECT d->>'blobSha256' FROM jsonb_array_elements(coalesce(live.spec->'datasets', '[]'::jsonb)) d
  );
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION report_studio_publication(
  p_slug text,
  p_reporter_hash text,
  p_reason text,
  p_note text
)
RETURNS TABLE (recorded boolean, suspended boolean)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.studio_publications%ROWTYPE;
  inserted integer;
  reporters integer;
BEGIN
  SELECT * INTO hit FROM public.studio_publications s WHERE s.slug = p_slug FOR UPDATE;
  IF NOT FOUND OR hit.status NOT IN ('live', 'suspended') THEN
    RETURN QUERY SELECT false, false;
    RETURN;
  END IF;
  SELECT count(*) INTO reporters FROM public.studio_reports r WHERE r.publication_id = hit.id;
  IF reporters < 50 THEN
    INSERT INTO public.studio_reports (publication_id, workspace_id, reporter_hash, reason, note)
    VALUES (hit.id, hit.workspace_id, p_reporter_hash, p_reason, nullif(left(btrim(coalesce(p_note, '')), 500), ''))
    ON CONFLICT (publication_id, reporter_hash) DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
  ELSE
    inserted := 0;
  END IF;
  SELECT count(*) INTO reporters FROM public.studio_reports r WHERE r.publication_id = hit.id;
  UPDATE public.studio_publications
  SET reports = reporters,
      status = CASE WHEN status = 'live' AND reporters >= 3 THEN 'suspended' ELSE status END,
      suspended_reason = CASE
        WHEN status = 'live' AND reporters >= 3 THEN 'Reported by several visitors'
        ELSE suspended_reason
      END
  WHERE id = hit.id;
  RETURN QUERY SELECT inserted > 0, (hit.status = 'suspended' OR reporters >= 3);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_studio_ai_key(p_prefix text, p_hash text)
RETURNS TABLE (
  key_id uuid,
  project_id uuid,
  workspace_id uuid,
  origins jsonb,
  is_demo boolean,
  version_id uuid,
  spec jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  SELECT k.id, k.project_id, k.workspace_id, k.origins, w.is_demo, v.id, v.spec
  FROM public.studio_ai_keys k
  JOIN public.studio_projects p ON p.id = k.project_id
  JOIN public.studio_versions v ON v.id = p.head_version_id AND v.project_id = p.id
  JOIN public.workspaces w ON w.id = k.workspace_id
  WHERE k.prefix = p_prefix
    AND k.key_hash = p_hash
    AND k.revoked_at IS NULL
    AND (k.expires_at IS NULL OR k.expires_at > now())
    AND p.status = 'active'
    AND (p.expires_at IS NULL OR p.expires_at > now());
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION take_studio_quota(
  p_scope text,
  p_subject text,
  p_window_seconds integer,
  p_limit integer,
  p_cost integer DEFAULT 1
)
RETURNS TABLE (allowed boolean, used integer, resets_at timestamptz)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_window timestamptz;
  v_resets timestamptz;
  v_after integer;
BEGIN
  IF p_window_seconds NOT BETWEEN 1 AND 2678400 OR p_limit < 1 OR p_cost NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'invalid studio quota arguments' USING ERRCODE = '22023';
  END IF;
  v_window := to_timestamp(
    (floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds)::double precision
  );
  v_resets := v_window + make_interval(secs => p_window_seconds);
  IF p_cost > p_limit THEN
    SELECT u.used INTO v_after FROM public.studio_usage u
    WHERE u.scope = p_scope AND u.subject = p_subject AND u.window_start = v_window;
    RETURN QUERY SELECT false, coalesce(v_after, 0), v_resets;
    RETURN;
  END IF;
  DELETE FROM public.studio_usage u
  WHERE u.scope = p_scope AND u.subject = p_subject AND u.window_start < v_window;
  INSERT INTO public.studio_usage AS u (scope, subject, window_start, used, expires_at)
  VALUES (p_scope, p_subject, v_window, p_cost, v_resets)
  ON CONFLICT ON CONSTRAINT studio_usage_pk
  DO UPDATE SET used = u.used + p_cost WHERE u.used + p_cost <= p_limit
  RETURNING u.used INTO v_after;
  IF FOUND THEN
    RETURN QUERY SELECT true, v_after, v_resets;
    RETURN;
  END IF;
  SELECT u.used INTO v_after FROM public.studio_usage u
  WHERE u.scope = p_scope AND u.subject = p_subject AND u.window_start = v_window;
  RETURN QUERY SELECT false, coalesce(v_after, 0), v_resets;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION take_studio_quotas(p_takes jsonb)
RETURNS TABLE (ordinal integer, scope text, allowed boolean, refused boolean, used integer, resets_at timestamptz)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  v_take record;
  v_one record;
  v_granted boolean := true;
  v_refused integer;
BEGIN
  IF jsonb_typeof(p_takes) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_takes) NOT BETWEEN 1 AND 8 THEN
    RAISE EXCEPTION 'invalid studio quota batch' USING ERRCODE = '22023';
  END IF;
  BEGIN
    FOR v_take IN
      SELECT t.item->>'scope' AS scope, t.item->>'subject' AS subject,
             (t.item->>'windowSeconds')::integer AS window_seconds,
             (t.item->>'limit')::integer AS cap,
             coalesce((t.item->>'cost')::integer, 1) AS cost
      FROM jsonb_array_elements(p_takes) AS t(item)
      ORDER BY 1, 2
    LOOP
      SELECT * INTO v_one FROM public.take_studio_quota(
        v_take.scope, v_take.subject, v_take.window_seconds, v_take.cap, v_take.cost
      );
      IF NOT v_one.allowed THEN
        RAISE EXCEPTION 'studio quota refused' USING ERRCODE = 'P0001';
      END IF;
    END LOOP;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    v_granted := false;
  END;
  RETURN QUERY
  WITH batch AS (
    SELECT t.ordinality::integer AS ordinal, t.item->>'scope' AS scope, t.item->>'subject' AS subject,
           (t.item->>'windowSeconds')::integer AS window_seconds,
           (t.item->>'limit')::integer AS cap,
           coalesce((t.item->>'cost')::integer, 1) AS cost
    FROM jsonb_array_elements(p_takes) WITH ORDINALITY AS t(item, ordinality)
  ), measured AS (
    SELECT b.ordinal, b.scope, b.cap, b.cost,
           to_timestamp((floor(extract(epoch FROM now()) / b.window_seconds) * b.window_seconds)::double precision)
             + make_interval(secs => b.window_seconds) AS resets_at,
           coalesce((
             SELECT u.used FROM public.studio_usage u
             WHERE u.scope = b.scope AND u.subject = b.subject
               AND u.window_start = to_timestamp((floor(extract(epoch FROM now()) / b.window_seconds) * b.window_seconds)::double precision)
           ), 0) AS used
    FROM batch b
  )
  SELECT m.ordinal, m.scope, v_granted,
         (NOT v_granted AND m.ordinal = coalesce(
           (SELECT min(o.ordinal) FROM measured o WHERE o.used + o.cost > o.cap), 1
         )),
         m.used, m.resets_at
  FROM measured m
  ORDER BY m.ordinal;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION run_retention_sweep()
RETURNS TABLE (purged_runs integer, expired_projects integer, expired_publications integer)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  runs_gone integer;
  projects_gone integer;
  links_gone integer;
BEGIN
  runs_gone := public.purge_expired_demo_runs();
  UPDATE public.studio_publications SET status = 'expired'
  WHERE status IN ('live', 'suspended') AND expires_at <= now();
  GET DIAGNOSTICS links_gone = ROW_COUNT;
  DELETE FROM public.studio_projects p WHERE p.expires_at IS NOT NULL AND p.expires_at <= now();
  GET DIAGNOSTICS projects_gone = ROW_COUNT;
  DELETE FROM public.studio_usage u WHERE u.expires_at < now() - interval '1 hour';
  RETURN QUERY SELECT runs_gone, projects_gone, links_gone;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_continuation_target(p_run_id uuid)
RETURNS TABLE (workspace_id uuid, user_id uuid, mission text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  SELECT r.workspace_id, r.created_by, r.mission
  FROM public.runs r
  JOIN LATERAL (
    SELECT e.type, e.payload FROM public.run_events e
    WHERE e.run_id = r.id ORDER BY e.seq DESC LIMIT 1
  ) latest ON true
  WHERE r.id = p_run_id
    AND r.mission = 'studio'
    AND r.created_by IS NOT NULL
    AND r.status NOT IN ('completed', 'failed')
    AND latest.type = 'policy.decided'
    AND latest.payload->>'policyId' = 'durable-yield';
END
$$;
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
  WHERE r.mission IN ('studio', 'studio-ship')
    AND r.created_by IS NOT NULL
    AND r.status NOT IN ('completed', 'failed')
    AND (r.lease_expires_at IS NULL OR r.lease_expires_at < now())
    AND r.created_at < now() - interval '1 minute'
  ORDER BY r.created_at
  LIMIT least(greatest(coalesce(p_limit, 1), 1), 20);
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
ALTER FUNCTION studio_workspace_tier(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_project_defaults() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_version_guard() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_version_becomes_head() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION publish_studio_version(uuid, uuid, uuid, text, text, text, text, timestamptz) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION revoke_studio_publication(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION takedown_studio_publication(text, text, boolean) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION restore_studio_publication(text, boolean) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION resolve_studio_publication_blobs(text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_count_bytes() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_require_storage(boolean, integer) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_blob_guard() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION take_studio_quotas(jsonb) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_continuation_target(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION list_stalled_studio_runs(integer) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION resolve_studio_publication(text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION report_studio_publication(text, text, text, text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION resolve_studio_ai_key(text, text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION take_studio_quota(text, text, integer, integer, integer) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_storage_bytes() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION run_retention_sweep() OWNER TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
ALTER FUNCTION delete_workspace_data(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  studio_workspace_tier(uuid),
  studio_project_defaults(),
  studio_version_guard(),
  studio_version_becomes_head(),
  studio_keep_ai_key_revoked(),
  publish_studio_version(uuid, uuid, uuid, text, text, text, text, timestamptz),
  revoke_studio_publication(uuid),
  takedown_studio_publication(text, text, boolean),
  restore_studio_publication(text, boolean),
  resolve_studio_publication(text),
  resolve_studio_publication_blobs(text),
  studio_count_bytes(),
  studio_require_storage(boolean, integer),
  studio_blob_guard(),
  take_studio_quotas(jsonb),
  studio_continuation_target(uuid),
  list_stalled_studio_runs(integer),
  report_studio_publication(text, text, text, text),
  resolve_studio_ai_key(text, text),
  take_studio_quota(text, text, integer, integer, integer),
  studio_storage_bytes(),
  run_retention_sweep()
FROM PUBLIC;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  publish_studio_version(uuid, uuid, uuid, text, text, text, text, timestamptz),
  revoke_studio_publication(uuid),
  resolve_studio_publication(text),
  resolve_studio_publication_blobs(text),
  take_studio_quotas(jsonb),
  studio_continuation_target(uuid),
  list_stalled_studio_runs(integer),
  report_studio_publication(text, text, text, text),
  resolve_studio_ai_key(text, text),
  take_studio_quota(text, text, integer, integer, integer),
  studio_storage_bytes(),
  run_retention_sweep()
TO delegate_app;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  takedown_studio_publication(text, text, boolean),
  restore_studio_publication(text, boolean),
  run_retention_sweep()
TO delegate_maintenance;
--> statement-breakpoint
RESET ROLE;
