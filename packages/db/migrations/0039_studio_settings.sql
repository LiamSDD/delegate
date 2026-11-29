ALTER TABLE "workspace_settings" ADD COLUMN "instructions" text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD CONSTRAINT "workspace_settings_instructions_length" CHECK (char_length("workspace_settings"."instructions") <= 4000);
--> statement-breakpoint
CREATE TABLE "workspace_skills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"triggers" text[] DEFAULT '{}'::text[] NOT NULL,
	"body" text NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"source_url" text,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_skills_workspace_name_unique" UNIQUE("workspace_id","name"),
	CONSTRAINT "workspace_skills_name_format" CHECK ("workspace_skills"."name" ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
	CONSTRAINT "workspace_skills_description_length" CHECK (char_length("workspace_skills"."description") <= 200),
	CONSTRAINT "workspace_skills_triggers_bounded" CHECK (cardinality("workspace_skills"."triggers") <= 8 and char_length(array_to_string("workspace_skills"."triggers", '')) <= 320),
	CONSTRAINT "workspace_skills_body_length" CHECK (char_length("workspace_skills"."body") between 1 and 4000),
	CONSTRAINT "workspace_skills_source_known" CHECK ("workspace_skills"."source" in ('manual', 'url')),
	CONSTRAINT "workspace_skills_source_url_format" CHECK (
		("workspace_skills"."source" = 'manual' and "workspace_skills"."source_url" is null)
		or ("workspace_skills"."source" = 'url' and "workspace_skills"."source_url" is not null and char_length("workspace_skills"."source_url") <= 2048 and "workspace_skills"."source_url" ~ '^https://')
	)
);
--> statement-breakpoint
ALTER TABLE "workspace_skills" ADD CONSTRAINT "workspace_skills_settings_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace_settings"("workspace_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workspace_skills" ADD CONSTRAINT "workspace_skills_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workspace_skills" ADD CONSTRAINT "workspace_skills_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "workspace_skills_workspace_idx" ON "workspace_skills" USING btree ("workspace_id", "updated_at");
--> statement-breakpoint
ALTER TABLE workspace_skills ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE workspace_skills FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "workspace_skills_select" ON "workspace_skills" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "workspace_skills_insert" ON "workspace_skills" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY "workspace_skills_update" ON "workspace_skills" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY "workspace_skills_delete" ON "workspace_skills" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin'));
--> statement-breakpoint
CREATE POLICY "workspace_skills_definer_select" ON "workspace_skills" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE workspace_skills TO delegate_app;
--> statement-breakpoint
GRANT INSERT (workspace_id, name, description, triggers, body, source, source_url) ON TABLE workspace_skills TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (name, description, triggers, body) ON TABLE workspace_skills TO delegate_app;
--> statement-breakpoint
GRANT SELECT ON TABLE workspace_skills TO delegate_definer;
--> statement-breakpoint
CREATE TABLE "studio_project_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kit_project_id" uuid,
	"code_project_id" uuid,
	"description" text DEFAULT '' NOT NULL,
	"category" text DEFAULT 'other' NOT NULL,
	"instructions" text DEFAULT '' NOT NULL,
	"link_visibility" text DEFAULT 'anyone' NOT NULL,
	"analytics_enabled" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_project_settings_kit_unique" UNIQUE("kit_project_id"),
	CONSTRAINT "studio_project_settings_code_unique" UNIQUE("code_project_id"),
	CONSTRAINT "studio_project_settings_one_project" CHECK (("studio_project_settings"."kit_project_id" is null) <> ("studio_project_settings"."code_project_id" is null)),
	CONSTRAINT "studio_project_settings_description_length" CHECK (char_length("studio_project_settings"."description") <= 500),
	CONSTRAINT "studio_project_settings_category_known" CHECK ("studio_project_settings"."category" in ('business', 'personal', 'portfolio', 'internal-tool', 'community', 'education', 'events', 'other')),
	CONSTRAINT "studio_project_settings_instructions_length" CHECK (char_length("studio_project_settings"."instructions") <= 4000),
	CONSTRAINT "studio_project_settings_visibility_known" CHECK ("studio_project_settings"."link_visibility" in ('anyone', 'paused'))
);
--> statement-breakpoint
ALTER TABLE "studio_project_settings" ADD CONSTRAINT "studio_project_settings_kit_fk" FOREIGN KEY ("kit_project_id","workspace_id") REFERENCES "public"."studio_projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_project_settings" ADD CONSTRAINT "studio_project_settings_code_fk" FOREIGN KEY ("code_project_id","workspace_id") REFERENCES "public"."studio_code_projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_project_settings" ADD CONSTRAINT "studio_project_settings_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "studio_project_settings_workspace_idx" ON "studio_project_settings" USING btree ("workspace_id");
--> statement-breakpoint
ALTER TABLE studio_project_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_project_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "studio_project_settings_select" ON "studio_project_settings" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_project_settings_insert" ON "studio_project_settings" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_project_settings_update" ON "studio_project_settings" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_project_settings_definer_select" ON "studio_project_settings" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
GRANT SELECT ON TABLE studio_project_settings TO delegate_app;
--> statement-breakpoint
GRANT INSERT (workspace_id, kit_project_id, code_project_id, description, category, instructions, link_visibility, analytics_enabled) ON TABLE studio_project_settings TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (description, category, instructions, link_visibility, analytics_enabled, updated_at) ON TABLE studio_project_settings TO delegate_app;
--> statement-breakpoint
GRANT SELECT ON TABLE studio_project_settings TO delegate_definer;
--> statement-breakpoint
CREATE TABLE "studio_version_bookmarks" (
	"version_id" uuid PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_version_bookmarks_name_length" CHECK (char_length(btrim("studio_version_bookmarks"."name")) between 1 and 60)
);
--> statement-breakpoint
ALTER TABLE "studio_version_bookmarks" ADD CONSTRAINT "studio_version_bookmarks_version_fk" FOREIGN KEY ("version_id","project_id") REFERENCES "public"."studio_versions"("id","project_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_version_bookmarks" ADD CONSTRAINT "studio_version_bookmarks_project_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_version_bookmarks" ADD CONSTRAINT "studio_version_bookmarks_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "studio_version_bookmarks_project_idx" ON "studio_version_bookmarks" USING btree ("project_id", "created_at");
--> statement-breakpoint
ALTER TABLE studio_version_bookmarks ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_version_bookmarks FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "studio_version_bookmarks_select" ON "studio_version_bookmarks" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_version_bookmarks_insert" ON "studio_version_bookmarks" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_version_bookmarks_update" ON "studio_version_bookmarks" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_version_bookmarks_delete" ON "studio_version_bookmarks" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_version_bookmarks TO delegate_app;
--> statement-breakpoint
GRANT INSERT (version_id, project_id, workspace_id, name) ON TABLE studio_version_bookmarks TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (name) ON TABLE studio_version_bookmarks TO delegate_app;
--> statement-breakpoint
CREATE TABLE "studio_page_views" (
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"day" date NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "studio_page_views_pk" PRIMARY KEY("project_id","day"),
	CONSTRAINT "studio_page_views_views_nonnegative" CHECK ("studio_page_views"."views" >= 0)
);
--> statement-breakpoint
ALTER TABLE "studio_page_views" ADD CONSTRAINT "studio_page_views_project_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE studio_page_views ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_page_views FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "studio_page_views_select" ON "studio_page_views" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_page_views_definer_select" ON "studio_page_views" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "studio_page_views_definer_insert" ON "studio_page_views" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "studio_page_views_definer_update" ON "studio_page_views" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT ON TABLE studio_page_views TO delegate_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE studio_page_views TO delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION workspace_skill_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  counted integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('workspace_skills:' || NEW.workspace_id::text, 0));
  SELECT count(*) INTO counted FROM public.workspace_skills s WHERE s.workspace_id = NEW.workspace_id;
  IF counted >= 50 THEN
    RAISE EXCEPTION 'workspace skill limit reached: 50 per workspace' USING ERRCODE = 'check_violation';
  END IF;
  NEW.created_by := nullif(current_setting('app.user_id', true), '')::uuid;
  NEW.created_at := now();
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER workspace_skills_defaults
BEFORE INSERT ON workspace_skills
FOR EACH ROW EXECUTE FUNCTION workspace_skill_defaults();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION workspace_skill_touch()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER workspace_skills_touch
BEFORE UPDATE ON workspace_skills
FOR EACH ROW EXECUTE FUNCTION workspace_skill_touch();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_link_access(p_slug text, p_count boolean)
RETURNS TABLE (visible boolean, counted boolean)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  target_project uuid;
  target_workspace uuid;
  settings public.studio_project_settings%ROWTYPE;
  has_settings boolean := false;
