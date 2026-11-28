CREATE TABLE "studio_embeds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tier" text DEFAULT 'kit' NOT NULL,
	"kind" text NOT NULL,
	"version_id" uuid,
	"deployment_url" text,
	"origins" text[] NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"output_hash" text,
	"bytes" integer DEFAULT 0 NOT NULL,
	"activated_run_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_embeds_kind_known" CHECK ("kind" in ('static', 'deployment')),
	CONSTRAINT "studio_embeds_tier_known" CHECK ("tier" in ('kit', 'code')),
	CONSTRAINT "studio_embeds_status_known" CHECK ("status" in ('pending', 'active', 'revoked', 'blocked')),
	CONSTRAINT "studio_embeds_origins_count" CHECK (cardinality("origins") between 1 and 10),
	CONSTRAINT "studio_embeds_origins_format" CHECK (array_to_string("origins", ' ') ~ '^https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*(:[0-9]{1,5})?( https://[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*(:[0-9]{1,5})?)*$'),
	CONSTRAINT "studio_embeds_kind_fields" CHECK (
		("kind" = 'static' AND "version_id" IS NOT NULL AND "deployment_url" IS NULL)
		OR ("kind" = 'deployment' AND "version_id" IS NULL AND "deployment_url" IS NOT NULL AND "output_hash" IS NULL)
	),
	CONSTRAINT "studio_embeds_deployment_url_https" CHECK ("deployment_url" IS NULL OR (char_length("deployment_url") <= 2048 AND "deployment_url" ~ '^https://[a-z0-9.-]+(:[0-9]{1,5})?(/[^[:space:]]*)?$')),
	CONSTRAINT "studio_embeds_active_bytes" CHECK ("kind" = 'deployment' OR "status" <> 'active' OR "output_hash" IS NOT NULL),
	CONSTRAINT "studio_embeds_hash_format" CHECK ("output_hash" IS NULL OR "output_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_embeds_bytes_bounded" CHECK ("bytes" between 0 and 2097152),
	CONSTRAINT "studio_embeds_created_by_length" CHECK (char_length("created_by") between 1 and 200)
);
--> statement-breakpoint
ALTER TABLE "studio_embeds" ADD CONSTRAINT "studio_embeds_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "studio_embeds_workspace_idx" ON "studio_embeds" USING btree ("workspace_id", "status");
--> statement-breakpoint
CREATE INDEX "studio_embeds_project_idx" ON "studio_embeds" USING btree ("project_id", "status");
--> statement-breakpoint
ALTER TABLE studio_embeds ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_embeds FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "studio_embeds_select" ON "studio_embeds" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_embeds_insert" ON "studio_embeds" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_embeds_update" ON "studio_embeds" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_embeds_definer_select" ON "studio_embeds" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "studio_embeds_definer_update" ON "studio_embeds" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "studio_embeds_definer_delete" ON "studio_embeds" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);
--> statement-breakpoint
GRANT SELECT (id, workspace_id, project_id, tier, kind, version_id, deployment_url, origins, status, output_hash, bytes, activated_run_id, created_by, created_at, updated_at) ON TABLE studio_embeds TO delegate_app;
--> statement-breakpoint
GRANT INSERT (workspace_id, project_id, kind, version_id, deployment_url, origins, created_by) ON TABLE studio_embeds TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (origins, status) ON TABLE studio_embeds TO delegate_app;
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_embeds TO delegate_definer;
--> statement-breakpoint
GRANT UPDATE (version_id, output_hash, bytes, status, activated_run_id, updated_at) ON TABLE studio_embeds TO delegate_definer;
--> statement-breakpoint
CREATE TABLE "studio_embed_snapshots" (
	"workspace_id" uuid NOT NULL,
	"output_hash" text NOT NULL,
	"files" jsonb NOT NULL,
	"bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_embed_snapshots_pkey" PRIMARY KEY ("workspace_id", "output_hash"),
	CONSTRAINT "studio_embed_snapshots_hash_format" CHECK ("output_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_embed_snapshots_files_object" CHECK (jsonb_typeof("files") = 'object'),
	CONSTRAINT "studio_embed_snapshots_bytes_bounded" CHECK ("bytes" between 1 and 2097152)
);
--> statement-breakpoint
ALTER TABLE "studio_embed_snapshots" ADD CONSTRAINT "studio_embed_snapshots_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE studio_embed_snapshots ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_embed_snapshots FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "studio_embed_snapshots_definer_select" ON "studio_embed_snapshots" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "studio_embed_snapshots_definer_insert" ON "studio_embed_snapshots" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "studio_embed_snapshots_definer_delete" ON "studio_embed_snapshots" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON TABLE studio_embed_snapshots TO delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_embed_quota_ok(p_workspace_id uuid, p_project_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_workspace_id IS NULL OR public.app_workspace_role(p_workspace_id) IS NULL THEN
    RETURN false;
  END IF;
  RETURN (
    SELECT count(*) FROM public.studio_embeds e
    WHERE e.project_id = p_project_id AND e.workspace_id = p_workspace_id AND e.status <> 'revoked'
  ) < 5 AND (
    SELECT count(*) FROM public.studio_embeds e
    WHERE e.workspace_id = p_workspace_id AND e.status <> 'revoked'
  ) < 25;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_embed_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  code_project public.studio_code_projects%ROWTYPE;
  kit_project public.studio_projects%ROWTYPE;
  counted integer;
BEGIN
  SELECT * INTO kit_project FROM public.studio_projects p
  WHERE p.id = NEW.project_id AND p.workspace_id = NEW.workspace_id;
  IF FOUND THEN
    NEW.tier := 'kit';
    IF NEW.kind = 'static' AND NOT EXISTS (
      SELECT 1 FROM public.studio_versions v
      WHERE v.id = NEW.version_id AND v.project_id = NEW.project_id AND v.status <> 'scaffold'
    ) THEN
      RAISE EXCEPTION 'studio embed: the version is not a built version of this project' USING ERRCODE = 'no_data_found';
    END IF;
  ELSE
    SELECT * INTO code_project FROM public.studio_code_projects p
    WHERE p.id = NEW.project_id AND p.workspace_id = NEW.workspace_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'studio embed: studio project not found' USING ERRCODE = 'no_data_found';
    END IF;
    NEW.tier := 'code';
    IF NEW.kind = 'static' AND code_project.template_id <> 'vite-react' THEN
      RAISE EXCEPTION 'studio embed: only static builds can be served as embeds' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.kind = 'static' AND NOT EXISTS (
      SELECT 1 FROM public.studio_code_versions v
      WHERE v.id = NEW.version_id AND v.project_id = NEW.project_id
        AND v.status IN ('verified', 'partial') AND v.build_hash IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'studio embed: the version is not a built version of this project' USING ERRCODE = 'no_data_found';
    END IF;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('studio_embeds:' || NEW.workspace_id::text, 0));
  SELECT count(*) INTO counted FROM public.studio_embeds e
  WHERE e.project_id = NEW.project_id AND e.workspace_id = NEW.workspace_id AND e.status <> 'revoked';
  IF counted >= 5 THEN
    RAISE EXCEPTION 'studio embed limit reached: 5 per project' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO counted FROM public.studio_embeds e
  WHERE e.workspace_id = NEW.workspace_id AND e.status <> 'revoked';
  IF counted >= 25 THEN
    RAISE EXCEPTION 'studio embed limit reached: 25 per workspace' USING ERRCODE = 'check_violation';
  END IF;
  NEW.status := CASE WHEN NEW.kind = 'deployment' THEN 'active' ELSE 'pending' END;
  NEW.output_hash := NULL;
  NEW.bytes := 0;
  NEW.activated_run_id := NULL;
  NEW.created_by := coalesce(nullif(current_setting('app.user_id', true), ''), NEW.created_by);
  NEW.created_at := now();
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_embeds_defaults
BEFORE INSERT ON studio_embeds
FOR EACH ROW EXECUTE FUNCTION studio_embed_defaults();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_embed_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.workspace_id <> OLD.workspace_id OR NEW.project_id <> OLD.project_id
     OR NEW.tier <> OLD.tier OR NEW.kind <> OLD.kind OR NEW.created_by <> OLD.created_by
     OR NEW.created_at <> OLD.created_at OR NEW.deployment_url IS DISTINCT FROM OLD.deployment_url THEN
    RAISE EXCEPTION 'studio embed: only the origins and the status of an embed can change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'revoked' THEN
    RAISE EXCEPTION 'studio embed: a revoked embed cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF current_user <> 'delegate_definer' THEN
    IF NEW.status = 'active' AND OLD.status <> 'active' THEN
      RAISE EXCEPTION 'studio embed: only a scanned and approved activation makes an embed active' USING ERRCODE = '42501';
    END IF;
    IF NEW.kind = 'deployment' AND NEW.status NOT IN ('active', 'revoked') THEN
      RAISE EXCEPTION 'studio embed: a deployment embed is active or revoked' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.version_id IS DISTINCT FROM OLD.version_id OR NEW.output_hash IS DISTINCT FROM OLD.output_hash
       OR NEW.bytes <> OLD.bytes
       OR NEW.activated_run_id IS DISTINCT FROM OLD.activated_run_id THEN
      RAISE EXCEPTION 'studio embed: only a scanned and approved activation changes what an embed serves' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF NEW.status = 'revoked' THEN
    NEW.bytes := 0;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_embeds_guard
BEFORE UPDATE ON studio_embeds
FOR EACH ROW EXECUTE FUNCTION studio_embed_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_embed_count_bytes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  delta bigint;
BEGIN
  delta := CASE
    WHEN TG_OP = 'INSERT' THEN NEW.bytes
    WHEN TG_OP = 'DELETE' THEN -OLD.bytes
    ELSE NEW.bytes - OLD.bytes
  END;
  IF delta <> 0 THEN
    INSERT INTO public.studio_totals AS t (id, bytes) VALUES (true, greatest(delta, 0))
    ON CONFLICT (id) DO UPDATE SET bytes = greatest(t.bytes + delta, 0);
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_embed_snapshots_count_bytes
AFTER INSERT OR UPDATE OR DELETE ON studio_embed_snapshots
FOR EACH ROW EXECUTE FUNCTION studio_embed_count_bytes();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_embed_release_snapshot()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.output_hash IS NULL THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.output_hash IS NOT DISTINCT FROM OLD.output_hash
     AND (NEW.status = 'active' OR OLD.status <> 'active') THEN
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('studio_embed_snapshots:' || OLD.workspace_id::text, 0));
  DELETE FROM public.studio_embed_snapshots s
  WHERE s.workspace_id = OLD.workspace_id AND s.output_hash = OLD.output_hash
    AND NOT EXISTS (
      SELECT 1 FROM public.studio_embeds e
      WHERE e.workspace_id = OLD.workspace_id AND e.output_hash = OLD.output_hash
        AND e.status = 'active'
    );
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_embeds_release_snapshot
AFTER UPDATE OR DELETE ON studio_embeds
FOR EACH ROW EXECUTE FUNCTION studio_embed_release_snapshot();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_embed_project_removed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  DELETE FROM public.studio_embeds e WHERE e.project_id = OLD.id AND e.workspace_id = OLD.workspace_id;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_projects_remove_embeds
AFTER DELETE ON studio_projects
FOR EACH ROW EXECUTE FUNCTION studio_embed_project_removed();
--> statement-breakpoint
CREATE TRIGGER studio_code_projects_remove_embeds
AFTER DELETE ON studio_code_projects
FOR EACH ROW EXECUTE FUNCTION studio_embed_project_removed();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION activate_studio_embed(
  p_embed_id uuid,
  p_run_id uuid,
  p_version_id uuid,
  p_output_hash text,
  p_files jsonb
)
RETURNS TABLE (
  id uuid, workspace_id uuid, project_id uuid, tier text, kind text, version_id uuid,
  deployment_url text, origins text[], status text, output_hash text, bytes integer,
  activated_run_id uuid, created_by text, created_at timestamptz, updated_at timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
DECLARE
  caller uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  embed public.studio_embeds%ROWTYPE;
  workspace_tier record;
  file_count integer;
  bad integer;
  total_bytes integer;
  computed text;
  fresh boolean;
  freed integer := 0;
BEGIN
  SELECT * INTO embed FROM public.studio_embeds e WHERE e.id = p_embed_id FOR UPDATE;
  IF caller IS NULL OR NOT FOUND
     OR coalesce(public.app_workspace_role(embed.workspace_id), '') NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'studio embed: not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF embed.status = 'revoked' THEN
    RAISE EXCEPTION 'studio embed: the embed was revoked' USING ERRCODE = 'check_violation';
  END IF;
  IF embed.kind <> 'static' THEN
    RAISE EXCEPTION 'studio embed: only static builds can be served as embeds' USING ERRCODE = 'check_violation';
  END IF;
  IF embed.tier = 'kit' AND NOT EXISTS (
    SELECT 1 FROM public.studio_versions v
    JOIN public.studio_projects p ON p.id = v.project_id
    WHERE v.id = p_version_id AND v.project_id = embed.project_id AND v.status <> 'scaffold'
      AND p.status = 'active' AND (p.expires_at IS NULL OR p.expires_at > now())
  ) OR embed.tier = 'code' AND NOT EXISTS (
    SELECT 1 FROM public.studio_code_versions v
    JOIN public.studio_code_projects p ON p.id = v.project_id
    WHERE v.id = p_version_id AND v.project_id = embed.project_id
      AND v.status IN ('verified', 'partial') AND v.build_hash IS NOT NULL
      AND p.template_id = 'vite-react' AND p.status = 'active'
      AND (p.expires_at IS NULL OR p.expires_at > now())
  ) THEN
    RAISE EXCEPTION 'studio embed: the version is not a built version of this project' USING ERRCODE = 'no_data_found';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.runs r
    WHERE r.id = p_run_id AND r.workspace_id = embed.workspace_id AND r.mission = 'studio-embed'
      AND r.parent_run_id IS NULL AND r.forked_from_seq IS NULL AND r.created_by = caller
      AND r.input->>'embedId' = p_embed_id::text
  ) OR NOT EXISTS (
    SELECT 1 FROM public.approvals a
    WHERE a.run_id = p_run_id
      AND a.workspace_id = embed.workspace_id
      AND a.status = 'approved'
      AND a.resolved_by IS NOT NULL
      AND a.action->>'kind' = 'studio-embed'
      AND a.action->>'embedId' = p_embed_id::text
      AND a.action->>'versionId' = p_version_id::text
      AND a.action->>'outputHash' = p_output_hash
  ) OR NOT EXISTS (
    SELECT 1 FROM public.run_events e
    WHERE e.run_id = p_run_id
      AND e.type = 'studio.embed.scanned'
      AND e.payload->>'verdict' = 'publish'
      AND e.payload->>'embedId' = p_embed_id::text
      AND e.payload->>'versionId' = p_version_id::text
      AND e.payload->>'outputHash' = p_output_hash
  ) OR EXISTS (
    SELECT 1 FROM public.run_events e
    WHERE e.run_id = p_run_id
      AND e.type = 'studio.embed.scanned'
      AND e.payload->>'verdict' <> 'publish'
  ) THEN
    RAISE EXCEPTION 'studio embed: activation needs a passing safety scan and the owner''s approval of these exact bytes in a studio-embed run'
      USING ERRCODE = '42501';
  END IF;
  IF p_files IS NULL OR jsonb_typeof(p_files) <> 'object' THEN
    RAISE EXCEPTION 'studio embed: the files are not a static build' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO file_count FROM jsonb_object_keys(p_files);
  SELECT count(*) INTO bad
  FROM jsonb_each(p_files) AS f(path, entry)
  WHERE f.path !~ '^(?!/)[a-z0-9][a-z0-9._/-]{0,119}$'
     OR f.path ~ '(^|/)\.{1,2}(/|$)'
     OR jsonb_typeof(f.entry) <> 'object'
     OR coalesce(f.entry->>'mediaType', '') NOT IN (
       'text/html; charset=utf-8', 'text/css; charset=utf-8', 'text/javascript; charset=utf-8',
       'application/json; charset=utf-8', 'text/plain; charset=utf-8', 'text/csv; charset=utf-8',
       'image/svg+xml'
     )
     OR f.entry->>'sha256' IS DISTINCT FROM encode(sha256(decode(coalesce(f.entry->>'base64', ''), 'base64')), 'hex');
  IF file_count < 1 OR file_count > 64 OR bad > 0 OR NOT (p_files ? 'index.html') THEN
    RAISE EXCEPTION 'studio embed: the files are not a static build' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(octet_length(decode(f.entry->>'base64', 'base64'))), 0)::integer,
         encode(sha256(convert_to(string_agg((f.entry->>'sha256') || '  ' || f.path, E'\n' ORDER BY f.path COLLATE "C"), 'UTF8')), 'hex')
  INTO total_bytes, computed
  FROM jsonb_each(p_files) AS f(path, entry);
  IF total_bytes < 1 OR total_bytes > 2097152 THEN
    RAISE EXCEPTION 'studio embed: the build is too large: % bytes', total_bytes USING ERRCODE = 'check_violation';
  END IF;
  IF computed <> p_output_hash THEN
    RAISE EXCEPTION 'studio embed: the output hash does not match the files' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('studio_embed_snapshots:' || embed.workspace_id::text, 0));
  fresh := NOT EXISTS (
    SELECT 1 FROM public.studio_embed_snapshots s
    WHERE s.workspace_id = embed.workspace_id AND s.output_hash = p_output_hash
  );
  IF embed.status = 'active' AND embed.output_hash IS NOT NULL AND embed.output_hash <> p_output_hash
     AND NOT EXISTS (
       SELECT 1 FROM public.studio_embeds e
       WHERE e.workspace_id = embed.workspace_id AND e.output_hash = embed.output_hash
         AND e.status = 'active' AND e.id <> embed.id
     ) THEN
    SELECT coalesce(max(s.bytes), 0) INTO freed FROM public.studio_embed_snapshots s
    WHERE s.workspace_id = embed.workspace_id AND s.output_hash = embed.output_hash;
  END IF;
  SELECT * INTO workspace_tier FROM public.studio_workspace_tier(embed.workspace_id);
  IF workspace_tier.is_demo AND fresh AND total_bytes > freed THEN
    PERFORM public.studio_require_storage(workspace_tier.github_user_id IS NULL, total_bytes - freed);
  END IF;
  INSERT INTO public.studio_embed_snapshots AS s (workspace_id, output_hash, files, bytes)
  VALUES (embed.workspace_id, p_output_hash, p_files, total_bytes)
  ON CONFLICT ON CONSTRAINT studio_embed_snapshots_pkey DO NOTHING;
  UPDATE public.studio_embeds e
  SET version_id = p_version_id, output_hash = p_output_hash, bytes = total_bytes,
      status = 'active', activated_run_id = p_run_id, updated_at = now()
  WHERE e.id = p_embed_id;
  RETURN QUERY
  SELECT e.id, e.workspace_id, e.project_id, e.tier, e.kind, e.version_id, e.deployment_url,
         e.origins, e.status, e.output_hash, e.bytes, e.activated_run_id, e.created_by,
         e.created_at, e.updated_at
  FROM public.studio_embeds e
  WHERE e.id = p_embed_id;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_embed_project_live(p_tier text, p_project_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT CASE
    WHEN p_tier = 'kit' THEN EXISTS (
      SELECT 1 FROM public.studio_projects p
      WHERE p.id = p_project_id AND p.status = 'active' AND (p.expires_at IS NULL OR p.expires_at > now())
    )
    ELSE EXISTS (
      SELECT 1 FROM public.studio_code_projects p
      WHERE p.id = p_project_id AND p.status = 'active' AND (p.expires_at IS NULL OR p.expires_at > now())
    )
  END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_studio_embed(p_embed_id uuid)
RETURNS TABLE (
  embed_id uuid, project_id uuid, kind text, version_id uuid, deployment_url text,
  origins text[], output_hash text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT e.id, e.project_id, e.kind, e.version_id, e.deployment_url, e.origins, e.output_hash
  FROM public.studio_embeds e
  WHERE e.id = p_embed_id AND e.status = 'active'
    AND public.studio_embed_project_live(e.tier, e.project_id);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION read_studio_embed_file(p_embed_id uuid, p_path text)
RETURNS TABLE (media_type text, sha256 text, body bytea)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  RETURN QUERY
  SELECT f.entry->>'mediaType', f.entry->>'sha256', decode(f.entry->>'base64', 'base64')
  FROM public.studio_embeds e
  JOIN public.studio_embed_snapshots s
    ON s.workspace_id = e.workspace_id AND s.output_hash = e.output_hash
  CROSS JOIN LATERAL (SELECT s.files -> p_path AS entry) f
  WHERE e.id = p_embed_id AND e.status = 'active' AND e.kind = 'static' AND f.entry IS NOT NULL
    AND public.studio_embed_project_live(e.tier, e.project_id);
END
$$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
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
  DELETE FROM public.studio_embeds e WHERE NOT public.studio_embed_project_live(e.tier, e.project_id);
  DELETE FROM public.studio_usage u WHERE u.expires_at < now() - interval '1 hour';
  RETURN QUERY SELECT runs_gone, projects_gone, links_gone;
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
    'studioEmbeds', (SELECT count(*) FROM public.studio_embeds e WHERE e.workspace_id = p_workspace_id),
    'studioEmbedSnapshots', (SELECT count(*) FROM public.studio_embed_snapshots s WHERE s.workspace_id = p_workspace_id),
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
ALTER FUNCTION studio_embed_quota_ok(uuid, uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_embed_defaults() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_embed_count_bytes() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_embed_release_snapshot() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_embed_project_removed() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION activate_studio_embed(uuid, uuid, uuid, text, jsonb) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_embed_project_live(text, uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION resolve_studio_embed(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION read_studio_embed_file(uuid, text) OWNER TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
ALTER FUNCTION run_retention_sweep() OWNER TO delegate_definer;
--> statement-breakpoint
RESET ROLE;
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
  studio_embed_quota_ok(uuid, uuid),
  studio_embed_defaults(),
  studio_embed_guard(),
  studio_embed_count_bytes(),
  studio_embed_release_snapshot(),
  studio_embed_project_removed(),
  activate_studio_embed(uuid, uuid, uuid, text, jsonb),
  studio_embed_project_live(text, uuid),
  resolve_studio_embed(uuid),
  read_studio_embed_file(uuid, text)
FROM PUBLIC;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  studio_embed_quota_ok(uuid, uuid),
  activate_studio_embed(uuid, uuid, uuid, text, jsonb),
  resolve_studio_embed(uuid),
  read_studio_embed_file(uuid, text)
TO delegate_app;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  resolve_studio_embed(uuid),
  read_studio_embed_file(uuid, text)
TO delegate_public_reader;
--> statement-breakpoint
RESET ROLE;
