CREATE TABLE "studio_code_projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"name" text NOT NULL,
	"template_id" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"head_version_id" uuid,
	"active_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "studio_code_projects_id_workspace_unique" UNIQUE("id","workspace_id"),
	CONSTRAINT "studio_code_projects_name_length" CHECK (char_length("name") between 1 and 80),
	CONSTRAINT "studio_code_projects_template_known" CHECK ("template_id" in ('vite-react', 'next-app', 'next-fullstack')),
	CONSTRAINT "studio_code_projects_status_known" CHECK ("status" in ('active', 'archived'))
);
--> statement-breakpoint
CREATE TABLE "studio_code_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"parent_version_id" uuid,
	"run_id" uuid NOT NULL,
	"template_id" text NOT NULL,
	"template_version" text NOT NULL,
	"source_hash" text NOT NULL,
	"status" text NOT NULL,
	"build_hash" text,
	"sources" jsonb NOT NULL,
	"source_bytes" integer DEFAULT 0 NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_code_versions_id_project_unique" UNIQUE("id","project_id"),
	CONSTRAINT "studio_code_versions_project_number_unique" UNIQUE("project_id","number"),
	CONSTRAINT "studio_code_versions_number_nonnegative" CHECK ("number" >= 0),
	CONSTRAINT "studio_code_versions_template_known" CHECK ("template_id" in ('vite-react', 'next-app', 'next-fullstack')),
	CONSTRAINT "studio_code_versions_template_version_format" CHECK ("template_version" ~ '^[0-9]{1,4}(\.[0-9]{1,4}){2}$'),
	CONSTRAINT "studio_code_versions_hash_format" CHECK ("source_hash" ~ '^[0-9a-f]{64}$' and ("build_hash" IS NULL OR "build_hash" ~ '^[0-9a-f]{64}$')),
	CONSTRAINT "studio_code_versions_status_known" CHECK ("status" in ('scaffold', 'verified', 'partial', 'failed')),
	CONSTRAINT "studio_code_versions_sources_array" CHECK (jsonb_typeof("sources") = 'array')
);
--> statement-breakpoint
CREATE TABLE "studio_code_builds" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"build_hash" text NOT NULL,
	"files" jsonb NOT NULL,
	"bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_code_builds_hash_format" CHECK ("build_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_code_builds_files_object" CHECK (jsonb_typeof("files") = 'object'),
	CONSTRAINT "studio_code_builds_bytes_bounded" CHECK ("bytes" between 1 and 2097152)
);
--> statement-breakpoint
CREATE TABLE "studio_sandbox_cpu" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"subject" uuid NOT NULL,
	"tier" text NOT NULL,
	"reserved_ms" integer NOT NULL,
	"used_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "studio_sandbox_cpu_tier_known" CHECK ("tier" in ('owner', 'connected', 'guest')),
	CONSTRAINT "studio_sandbox_cpu_reserved_positive" CHECK ("reserved_ms" > 0),
	CONSTRAINT "studio_sandbox_cpu_used_bounded" CHECK ("used_ms" IS NULL OR "used_ms" between 0 and "reserved_ms")
);
--> statement-breakpoint
ALTER TABLE "studio_code_projects" ADD CONSTRAINT "studio_code_projects_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_code_projects" ADD CONSTRAINT "studio_code_projects_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_code_versions" ADD CONSTRAINT "studio_code_versions_project_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_code_projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_code_versions" ADD CONSTRAINT "studio_code_versions_run_fk" FOREIGN KEY ("run_id","workspace_id") REFERENCES "public"."runs"("id","workspace_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_code_versions" ADD CONSTRAINT "studio_code_versions_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_code_builds" ADD CONSTRAINT "studio_code_builds_project_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_code_projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_code_builds" ADD CONSTRAINT "studio_code_builds_version_fk" FOREIGN KEY ("version_id","project_id") REFERENCES "public"."studio_code_versions"("id","project_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_sandbox_cpu" ADD CONSTRAINT "studio_sandbox_cpu_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "studio_code_projects_workspace_idx" ON "studio_code_projects" USING btree ("workspace_id");
--> statement-breakpoint
CREATE INDEX "studio_code_versions_run_idx" ON "studio_code_versions" USING btree ("run_id");
--> statement-breakpoint
CREATE INDEX "studio_sandbox_cpu_created_idx" ON "studio_sandbox_cpu" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX "studio_sandbox_cpu_workspace_idx" ON "studio_sandbox_cpu" USING btree ("workspace_id", "created_at");
--> statement-breakpoint
ALTER TABLE studio_code_projects ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_code_projects FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_code_versions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_code_versions FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_code_builds ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_code_builds FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_sandbox_cpu ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_sandbox_cpu FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "studio_code_projects_select" ON "studio_code_projects" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_code_projects_insert" ON "studio_code_projects" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator') and "created_by" = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "studio_code_projects_update" ON "studio_code_projects" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_code_projects_definer_select" ON "studio_code_projects" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "studio_code_projects_definer_update" ON "studio_code_projects" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "studio_code_projects_definer_delete" ON "studio_code_projects" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "studio_code_versions_select" ON "studio_code_versions" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_code_versions_insert" ON "studio_code_versions" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator') and "created_by" = nullif(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "studio_code_versions_definer_select" ON "studio_code_versions" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "studio_code_builds_select" ON "studio_code_builds" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_code_builds_definer_all" ON "studio_code_builds" AS PERMISSIVE FOR ALL TO "delegate_definer" USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "studio_sandbox_cpu_definer_all" ON "studio_sandbox_cpu" AS PERMISSIVE FOR ALL TO "delegate_definer" USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE studio_code_projects TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (name, status, active_run_id, updated_at) ON TABLE studio_code_projects TO delegate_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE studio_code_versions TO delegate_app;
--> statement-breakpoint
GRANT SELECT ON TABLE studio_code_builds TO delegate_app;
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_code_projects TO delegate_definer;
--> statement-breakpoint
GRANT UPDATE (head_version_id, updated_at) ON TABLE studio_code_projects TO delegate_definer;
--> statement-breakpoint
GRANT SELECT ON TABLE studio_code_versions TO delegate_definer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE studio_code_builds TO delegate_definer;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE studio_sandbox_cpu TO delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_code_tier(p_workspace_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  tier record;
BEGIN
  SELECT * INTO tier FROM public.studio_workspace_tier(p_workspace_id);
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN CASE
    WHEN NOT tier.is_demo THEN 'owner'
    WHEN tier.github_user_id IS NOT NULL THEN 'connected'
    ELSE 'guest'
  END;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_code_project_defaults()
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
  PERFORM pg_advisory_xact_lock(hashtextextended('studio_code_projects:' || NEW.workspace_id::text, 0));
  allowed := CASE WHEN tier.is_demo AND tier.github_user_id IS NULL THEN 1 ELSE 3 END;
  SELECT count(*) INTO active
  FROM public.studio_code_projects p
  WHERE p.workspace_id = NEW.workspace_id AND p.status = 'active';
  IF active >= allowed THEN
    RAISE EXCEPTION 'studio code project limit reached: % of %', active, allowed
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.head_version_id := NULL;
  NEW.active_run_id := NULL;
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
CREATE TRIGGER studio_code_projects_defaults
BEFORE INSERT ON studio_code_projects
FOR EACH ROW EXECUTE FUNCTION studio_code_project_defaults();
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
  IF file_count < 1 OR file_count > (CASE WHEN guest THEN 16 ELSE 40 END) THEN
    RAISE EXCEPTION 'studio code version has % files; the limit is %', file_count, CASE WHEN guest THEN 16 ELSE 40 END
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO bad
  FROM jsonb_array_elements(NEW.sources) AS s(entry)
  WHERE jsonb_typeof(s.entry->'content') <> 'string'
     OR coalesce(s.entry->>'path', '') !~ '^[A-Za-z0-9][]A-Za-z0-9._/[-]{0,159}$'
     OR s.entry->>'path' ~ '(^|/)(\.|node_modules(/|$))'
     OR s.entry->>'path' ~ '//|/$'
     OR s.entry->>'path' !~ '\.(ts|tsx|css|json|md|sql)$'
     OR s.entry->>'path' IN ('package.json', 'package-lock.json', '.npmrc', 'tsconfig.json', 'vite.config.ts', 'next.config.ts', 'drizzle.config.ts', 'vitest.config.ts')
     OR coalesce(s.entry->>'source', '') NOT IN ('template', 'model', 'default', 'user')
     OR octet_length(s.entry->>'content') > 24576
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
  IF total_bytes > (CASE WHEN guest THEN 98304 ELSE 262144 END) THEN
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
CREATE TRIGGER studio_code_versions_guard
BEFORE INSERT ON studio_code_versions
FOR EACH ROW EXECUTE FUNCTION studio_code_version_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_code_version_becomes_head()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.studio_code_projects p
  SET head_version_id = NEW.id, updated_at = now()
  WHERE p.id = NEW.project_id;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_code_versions_become_head
AFTER INSERT ON studio_code_versions
FOR EACH ROW EXECUTE FUNCTION studio_code_version_becomes_head();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_code_count_bytes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  delta bigint;
BEGIN
  IF TG_TABLE_NAME = 'studio_code_versions' THEN
    delta := CASE WHEN TG_OP = 'INSERT' THEN NEW.source_bytes ELSE -OLD.source_bytes END;
  ELSE
    delta := CASE WHEN TG_OP = 'INSERT' THEN NEW.bytes ELSE -OLD.bytes END;
  END IF;
  INSERT INTO public.studio_totals AS t (id, bytes) VALUES (true, greatest(delta, 0))
  ON CONFLICT (id) DO UPDATE SET bytes = greatest(t.bytes + delta, 0);
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_code_versions_count_bytes
AFTER INSERT OR DELETE ON studio_code_versions
FOR EACH ROW EXECUTE FUNCTION studio_code_count_bytes();
--> statement-breakpoint
CREATE TRIGGER studio_code_builds_count_bytes
AFTER INSERT OR DELETE ON studio_code_builds
FOR EACH ROW EXECUTE FUNCTION studio_code_count_bytes();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION put_studio_code_build(
  p_project_id uuid,
  p_version_id uuid,
  p_build_hash text,
  p_files jsonb
)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  project public.studio_code_projects%ROWTYPE;
  version public.studio_code_versions%ROWTYPE;
  tier record;
  file_count integer;
  total_bytes integer;
  bad integer;
  computed text;
BEGIN
  SELECT * INTO project FROM public.studio_code_projects p WHERE p.id = p_project_id FOR UPDATE;
  IF NOT FOUND OR public.app_workspace_role(project.workspace_id) IS NULL
     OR public.app_workspace_role(project.workspace_id) NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'studio code project not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF project.head_version_id IS DISTINCT FROM p_version_id THEN
    RAISE EXCEPTION 'only the head version''s build is stored' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO version FROM public.studio_code_versions v WHERE v.id = p_version_id AND v.project_id = p_project_id;
  IF version.build_hash IS DISTINCT FROM p_build_hash OR version.status NOT IN ('verified', 'partial') THEN
    RAISE EXCEPTION 'the build does not belong to a version that built' USING ERRCODE = 'check_violation';
  END IF;
  IF jsonb_typeof(p_files) <> 'object' THEN
    RAISE EXCEPTION 'build files must be an object' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO file_count FROM jsonb_object_keys(p_files);
  SELECT count(*) INTO bad
  FROM jsonb_each(p_files) AS f(path, entry)
  WHERE f.path !~ '^(?!/)[a-z0-9][a-z0-9._/-]{0,119}$'
     OR f.path ~ '(^|/)\.{1,2}(/|$)'
     OR (f.path <> 'index.html' AND f.path !~ '^assets/')
     OR coalesce(f.entry->>'mediaType', '') NOT IN ('text/html; charset=utf-8', 'text/javascript; charset=utf-8', 'text/css; charset=utf-8', 'image/svg+xml', 'text/plain; charset=utf-8')
     OR f.entry->>'sha256' IS DISTINCT FROM encode(sha256(decode(f.entry->>'base64', 'base64')), 'hex');
  IF file_count < 1 OR file_count > 64 OR bad > 0 OR NOT (p_files ? 'index.html') THEN
    RAISE EXCEPTION 'studio code build is not a valid static build' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(octet_length(decode(f.entry->>'base64', 'base64'))), 0)::integer,
         encode(sha256(convert_to(string_agg((f.entry->>'sha256') || '  ' || f.path, E'\n' ORDER BY f.path COLLATE "C"), 'UTF8')), 'hex')
  INTO total_bytes, computed
  FROM jsonb_each(p_files) AS f(path, entry);
  IF total_bytes > 2097152 THEN
    RAISE EXCEPTION 'studio code build is too large: % bytes', total_bytes USING ERRCODE = 'check_violation';
  END IF;
  IF computed <> p_build_hash THEN
    RAISE EXCEPTION 'studio code build hash does not match its files' USING ERRCODE = 'check_violation';
  END IF;
  DELETE FROM public.studio_code_builds b WHERE b.project_id = p_project_id;
  SELECT * INTO tier FROM public.studio_workspace_tier(project.workspace_id);
  IF tier.is_demo THEN
    PERFORM public.studio_require_storage(tier.github_user_id IS NULL, total_bytes);
  END IF;
  INSERT INTO public.studio_code_builds (project_id, workspace_id, version_id, build_hash, files, bytes)
  VALUES (p_project_id, project.workspace_id, p_version_id, p_build_hash, p_files, total_bytes);
  RETURN p_build_hash;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION reserve_sandbox_cpu(p_workspace_id uuid, p_subject uuid, p_tier text, p_ms integer)
RETURNS TABLE (granted boolean, reservation_id uuid, reserved_ms integer, refusal text, resets_at timestamptz)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  studio_month_ms constant bigint := 10800000;
  owner_month_ms constant bigint := 10800000;
  connected_month_ms constant bigint := 1200000;
  guest_day_ms constant bigint := 240000;
  guests_day_ms constant bigint := 960000;
  caller uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  actual text;
  month_start timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  next_month timestamptz := (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC';
  day_start timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  next_day timestamptz := (date_trunc('day', now() AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC';
  studio_used bigint;
  used bigint;
  created uuid;
BEGIN
  IF caller IS NULL OR caller <> p_subject
     OR coalesce(public.app_workspace_role(p_workspace_id), '') NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'reserve_sandbox_cpu: not a member of this workspace' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_ms IS NULL OR p_ms < 1 OR p_ms > 600000 THEN
    RAISE EXCEPTION 'reserve_sandbox_cpu: a reservation is 1 to 600000 ms' USING ERRCODE = 'check_violation';
  END IF;
  actual := public.studio_code_tier(p_workspace_id);
  IF actual IS NULL OR actual IS DISTINCT FROM p_tier THEN
    RETURN QUERY SELECT false, NULL::uuid, NULL::integer, 'tier'::text, next_month;
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('studio_sandbox_cpu', 0));
  SELECT coalesce(sum(coalesce(c.used_ms, c.reserved_ms)), 0) INTO studio_used
  FROM public.studio_sandbox_cpu c WHERE c.created_at >= month_start;
  IF studio_used + p_ms > studio_month_ms THEN
    RETURN QUERY SELECT false, NULL::uuid, NULL::integer, 'studio_month'::text, next_month;
    RETURN;
  END IF;
  IF actual = 'guest' THEN
    IF studio_used >= studio_month_ms / 2 THEN
      RETURN QUERY SELECT false, NULL::uuid, NULL::integer, 'guests_paused'::text, next_month;
      RETURN;
    END IF;
    SELECT coalesce(sum(coalesce(c.used_ms, c.reserved_ms)), 0) INTO used
    FROM public.studio_sandbox_cpu c WHERE c.created_at >= day_start AND c.tier = 'guest';
    IF used + p_ms > guests_day_ms THEN
      RETURN QUERY SELECT false, NULL::uuid, NULL::integer, 'guests_day'::text, next_day;
      RETURN;
    END IF;
    SELECT coalesce(sum(coalesce(c.used_ms, c.reserved_ms)), 0) INTO used
    FROM public.studio_sandbox_cpu c
    WHERE c.created_at >= day_start AND (c.subject = p_subject OR c.workspace_id = p_workspace_id);
    IF used + p_ms > guest_day_ms THEN
      RETURN QUERY SELECT false, NULL::uuid, NULL::integer, 'guest_day'::text, next_day;
      RETURN;
    END IF;
  ELSE
    SELECT coalesce(sum(coalesce(c.used_ms, c.reserved_ms)), 0) INTO used
    FROM public.studio_sandbox_cpu c WHERE c.created_at >= month_start AND c.workspace_id = p_workspace_id;
    IF used + p_ms > (CASE WHEN actual = 'owner' THEN owner_month_ms ELSE connected_month_ms END) THEN
      RETURN QUERY SELECT false, NULL::uuid, NULL::integer, 'workspace_month'::text, next_month;
      RETURN;
    END IF;
  END IF;
  INSERT INTO public.studio_sandbox_cpu (workspace_id, subject, tier, reserved_ms)
  VALUES (p_workspace_id, p_subject, actual, p_ms)
  RETURNING id INTO created;
  RETURN QUERY SELECT true, created, p_ms, NULL::text, NULL::timestamptz;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION settle_sandbox_cpu(p_reservation_id uuid, p_used_ms integer)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  reservation public.studio_sandbox_cpu%ROWTYPE;
  charged integer;
BEGIN
  SELECT * INTO reservation FROM public.studio_sandbox_cpu c WHERE c.id = p_reservation_id FOR UPDATE;
  IF NOT FOUND OR coalesce(public.app_workspace_role(reservation.workspace_id), '') NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'settle_sandbox_cpu: reservation not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF reservation.settled_at IS NOT NULL THEN
    RETURN reservation.used_ms;
  END IF;
  charged := least(greatest(coalesce(p_used_ms, reservation.reserved_ms), 0), reservation.reserved_ms);
  UPDATE public.studio_sandbox_cpu c SET used_ms = charged, settled_at = now() WHERE c.id = p_reservation_id;
  RETURN charged;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sandbox_cpu_usage(p_workspace_id uuid)
RETURNS TABLE (tier text, used_ms bigint, limit_ms bigint, studio_used_ms bigint, studio_limit_ms bigint, resets_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  actual text;
  month_start timestamptz := date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  day_start timestamptz := date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
BEGIN
  IF public.app_workspace_role(p_workspace_id) IS NULL THEN
    RAISE EXCEPTION 'sandbox_cpu_usage: not a member of this workspace' USING ERRCODE = 'insufficient_privilege';
  END IF;
  actual := public.studio_code_tier(p_workspace_id);
  RETURN QUERY
  SELECT
    actual,
    (SELECT coalesce(sum(coalesce(c.used_ms, c.reserved_ms)), 0)::bigint FROM public.studio_sandbox_cpu c
     WHERE c.workspace_id = p_workspace_id
       AND c.created_at >= CASE WHEN actual = 'guest' THEN day_start ELSE month_start END),
    CASE actual WHEN 'owner' THEN 10800000::bigint WHEN 'connected' THEN 1200000::bigint ELSE 240000::bigint END,
    (SELECT coalesce(sum(coalesce(c.used_ms, c.reserved_ms)), 0)::bigint FROM public.studio_sandbox_cpu c
     WHERE c.created_at >= month_start),
    10800000::bigint,
    CASE WHEN actual = 'guest'
      THEN (date_trunc('day', now() AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC'
      ELSE (date_trunc('month', now() AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC'
    END;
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
ALTER FUNCTION studio_code_tier(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_code_project_defaults() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_code_version_guard() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_code_version_becomes_head() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_code_count_bytes() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION put_studio_code_build(uuid, uuid, text, jsonb) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION reserve_sandbox_cpu(uuid, uuid, text, integer) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION settle_sandbox_cpu(uuid, integer) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION sandbox_cpu_usage(uuid) OWNER TO delegate_definer;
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
  studio_code_tier(uuid),
  studio_code_project_defaults(),
  studio_code_version_guard(),
  studio_code_version_becomes_head(),
  studio_code_count_bytes(),
  put_studio_code_build(uuid, uuid, text, jsonb),
  reserve_sandbox_cpu(uuid, uuid, text, integer),
  settle_sandbox_cpu(uuid, integer),
  sandbox_cpu_usage(uuid)
FROM PUBLIC;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  put_studio_code_build(uuid, uuid, text, jsonb),
  reserve_sandbox_cpu(uuid, uuid, text, integer),
  settle_sandbox_cpu(uuid, integer),
  sandbox_cpu_usage(uuid)
TO delegate_app;
--> statement-breakpoint
RESET ROLE;
