CREATE TABLE "hosted_apps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"tier" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'deploying' NOT NULL,
	"vercel_project_id" text,
	"url" text,
	"version_id" uuid,
	"version_number" integer,
	"deployment_id" text,
	"last_error" text,
	"address_hash" text NOT NULL,
	"claim_secret" text,
	"claim_issued_at" timestamp with time zone,
	"claimed_at" timestamp with time zone,
	"suspended_at" timestamp with time zone,
	"suspend_reason" text,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_deploy_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hosted_apps_project_unique" UNIQUE("project_id"),
	CONSTRAINT "hosted_apps_name_unique" UNIQUE("name"),
	CONSTRAINT "hosted_apps_tier_known" CHECK ("tier" IN ('kit', 'code')),
	CONSTRAINT "hosted_apps_name_format" CHECK ("name" ~ '^dlg-[a-z0-9]([a-z0-9-]{0,58}[a-z0-9])?$'),
	CONSTRAINT "hosted_apps_status_known" CHECK ("status" IN ('deploying', 'live', 'failed', 'suspended', 'claimed')),
	CONSTRAINT "hosted_apps_vercel_id_length" CHECK ("vercel_project_id" IS NULL OR char_length("vercel_project_id") BETWEEN 1 AND 100),
	CONSTRAINT "hosted_apps_url_https" CHECK ("url" IS NULL OR (char_length("url") <= 300 AND "url" ~ '^https://[a-z0-9.-]+$')),
	CONSTRAINT "hosted_apps_version_number" CHECK ("version_number" IS NULL OR "version_number" >= 0),
	CONSTRAINT "hosted_apps_deployment_id_length" CHECK ("deployment_id" IS NULL OR char_length("deployment_id") BETWEEN 1 AND 100),
	CONSTRAINT "hosted_apps_error_length" CHECK ("last_error" IS NULL OR char_length("last_error") BETWEEN 1 AND 500),
	CONSTRAINT "hosted_apps_address_format" CHECK ("address_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "hosted_apps_claim_secret_length" CHECK ("claim_secret" IS NULL OR char_length("claim_secret") BETWEEN 1 AND 1024),
	CONSTRAINT "hosted_apps_suspend_reason_length" CHECK ("suspend_reason" IS NULL OR char_length("suspend_reason") BETWEEN 1 AND 200),
	CONSTRAINT "hosted_apps_live_fields" CHECK ("status" <> 'live' OR ("vercel_project_id" IS NOT NULL AND "url" IS NOT NULL)),
	CONSTRAINT "hosted_apps_claimed_fields" CHECK (("status" = 'claimed') = ("claimed_at" IS NOT NULL)),
	CONSTRAINT "hosted_apps_suspended_fields" CHECK (("status" = 'suspended') = ("suspended_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "hosted_apps" ADD CONSTRAINT "hosted_apps_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hosted_apps" ADD CONSTRAINT "hosted_apps_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "hosted_apps_workspace_idx" ON "hosted_apps" USING btree ("workspace_id");
--> statement-breakpoint
CREATE INDEX "hosted_apps_address_idx" ON "hosted_apps" USING btree ("address_hash");
--> statement-breakpoint
ALTER TABLE hosted_apps ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE hosted_apps FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "hosted_apps_select" ON "hosted_apps" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "hosted_apps_update" ON "hosted_apps" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator') AND "status" IN ('deploying', 'live', 'failed')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator') AND "status" IN ('deploying', 'live', 'failed'));
--> statement-breakpoint
CREATE POLICY "hosted_apps_definer_select" ON "hosted_apps" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "hosted_apps_definer_insert" ON "hosted_apps" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "hosted_apps_definer_update" ON "hosted_apps" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "hosted_apps_definer_delete" ON "hosted_apps" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);
--> statement-breakpoint
GRANT SELECT (id, workspace_id, project_id, tier, name, status, vercel_project_id, url, version_id, version_number, deployment_id, last_error, claim_issued_at, claimed_at, suspended_at, suspend_reason, created_by, created_at, last_deploy_at, updated_at) ON TABLE hosted_apps TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (name, status, vercel_project_id, url, version_id, version_number, deployment_id, last_error, last_deploy_at, claim_secret, claim_issued_at, updated_at) ON TABLE hosted_apps TO delegate_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE hosted_apps TO delegate_definer;
--> statement-breakpoint
CREATE TABLE "hosted_app_deploys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"app_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"version_number" integer NOT NULL,
	"trigger" text NOT NULL,
	"status" text DEFAULT 'uploading' NOT NULL,
	"deployment_id" text,
	"url" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hosted_app_deploys_trigger_known" CHECK ("trigger" IN ('host', 'auto', 'manual')),
	CONSTRAINT "hosted_app_deploys_status_known" CHECK ("status" IN ('uploading', 'building', 'ready', 'failed', 'blocked')),
	CONSTRAINT "hosted_app_deploys_version_number" CHECK ("version_number" >= 0),
	CONSTRAINT "hosted_app_deploys_deployment_id_length" CHECK ("deployment_id" IS NULL OR char_length("deployment_id") BETWEEN 1 AND 100),
	CONSTRAINT "hosted_app_deploys_url_https" CHECK ("url" IS NULL OR (char_length("url") <= 300 AND "url" ~ '^https://[a-z0-9.-]+$')),
	CONSTRAINT "hosted_app_deploys_error_length" CHECK ("error" IS NULL OR char_length("error") BETWEEN 1 AND 500),
	CONSTRAINT "hosted_app_deploys_ready_fields" CHECK ("status" <> 'ready' OR ("deployment_id" IS NOT NULL AND "url" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "hosted_app_deploys" ADD CONSTRAINT "hosted_app_deploys_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."hosted_apps"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hosted_app_deploys" ADD CONSTRAINT "hosted_app_deploys_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "hosted_app_deploys_app_idx" ON "hosted_app_deploys" USING btree ("app_id", "created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "hosted_app_deploys_auto_once" ON "hosted_app_deploys" USING btree ("app_id", "version_id") WHERE "trigger" = 'auto';
--> statement-breakpoint
ALTER TABLE hosted_app_deploys ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE hosted_app_deploys FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "hosted_app_deploys_select" ON "hosted_app_deploys" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "hosted_app_deploys_update" ON "hosted_app_deploys" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "hosted_app_deploys_definer_select" ON "hosted_app_deploys" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "hosted_app_deploys_definer_insert" ON "hosted_app_deploys" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT ON TABLE hosted_app_deploys TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (status, deployment_id, url, error, updated_at) ON TABLE hosted_app_deploys TO delegate_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE hosted_app_deploys TO delegate_definer;
--> statement-breakpoint
CREATE TABLE "hosted_app_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"app_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"reporter_hash" text NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hosted_app_reports_app_reporter_unique" UNIQUE("app_id", "reporter_hash"),
	CONSTRAINT "hosted_app_reports_reporter_format" CHECK ("reporter_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "hosted_app_reports_reason_known" CHECK ("reason" IN ('phishing', 'scam', 'malware', 'impersonation', 'illegal', 'other')),
	CONSTRAINT "hosted_app_reports_note_length" CHECK ("note" IS NULL OR char_length("note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "hosted_app_reports" ADD CONSTRAINT "hosted_app_reports_app_fk" FOREIGN KEY ("app_id") REFERENCES "public"."hosted_apps"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "hosted_app_reports" ADD CONSTRAINT "hosted_app_reports_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE hosted_app_reports ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE hosted_app_reports FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "hosted_app_reports_definer_select" ON "hosted_app_reports" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "hosted_app_reports_definer_insert" ON "hosted_app_reports" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "hosted_app_reports_definer_delete" ON "hosted_app_reports" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON TABLE hosted_app_reports TO delegate_definer;
--> statement-breakpoint
GRANT UPDATE (expires_at) ON TABLE studio_code_projects TO delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION hosted_app_address_hash(p_address text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $$
  SELECT encode(sha256(convert_to('hosted-app-address' || chr(10) || p_address, 'UTF8')), 'hex');
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION hosted_app_keep_project(p_tier text, p_project_id uuid, p_keep boolean)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_tier = 'kit' THEN
    UPDATE public.studio_projects p
    SET expires_at = CASE
      WHEN p_keep OR NOT w.is_demo OR w.retention_days IS NULL THEN NULL
      ELSE now() + make_interval(days => w.retention_days)
    END
    FROM public.workspaces w
    WHERE p.id = p_project_id AND w.id = p.workspace_id;
  ELSE
    UPDATE public.studio_code_projects p
    SET expires_at = CASE
      WHEN p_keep OR NOT w.is_demo OR w.retention_days IS NULL THEN NULL
      ELSE now() + make_interval(days => w.retention_days)
    END
    FROM public.workspaces w
    WHERE p.id = p_project_id AND w.id = p.workspace_id;
  END IF;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION host_studio_app(
  p_project_id uuid,
  p_tier text,
  p_name text,
  p_address text
)
RETURNS SETOF hosted_apps
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  caller uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  address text := lower(btrim(coalesce(p_address, '')));
  address_digest text;
  target_workspace uuid;
  project_expiry timestamptz;
  counted integer;
  created public.hosted_apps%ROWTYPE;
BEGIN
  IF caller IS NULL OR p_project_id IS NULL OR p_tier IS NULL OR p_tier NOT IN ('kit', 'code') THEN
    RAISE EXCEPTION 'hosted app: studio project not found' USING ERRCODE = '42501';
  END IF;
  IF address = '' OR address = 'unknown' OR address !~ '^[0-9a-f.:/]{3,64}$' THEN
    RAISE EXCEPTION 'hosted app: the visitor address is not known' USING ERRCODE = '22023';
  END IF;
  address_digest := public.hosted_app_address_hash(address);
  IF p_tier = 'kit' THEN
    SELECT p.workspace_id, p.expires_at INTO target_workspace, project_expiry
    FROM public.studio_projects p WHERE p.id = p_project_id AND p.status = 'active' FOR UPDATE;
  ELSE
    SELECT p.workspace_id, p.expires_at INTO target_workspace, project_expiry
    FROM public.studio_code_projects p WHERE p.id = p_project_id AND p.status = 'active' FOR UPDATE;
  END IF;
  IF target_workspace IS NULL
    OR coalesce(public.app_workspace_role(target_workspace), '') NOT IN ('owner', 'admin', 'operator')
    OR (project_expiry IS NOT NULL AND project_expiry <= now()) THEN
    RAISE EXCEPTION 'hosted app: studio project not found' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('delegate.hosted_apps', 0));
  IF EXISTS (
    SELECT 1 FROM public.hosted_apps h
    WHERE h.status = 'suspended'
      AND (h.project_id = p_project_id OR h.created_by = caller OR h.address_hash = address_digest)
  ) THEN
    RAISE EXCEPTION 'hosted app: an app of this project or author was suspended, so it cannot be hosted again'
      USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.hosted_apps h WHERE h.project_id = p_project_id) THEN
    RAISE EXCEPTION 'hosted app: this project is already hosted' USING ERRCODE = 'unique_violation';
  END IF;
  SELECT count(*) INTO counted FROM public.hosted_apps h
  WHERE h.workspace_id = target_workspace AND h.status <> 'claimed';
  IF counted >= 3 THEN
    RAISE EXCEPTION 'hosted app limit reached: 3 hosted apps per workspace' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO counted FROM public.hosted_apps h
  WHERE h.address_hash = address_digest AND h.status <> 'claimed';
  IF counted >= 5 THEN
    RAISE EXCEPTION 'hosted app limit reached: 5 hosted apps per address' USING ERRCODE = 'check_violation';
  END IF;
  SELECT count(*) INTO counted FROM public.hosted_apps h WHERE h.status <> 'claimed';
  IF counted >= 180 THEN
    RAISE EXCEPTION 'hosted app limit reached: 180 hosted apps in all' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.hosted_apps (workspace_id, project_id, tier, name, status, address_hash, created_by)
  VALUES (target_workspace, p_project_id, p_tier, p_name, 'deploying', address_digest, caller)
  RETURNING * INTO created;
  PERFORM public.hosted_app_keep_project(p_tier, p_project_id, true);
  RETURN NEXT created;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION begin_hosted_deploy(
  p_app_id uuid,
  p_version_id uuid,
  p_version_number integer,
  p_trigger text,
  p_address text,
  p_blocked_reason text
)
RETURNS SETOF hosted_app_deploys
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  caller uuid := nullif(current_setting('app.user_id', true), '')::uuid;
  address text := lower(btrim(coalesce(p_address, '')));
  hit public.hosted_apps%ROWTYPE;
  counted integer;
  allowance record;
  created public.hosted_app_deploys%ROWTYPE;
BEGIN
  IF caller IS NULL OR p_app_id IS NULL OR p_version_id IS NULL OR p_trigger NOT IN ('host', 'auto', 'manual') THEN
    RAISE EXCEPTION 'hosted app: not found' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO hit FROM public.hosted_apps h WHERE h.id = p_app_id FOR UPDATE;
  IF NOT FOUND OR coalesce(public.app_workspace_role(hit.workspace_id), '') NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'hosted app: not found' USING ERRCODE = '42501';
  END IF;
  IF hit.status IN ('suspended', 'claimed') THEN
    RAISE EXCEPTION 'hosted app: a suspended or claimed app is not redeployed by Delegate' USING ERRCODE = 'check_violation';
  END IF;
  IF p_trigger = 'auto' AND EXISTS (
    SELECT 1 FROM public.hosted_app_deploys d
    WHERE d.app_id = p_app_id AND d.version_id = p_version_id AND d.trigger = 'auto'
  ) THEN
    RETURN;
  END IF;
  IF p_blocked_reason IS NOT NULL THEN
    INSERT INTO public.hosted_app_deploys (app_id, workspace_id, version_id, version_number, trigger, status, error)
    VALUES (p_app_id, hit.workspace_id, p_version_id, p_version_number, p_trigger, 'blocked', left(p_blocked_reason, 500))
    RETURNING * INTO created;
    RETURN NEXT created;
    RETURN;
  END IF;
  IF address = '' OR address = 'unknown' OR address !~ '^[0-9a-f.:/]{3,64}$' THEN
    address := 'app:' || hit.address_hash;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('delegate.hosted_deploys', 0));
  SELECT count(*) INTO counted FROM public.hosted_app_deploys d
  WHERE d.workspace_id = hit.workspace_id AND d.status <> 'blocked' AND d.created_at > now() - interval '1 day';
  IF counted >= 10 THEN
    RAISE EXCEPTION 'hosted app limit reached: 10 deploys a day per workspace' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO allowance FROM public.take_studio_quota(
    'hosted.deploy.address.day', public.hosted_app_address_hash(address), 86400, 15, 1
  );
  IF NOT allowance.allowed THEN
    RAISE EXCEPTION 'hosted app limit reached: 15 deploys a day per address' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO allowance FROM public.take_studio_quota('hosted.deploy.day', 'all', 86400, 90, 1);
  IF NOT allowance.allowed THEN
    RAISE EXCEPTION 'hosted app limit reached: 90 deploys a day in all' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.hosted_app_deploys (app_id, workspace_id, version_id, version_number, trigger, status)
  VALUES (p_app_id, hit.workspace_id, p_version_id, p_version_number, p_trigger, 'uploading')
  RETURNING * INTO created;
  RETURN NEXT created;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION unhost_studio_app(p_app_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.hosted_apps%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.hosted_apps h WHERE h.id = p_app_id FOR UPDATE;
  IF NOT FOUND OR coalesce(public.app_workspace_role(hit.workspace_id), '') NOT IN ('owner', 'admin', 'operator') THEN
    RETURN false;
  END IF;
  IF hit.status = 'suspended' THEN
    RAISE EXCEPTION 'hosted app: a suspended app cannot be unhosted' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.hosted_apps h WHERE h.id = p_app_id;
  PERFORM public.hosted_app_keep_project(hit.tier, hit.project_id, false);
  INSERT INTO public.audit_log (workspace_id, actor_type, actor_id, action, target, decision, details)
  VALUES (
    hit.workspace_id, 'user', nullif(current_setting('app.user_id', true), '')::uuid, 'studio.app_unhosted',
    'studio-project:' || hit.project_id::text, 'n/a', jsonb_build_object('name', hit.name, 'status', hit.status)
  );
  RETURN true;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION report_hosted_app(
  p_app_id uuid,
  p_reporter text,
  p_reason text,
  p_note text
)
RETURNS TABLE (recorded boolean, suspended boolean, limited boolean, vercel_project_id text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  reporter text := lower(btrim(coalesce(p_reporter, '')));
  hit public.hosted_apps%ROWTYPE;
  digest text;
  inserted integer := 0;
  reporters integer;
  allowance record;
BEGIN
  IF p_app_id IS NULL
     OR reporter = '' OR reporter = 'unknown' OR reporter !~ '^[0-9a-f.:/]{3,64}$'
     OR p_reason IS NULL OR p_reason NOT IN ('phishing', 'scam', 'malware', 'impersonation', 'illegal', 'other') THEN
    RETURN QUERY SELECT false, false, false, NULL::text;
    RETURN;
  END IF;
  SELECT * INTO allowance FROM public.take_studio_quota(
    'hosted.report.reporter.day',
    encode(sha256(convert_to('hosted-app-reporter' || chr(10) || reporter, 'UTF8')), 'hex'),
    86400,
    5,
    1
  );
  IF NOT allowance.allowed THEN
    RETURN QUERY SELECT false, false, true, NULL::text;
    RETURN;
  END IF;
  SELECT * INTO hit FROM public.hosted_apps h WHERE h.id = p_app_id FOR UPDATE;
  IF NOT FOUND OR hit.status NOT IN ('deploying', 'live', 'failed') THEN
    RETURN QUERY SELECT false, false, false, NULL::text;
    RETURN;
  END IF;
  digest := encode(sha256(convert_to(hit.id::text || chr(10) || reporter, 'UTF8')), 'hex');
  SELECT count(*) INTO reporters FROM public.hosted_app_reports r WHERE r.app_id = hit.id;
  IF reporters < 50 THEN
    INSERT INTO public.hosted_app_reports (app_id, workspace_id, reporter_hash, reason, note)
    VALUES (hit.id, hit.workspace_id, digest, p_reason, nullif(left(btrim(coalesce(p_note, '')), 500), ''))
    ON CONFLICT (app_id, reporter_hash) DO NOTHING;
    GET DIAGNOSTICS inserted = ROW_COUNT;
  END IF;
  SELECT count(*) INTO reporters FROM public.hosted_app_reports r WHERE r.app_id = hit.id;
  IF reporters >= 3 THEN
    UPDATE public.hosted_apps h
    SET status = 'suspended', suspended_at = now(), suspend_reason = 'three reports', updated_at = now()
    WHERE h.id = hit.id;
    RETURN QUERY SELECT inserted > 0, true, false, hit.vercel_project_id;
    RETURN;
  END IF;
  RETURN QUERY SELECT inserted > 0, false, false, NULL::text;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_hosted_app(p_app_id uuid)
RETURNS TABLE (name text, url text, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT h.name, h.url, h.status FROM public.hosted_apps h WHERE h.id = p_app_id;
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION hosted_app_claim_secret(p_app_id uuid)
RETURNS TABLE (sealed text, issued_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT h.claim_secret, h.claim_issued_at FROM public.hosted_apps h
  WHERE h.id = p_app_id AND h.status IN ('deploying', 'live', 'failed')
    AND h.claim_secret IS NOT NULL AND h.claim_issued_at > now() - interval '25 hours';
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION mark_hosted_app_claimed(p_app_id uuid)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.hosted_apps%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.hosted_apps h WHERE h.id = p_app_id FOR UPDATE;
  IF NOT FOUND OR hit.status NOT IN ('deploying', 'live', 'failed') OR hit.claim_issued_at IS NULL
     OR hit.claim_issued_at <= now() - interval '25 hours' THEN
    RETURN false;
  END IF;
  UPDATE public.hosted_apps h
  SET status = 'claimed', claimed_at = now(), claim_secret = NULL, updated_at = now()
  WHERE h.id = p_app_id;
  PERFORM public.hosted_app_keep_project(hit.tier, hit.project_id, false);
  INSERT INTO public.audit_log (workspace_id, actor_type, actor_id, action, target, decision, details)
  VALUES (
    hit.workspace_id, 'system', NULL, 'studio.app_claimed', 'studio-project:' || hit.project_id::text,
    'n/a', jsonb_build_object('name', hit.name)
  );
  RETURN true;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION takedown_hosted_app(p_app_id uuid, p_reason text)
RETURNS TABLE (done boolean, vercel_project_id text, name text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.hosted_apps%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.hosted_apps h WHERE h.id = p_app_id FOR UPDATE;
  IF NOT FOUND OR hit.status = 'claimed' THEN
    RETURN QUERY SELECT false, NULL::text, NULL::text;
    RETURN;
  END IF;
  UPDATE public.hosted_apps h
  SET status = 'suspended', suspended_at = coalesce(h.suspended_at, now()),
      suspend_reason = left(coalesce(nullif(btrim(p_reason), ''), 'owner takedown'), 200), updated_at = now()
  WHERE h.id = p_app_id;
  RETURN QUERY SELECT true, hit.vercel_project_id, hit.name;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION restore_hosted_app(p_app_id uuid)
RETURNS TABLE (done boolean, vercel_project_id text, name text)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.hosted_apps%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.hosted_apps h WHERE h.id = p_app_id FOR UPDATE;
  IF NOT FOUND OR hit.status <> 'suspended' THEN
    RETURN QUERY SELECT false, NULL::text, NULL::text;
    RETURN;
  END IF;
  DELETE FROM public.hosted_app_reports r WHERE r.app_id = p_app_id;
  UPDATE public.hosted_apps h
  SET status = CASE WHEN h.url IS NULL OR h.vercel_project_id IS NULL THEN 'failed' ELSE 'live' END,
      suspended_at = NULL, suspend_reason = NULL, updated_at = now()
  WHERE h.id = p_app_id;
  RETURN QUERY SELECT true, hit.vercel_project_id, hit.name;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION hosted_app_project_removed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  DELETE FROM public.hosted_apps h WHERE h.project_id = OLD.id AND h.workspace_id = OLD.workspace_id;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER studio_projects_remove_hosted_apps
AFTER DELETE ON studio_projects
FOR EACH ROW EXECUTE FUNCTION hosted_app_project_removed();
--> statement-breakpoint
CREATE TRIGGER studio_code_projects_remove_hosted_apps
AFTER DELETE ON studio_code_projects
FOR EACH ROW EXECUTE FUNCTION hosted_app_project_removed();
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION hosted_app_address_hash(text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION hosted_app_keep_project(text, uuid, boolean) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION host_studio_app(uuid, text, text, text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION begin_hosted_deploy(uuid, uuid, integer, text, text, text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION unhost_studio_app(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION report_hosted_app(uuid, text, text, text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION resolve_hosted_app(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION hosted_app_claim_secret(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION mark_hosted_app_claimed(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION takedown_hosted_app(uuid, text) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION restore_hosted_app(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION hosted_app_project_removed() OWNER TO delegate_definer;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  hosted_app_address_hash(text),
  hosted_app_keep_project(text, uuid, boolean),
  host_studio_app(uuid, text, text, text),
  begin_hosted_deploy(uuid, uuid, integer, text, text, text),
  unhost_studio_app(uuid),
  report_hosted_app(uuid, text, text, text),
  resolve_hosted_app(uuid),
  hosted_app_claim_secret(uuid),
  mark_hosted_app_claimed(uuid),
  takedown_hosted_app(uuid, text),
  restore_hosted_app(uuid),
  hosted_app_project_removed()
FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  host_studio_app(uuid, text, text, text),
  begin_hosted_deploy(uuid, uuid, integer, text, text, text),
  unhost_studio_app(uuid),
  report_hosted_app(uuid, text, text, text),
  resolve_hosted_app(uuid),
  hosted_app_claim_secret(uuid),
  mark_hosted_app_claimed(uuid)
TO delegate_app;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION purge_expired_demo_runs()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  doomed uuid[];
  purged integer;
BEGIN
  WITH RECURSIVE expired AS (
    SELECT r.id
    FROM public.runs r
    JOIN public.workspaces w ON w.id = r.workspace_id
    WHERE w.is_demo AND r.created_at < now() - make_interval(days => w.retention_days)
    UNION
    SELECT child.id FROM public.runs child JOIN expired e ON child.parent_run_id = e.id
  ),
  hosted_runs AS (
    SELECT v.run_id AS id FROM public.studio_versions v
    JOIN public.hosted_apps h ON h.project_id = v.project_id AND h.status <> 'claimed'
    UNION
    SELECT v.run_id FROM public.studio_code_versions v
    JOIN public.hosted_apps h ON h.project_id = v.project_id AND h.status <> 'claimed'
  ),
  kept AS (
    SELECT k.id FROM hosted_runs k
    UNION
    SELECT parent.parent_run_id FROM public.runs parent JOIN kept k ON parent.id = k.id
    WHERE parent.parent_run_id IS NOT NULL
  )
  SELECT coalesce(array_agg(e.id), '{}') INTO doomed
  FROM expired e WHERE NOT EXISTS (SELECT 1 FROM kept k WHERE k.id = e.id);
  PERFORM set_config('delegate.retention_purge', 'on', true);
  DELETE FROM public.audit_log l
  USING public.workspaces w
  WHERE w.id = l.workspace_id
    AND w.is_demo
    AND (
      l.created_at < now() - make_interval(days => w.retention_days)
      OR l.approval_id IN (SELECT a.id FROM public.approvals a WHERE a.run_id = ANY (doomed))
    );
  DELETE FROM public.runs r WHERE r.id = ANY (doomed);
  GET DIAGNOSTICS purged = ROW_COUNT;
  PERFORM set_config('delegate.retention_purge', '', true);
  RETURN purged;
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
  DELETE FROM public.studio_projects p
  WHERE p.expires_at IS NOT NULL AND p.expires_at <= now()
    AND NOT EXISTS (
      SELECT 1 FROM public.hosted_apps h WHERE h.project_id = p.id AND h.status <> 'claimed'
    );
  GET DIAGNOSTICS projects_gone = ROW_COUNT;
  DELETE FROM public.studio_embeds e WHERE NOT public.studio_embed_project_live(e.tier, e.project_id);
  DELETE FROM public.studio_usage u WHERE u.expires_at < now() - interval '1 hour';
  RETURN QUERY SELECT runs_gone, projects_gone, links_gone;
END
$$;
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
    'studioAttachments', (SELECT count(*) FROM public.studio_attachments s WHERE s.workspace_id = p_workspace_id),
    'hostingConnections', (SELECT count(*) FROM public.hosting_connections h WHERE h.workspace_id = p_workspace_id),
    'studioDeployTargets', (SELECT count(*) FROM public.studio_deploy_targets t WHERE t.workspace_id = p_workspace_id),
    'studioDeploys', (SELECT count(*) FROM public.studio_deploys d WHERE d.workspace_id = p_workspace_id),
    'studioPreviews', (SELECT count(*) FROM public.studio_previews p WHERE p.workspace_id = p_workspace_id),
    'hostedApps', (SELECT count(*) FROM public.hosted_apps h WHERE h.workspace_id = p_workspace_id),
    'hostedAppDeploys', (SELECT count(*) FROM public.hosted_app_deploys d WHERE d.workspace_id = p_workspace_id),
    'hostedAppReports', (SELECT count(*) FROM public.hosted_app_reports r WHERE r.workspace_id = p_workspace_id),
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
  DELETE FROM public.hosted_apps h WHERE h.workspace_id = p_workspace_id;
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
  DELETE FROM public.studio_attachments s WHERE s.workspace_id = p_workspace_id;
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