BEGIN
  visible := true;
  counted := false;
  IF p_slug IS NULL OR char_length(p_slug) NOT BETWEEN 1 AND 64 THEN
    RETURN NEXT;
    RETURN;
  END IF;
  SELECT l.project_id, l.workspace_id INTO target_project, target_workspace
  FROM public.studio_public_links l
  WHERE l.slug = p_slug AND l.status = 'live' AND l.removed_at IS NULL AND l.expires_at > now();
  IF target_project IS NULL THEN
    SELECT p.project_id, p.workspace_id INTO target_project, target_workspace
    FROM public.studio_publications p
    WHERE p.slug = p_slug AND p.status = 'live' AND p.expires_at > now();
  END IF;
  IF target_project IS NULL THEN
    RETURN NEXT;
    RETURN;
  END IF;
  SELECT * INTO settings FROM public.studio_project_settings s
  WHERE s.kit_project_id = target_project AND s.workspace_id = target_workspace;
  has_settings := FOUND;
  IF has_settings AND settings.link_visibility = 'paused' THEN
    visible := false;
    RETURN NEXT;
    RETURN;
  END IF;
  IF coalesce(p_count, false) AND has_settings AND settings.analytics_enabled THEN
    INSERT INTO public.studio_page_views AS v (project_id, workspace_id, day, views)
    VALUES (target_project, target_workspace, (now() AT TIME ZONE 'utc')::date, 1)
    ON CONFLICT (project_id, day) DO UPDATE
    SET views = CASE WHEN v.views < 2147483647 THEN v.views + 1 ELSE v.views END;
    counted := true;
  END IF;
  RETURN NEXT;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION delete_studio_project(p_project_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  caller uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  target_workspace uuid;
  running uuid;
  tier text;
  caller_role text;
BEGIN
  IF caller IS NULL OR p_project_id IS NULL THEN
    RETURN false;
  END IF;
  SELECT p.workspace_id, p.active_run_id INTO target_workspace, running
  FROM public.studio_projects p WHERE p.id = p_project_id;
  IF target_workspace IS NOT NULL THEN
    tier := 'kit';
  ELSE
    SELECT p.workspace_id, p.active_run_id INTO target_workspace, running
    FROM public.studio_code_projects p WHERE p.id = p_project_id;
    IF target_workspace IS NULL THEN
      RETURN false;
    END IF;
    tier := 'code';
  END IF;
  caller_role := public.app_workspace_role(target_workspace);
  IF caller_role IS NULL THEN
    RETURN false;
  END IF;
  IF caller_role NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'delete_studio_project: requires an operator of the workspace' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('studio_project_delete:' || p_project_id::text, 0));
  IF running IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.runs r
    WHERE r.id = running AND r.status NOT IN ('completed', 'failed')
  ) THEN
    RAISE EXCEPTION 'studio project: a build is running' USING ERRCODE = 'check_violation';
  END IF;
  IF tier = 'kit' THEN
    DELETE FROM public.studio_projects p WHERE p.id = p_project_id AND p.workspace_id = target_workspace;
  ELSE
    DELETE FROM public.studio_code_projects p WHERE p.id = p_project_id AND p.workspace_id = target_workspace;
  END IF;
  INSERT INTO public.audit_log (workspace_id, actor_type, actor_id, action, target, decision, details)
  VALUES (
    target_workspace, 'user', caller, 'studio.project_deleted', 'studio-project:' || p_project_id::text,
    'n/a', jsonb_build_object('tier', tier)
  );
  RETURN true;
END
$$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION workspace_skill_defaults() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_link_access(text, boolean) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION delete_studio_project(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION workspace_skill_touch() FROM PUBLIC;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  workspace_skill_defaults(),
  studio_link_access(text, boolean),
  delete_studio_project(uuid)
FROM PUBLIC;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  studio_link_access(text, boolean),
  delete_studio_project(uuid)
TO delegate_app;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION studio_link_access(text, boolean) TO delegate_public_reader;
--> statement-breakpoint
RESET ROLE;
