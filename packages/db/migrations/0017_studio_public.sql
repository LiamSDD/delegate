DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'delegate_public_reader') THEN
    CREATE ROLE delegate_public_reader NOLOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO delegate_public_reader;
--> statement-breakpoint
CREATE TABLE "studio_public_links" (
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
	"scanner_version" text NOT NULL,
	"guest_subject" uuid NOT NULL,
	"address_hash" text NOT NULL,
	"reports" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"suspended_reason" text,
	"removed_at" timestamp with time zone,
	CONSTRAINT "studio_public_links_slug_unique" UNIQUE("slug"),
	CONSTRAINT "studio_public_links_run_unique" UNIQUE("run_id"),
	CONSTRAINT "studio_public_links_slug_format" CHECK ("studio_public_links"."slug" ~ '^[A-Za-z0-9_-]{22}$'),
	CONSTRAINT "studio_public_links_status_known" CHECK ("studio_public_links"."status" in ('live', 'suspended', 'expired', 'removed')),
	CONSTRAINT "studio_public_links_hash_format" CHECK ("studio_public_links"."spec_hash" ~ '^[0-9a-f]{64}$' and "studio_public_links"."output_hash" ~ '^[0-9a-f]{64}$' and "studio_public_links"."address_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_public_links_kit_version_format" CHECK ("studio_public_links"."kit_version" ~ '^[0-9]{1,4}(\.[0-9]{1,4}){2}$'),
	CONSTRAINT "studio_public_links_scanner_version_format" CHECK ("studio_public_links"."scanner_version" ~ '^[0-9]{1,4}(\.[0-9]{1,4}){2}$'),
	CONSTRAINT "studio_public_links_reports_nonnegative" CHECK ("studio_public_links"."reports" >= 0),
	CONSTRAINT "studio_public_links_expiry_within_72h" CHECK ("studio_public_links"."expires_at" > "studio_public_links"."created_at" and "studio_public_links"."expires_at" <= "studio_public_links"."created_at" + interval '72 hours'),
	CONSTRAINT "studio_public_links_suspended_reason_length" CHECK ("studio_public_links"."suspended_reason" is null or char_length("studio_public_links"."suspended_reason") <= 200)
);
--> statement-breakpoint
ALTER TABLE "studio_public_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "studio_public_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"link_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"reporter_hash" text NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_public_reports_link_reporter_unique" UNIQUE("link_id","reporter_hash"),
	CONSTRAINT "studio_public_reports_reporter_format" CHECK ("studio_public_reports"."reporter_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_public_reports_reason_known" CHECK ("studio_public_reports"."reason" in ('phishing', 'scam', 'malware', 'impersonation', 'illegal', 'other')),
	CONSTRAINT "studio_public_reports_note_length" CHECK ("studio_public_reports"."note" is null or char_length("studio_public_reports"."note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "studio_public_reports" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "studio_public_links" ADD CONSTRAINT "studio_public_links_project_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_projects"("id","workspace_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_public_links" ADD CONSTRAINT "studio_public_links_version_fk" FOREIGN KEY ("version_id","project_id") REFERENCES "public"."studio_versions"("id","project_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_public_links" ADD CONSTRAINT "studio_public_links_run_fk" FOREIGN KEY ("run_id","workspace_id") REFERENCES "public"."runs"("id","workspace_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_public_reports" ADD CONSTRAINT "studio_public_reports_link_fk" FOREIGN KEY ("link_id") REFERENCES "public"."studio_public_links"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "studio_public_links_project_idx" ON "studio_public_links" USING btree ("project_id","status");
--> statement-breakpoint
CREATE INDEX "studio_public_links_guest_idx" ON "studio_public_links" USING btree ("guest_subject","created_at");
--> statement-breakpoint
CREATE INDEX "studio_public_links_address_idx" ON "studio_public_links" USING btree ("address_hash","created_at");
--> statement-breakpoint
CREATE INDEX "studio_public_links_live_idx" ON "studio_public_links" USING btree ("status","expires_at");
--> statement-breakpoint
CREATE POLICY "studio_public_links_select" ON "studio_public_links" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("studio_public_links"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_public_links_definer_select" ON "studio_public_links" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "studio_public_links_definer_insert" ON "studio_public_links" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "studio_public_links_definer_update" ON "studio_public_links" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "studio_public_links_definer_delete" ON "studio_public_links" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "studio_public_reports_select" ON "studio_public_reports" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("studio_public_reports"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_public_reports_definer_select" ON "studio_public_reports" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "studio_public_reports_definer_insert" ON "studio_public_reports" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "studio_public_reports_definer_delete" ON "studio_public_reports" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);
--> statement-breakpoint
ALTER TABLE studio_public_links FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_public_reports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT (id, project_id, workspace_id, version_id, slug, status, spec_hash, output_hash, kit_version, run_id, scanner_version, reports, created_at, expires_at, suspended_reason, removed_at) ON TABLE studio_public_links TO delegate_app;
--> statement-breakpoint
GRANT SELECT (id, link_id, workspace_id, reason, created_at) ON TABLE studio_public_reports TO delegate_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON TABLE studio_public_links TO delegate_definer;
--> statement-breakpoint
GRANT UPDATE (status, reports, suspended_reason, removed_at) ON TABLE studio_public_links TO delegate_definer;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON TABLE studio_public_reports TO delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_public_address_hash(p_address text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT encode(sha256(convert_to('studio-public-address' || chr(10) || p_address, 'UTF8')), 'hex');
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION publish_public_link(
  p_project_id uuid,
  p_version_id uuid,
  p_run_id uuid,
  p_spec_hash text,
  p_output_hash text,
  p_kit_version text,
  p_scanner_version text,
  p_slug text,
  p_address text
)
RETURNS SETOF studio_public_links
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  caller uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  project public.studio_projects%ROWTYPE;
  address text := lower(btrim(coalesce(p_address, '')));
  address_digest text;
  counted integer;
  expiry timestamptz;
  created public.studio_public_links%ROWTYPE;
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION 'public link: studio project not found' USING ERRCODE = '42501';
  END IF;
  IF address = '' OR address = 'unknown' OR address !~ '^[0-9a-f.:/]{3,64}$' THEN
    RAISE EXCEPTION 'public link: the visitor address is not known' USING ERRCODE = '22023';
  END IF;
  address_digest := public.studio_public_address_hash(address);
  SELECT * INTO project FROM public.studio_projects p WHERE p.id = p_project_id FOR UPDATE;
  IF NOT FOUND OR coalesce(public.app_workspace_role(project.workspace_id), '') NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'public link: studio project not found' USING ERRCODE = '42501';
  END IF;
  IF project.status <> 'active' OR (project.expires_at IS NOT NULL AND project.expires_at <= now()) THEN
    RAISE EXCEPTION 'public link: the project is archived or expired' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.studio_versions v
    WHERE v.id = p_version_id AND v.project_id = p_project_id
      AND v.spec_hash = p_spec_hash
      AND (v.kit_version <> p_kit_version OR v.output_hash = p_output_hash)
      AND v.status <> 'scaffold'
  ) THEN
    RAISE EXCEPTION 'public link: only a kit version of this project with these exact hashes can be public'
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('studio_public_publish', 0));
  IF EXISTS (
    SELECT 1 FROM public.studio_public_links s
    WHERE s.status = 'suspended'
      AND (s.project_id = p_project_id OR s.spec_hash = p_spec_hash OR s.guest_subject = caller)
  ) THEN
    RAISE EXCEPTION 'public link: a page of this project or author was taken down, so it cannot be published again'
      USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.runs r
    WHERE r.id = p_run_id AND r.workspace_id = project.workspace_id AND r.mission = 'studio-public'
      AND r.parent_run_id IS NULL AND r.forked_from_seq IS NULL AND r.created_by = caller
  ) OR NOT EXISTS (
    SELECT 1 FROM public.approvals a
    WHERE a.run_id = p_run_id
      AND a.workspace_id = project.workspace_id
      AND a.status = 'approved'
      AND a.resolved_by IS NOT NULL
      AND a.action->>'kind' = 'studio-public'
      AND a.action->>'projectId' = p_project_id::text
      AND a.action->>'versionId' = p_version_id::text
      AND a.action->>'specHash' = p_spec_hash
      AND a.action->>'outputHash' = p_output_hash
      AND a.action->>'kitVersion' = p_kit_version
  ) OR NOT EXISTS (
    SELECT 1 FROM public.run_events e
    WHERE e.run_id = p_run_id
      AND e.type = 'studio.public.scanned'
      AND e.payload->>'verdict' = 'publish'
      AND e.payload->>'specHash' = p_spec_hash
      AND e.payload->>'outputHash' = p_output_hash
      AND e.payload->>'kitVersion' = p_kit_version
      AND e.payload->>'scannerVersion' = p_scanner_version
  ) OR EXISTS (
    SELECT 1 FROM public.run_events e
    WHERE e.run_id = p_run_id
      AND e.type = 'studio.public.scanned'
      AND e.payload->>'verdict' <> 'publish'
  ) THEN
    RAISE EXCEPTION 'public link: publishing needs a passing safety scan and the author''s approval of these exact bytes in a studio-public run'
      USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.studio_public_links s WHERE s.run_id = p_run_id) THEN
    RAISE EXCEPTION 'public link: this approval was already used' USING ERRCODE = 'unique_violation';
  END IF;
  SELECT count(*) INTO counted FROM public.studio_public_links s
  WHERE s.guest_subject = caller AND s.status = 'live' AND s.expires_at > now();
  IF counted >= 2 THEN
    RAISE EXCEPTION 'public link limit reached: 2 live links per guest' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO counted FROM public.studio_public_links s
  WHERE s.address_hash = address_digest AND s.status = 'live' AND s.expires_at > now();
  IF counted >= 3 THEN
    RAISE EXCEPTION 'public link limit reached: 3 live links per address' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO counted FROM public.studio_public_links s
  WHERE s.status = 'live' AND s.expires_at > now();
  IF counted >= 300 THEN
    RAISE EXCEPTION 'public link limit reached: 300 live links in all' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO counted FROM public.studio_public_links s
  WHERE s.guest_subject = caller AND s.created_at > now() - interval '1 day';
  IF counted >= 3 THEN
    RAISE EXCEPTION 'public link quota reached: 3 links a day per guest' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO counted FROM public.studio_public_links s
  WHERE s.address_hash = address_digest AND s.created_at > now() - interval '1 day';
  IF counted >= 4 THEN
    RAISE EXCEPTION 'public link quota reached: 4 links a day per address' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO counted FROM public.studio_public_links s
  WHERE s.created_at > now() - interval '1 day';
  IF counted >= 150 THEN
    RAISE EXCEPTION 'public link quota reached: 150 links a day in all' USING ERRCODE = 'check_violation';
  END IF;
  expiry := least(now() + interval '72 hours', coalesce(project.expires_at, 'infinity'));
  IF expiry <= now() + interval '1 minute' THEN
    RAISE EXCEPTION 'public link: the project expires too soon to publish' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.studio_public_links (
    project_id, workspace_id, version_id, slug, status, spec_hash, output_hash, kit_version, run_id,
    scanner_version, guest_subject, address_hash, created_at, expires_at
  )
  VALUES (
    p_project_id, project.workspace_id, p_version_id, p_slug, 'live', p_spec_hash, p_output_hash,
    p_kit_version, p_run_id, p_scanner_version, caller, address_digest, now(), expiry
  )
  RETURNING * INTO created;
  RETURN NEXT created;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION remove_public_link(p_link_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.studio_public_links%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.studio_public_links s WHERE s.id = p_link_id FOR UPDATE;
  IF NOT FOUND
     OR coalesce(public.app_workspace_role(hit.workspace_id), '') NOT IN ('owner', 'admin', 'operator')
     OR hit.status <> 'live' THEN
    RETURN false;
  END IF;
  UPDATE public.studio_public_links SET status = 'removed', removed_at = now() WHERE id = hit.id;
  RETURN true;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_public_link(p_slug text)
RETURNS TABLE (
  link_id uuid,
  slug text,
  project_id uuid,
  version_id uuid,
  workspace_id uuid,
  spec_hash text,
  output_hash text,
  kit_version text,
  run_id uuid,
  reports integer,
  created_at timestamptz,
  expires_at timestamptz,
  spec jsonb,
  blobs jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_slug IS NULL OR p_slug !~ '^[A-Za-z0-9_-]{22}$' THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT s.id, s.slug, s.project_id, s.version_id, s.workspace_id, s.spec_hash, s.output_hash,
         s.kit_version, s.run_id, s.reports, s.created_at, s.expires_at, v.spec,
         coalesce((
           SELECT jsonb_agg(jsonb_build_object(
                    'sha256', b.sha256, 'mediaType', b.media_type, 'bytes', encode(b.bytes, 'base64')
                  ) ORDER BY b.sha256)
           FROM public.studio_blobs b
           WHERE b.project_id = s.project_id
             AND b.sha256 IN (
               SELECT d->>'blobSha256' FROM jsonb_array_elements(coalesce(v.spec->'datasets', '[]'::jsonb)) d
             )
         ), '[]'::jsonb)
  FROM public.studio_public_links s
  JOIN public.studio_projects p ON p.id = s.project_id
  JOIN public.studio_versions v ON v.id = s.version_id AND v.project_id = s.project_id
  WHERE s.slug = p_slug
    AND s.status = 'live'
    AND s.expires_at > now()
    AND p.status = 'active'
    AND (p.expires_at IS NULL OR p.expires_at > now())
    AND v.spec_hash = s.spec_hash;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION report_public_link(
  p_slug text,
  p_reporter text,
  p_reason text,
  p_note text
)
RETURNS TABLE (recorded boolean, suspended boolean, limited boolean)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  reporter text := lower(btrim(coalesce(p_reporter, '')));
  hit public.studio_public_links%ROWTYPE;
  digest text;
  inserted integer := 0;
  reporters integer;
  allowance record;
BEGIN
  IF p_slug IS NULL OR p_slug !~ '^[A-Za-z0-9_-]{22}$'
     OR reporter = '' OR reporter = 'unknown' OR reporter !~ '^[0-9a-f.:/]{3,64}$'
     OR p_reason IS NULL OR p_reason NOT IN ('phishing', 'scam', 'malware', 'impersonation', 'illegal', 'other') THEN
    RETURN QUERY SELECT false, false, false;
    RETURN;
  END IF;
  SELECT * INTO allowance FROM public.take_studio_quota(
    'public.report.reporter.day',
    encode(sha256(convert_to('studio-public-reporter' || chr(10) || reporter, 'UTF8')), 'hex'),
    86400,
    5,
    1
  );
  IF NOT allowance.allowed THEN
    RETURN QUERY SELECT false, false, true;
    RETURN;
  END IF;
  SELECT * INTO hit FROM public.studio_public_links s WHERE s.slug = p_slug FOR UPDATE;
  IF NOT FOUND OR hit.status NOT IN ('live', 'suspended') THEN
    RETURN QUERY SELECT false, false, false;
    RETURN;
  END IF;
  digest := encode(sha256(convert_to(hit.id::text || chr(10) || reporter, 'UTF8')), 'hex');
  SELECT count(*) INTO reporters FROM public.studio_public_reports r WHERE r.link_id = hit.id;
  IF reporters < 50 THEN
    INSERT INTO public.studio_public_reports (link_id, workspace_id, reporter_hash, reason, note)
    VALUES (hit.id, hit.workspace_id, digest, p_reason, nullif(left(btrim(coalesce(p_note, '')), 500), ''))
    ON CONFLICT (link_id, reporter_hash) DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
  END IF;
  SELECT count(*) INTO reporters FROM public.studio_public_reports r WHERE r.link_id = hit.id;
  UPDATE public.studio_public_links
  SET reports = reporters,
      status = CASE WHEN status = 'live' AND reporters >= 3 THEN 'suspended' ELSE status END,
      suspended_reason = CASE
        WHEN status = 'live' AND reporters >= 3 THEN 'Reported by several visitors'
        ELSE suspended_reason
      END
  WHERE id = hit.id;
  RETURN QUERY SELECT inserted > 0, (hit.status = 'suspended' OR reporters >= 3), false;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION takedown_public_link(p_slug text, p_reason text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.studio_public_links%ROWTYPE;
  why text := left(coalesce(nullif(btrim(p_reason), ''), 'Taken down by the operator'), 200);
BEGIN
  SELECT * INTO hit FROM public.studio_public_links s
  WHERE s.slug = p_slug AND s.status IN ('live', 'suspended', 'removed')
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  UPDATE public.studio_public_links SET status = 'suspended', suspended_reason = why WHERE id = hit.id;
  UPDATE public.studio_public_links
  SET status = 'suspended', suspended_reason = why
  WHERE guest_subject = hit.guest_subject AND status = 'live';
  RETURN true;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION restore_public_link(p_slug text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.studio_public_links%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.studio_public_links s
  WHERE s.slug = p_slug AND s.status = 'suspended' AND s.expires_at > now()
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  DELETE FROM public.studio_public_reports r WHERE r.link_id = hit.id;
  UPDATE public.studio_public_links
  SET status = 'live', reports = 0, suspended_reason = NULL
  WHERE id = hit.id;
  RETURN true;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION run_public_link_sweep()
RETURNS TABLE (expired_links integer, deleted_links integer)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  expired integer;
  deleted integer;
BEGIN
  UPDATE public.studio_public_links SET status = 'expired'
  WHERE status IN ('live', 'suspended') AND expires_at <= now();
  GET DIAGNOSTICS expired = ROW_COUNT;
  DELETE FROM public.studio_public_links
  WHERE expires_at <= now() - interval '7 days';
  GET DIAGNOSTICS deleted = ROW_COUNT;
  RETURN QUERY SELECT expired, deleted;
END
$$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION publish_public_link(uuid, uuid, uuid, text, text, text, text, text, text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION remove_public_link(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION resolve_public_link(text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION report_public_link(text, text, text, text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION takedown_public_link(text, text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION restore_public_link(text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION run_public_link_sweep() OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION studio_public_address_hash(text) OWNER TO delegate_definer;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  studio_public_address_hash(text),
  publish_public_link(uuid, uuid, uuid, text, text, text, text, text, text),
  remove_public_link(uuid),
  resolve_public_link(text),
  report_public_link(text, text, text, text),
  takedown_public_link(text, text),
  restore_public_link(text),
  run_public_link_sweep()
FROM PUBLIC;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  publish_public_link(uuid, uuid, uuid, text, text, text, text, text, text),
  remove_public_link(uuid),
  resolve_public_link(text),
  report_public_link(text, text, text, text),
  run_public_link_sweep()
TO delegate_app;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  takedown_public_link(text, text),
  restore_public_link(text),
  run_public_link_sweep()
TO delegate_maintenance;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  resolve_public_link(text),
  report_public_link(text, text, text, text)
TO delegate_public_reader;
--> statement-breakpoint
RESET ROLE;
