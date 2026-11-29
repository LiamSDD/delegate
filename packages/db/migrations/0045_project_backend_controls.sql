ALTER TABLE "hosted_app_deploys" DROP CONSTRAINT "hosted_app_deploys_trigger_known";
--> statement-breakpoint
ALTER TABLE "hosted_app_deploys" ADD CONSTRAINT "hosted_app_deploys_trigger_known" CHECK ("trigger" IN ('host', 'auto', 'manual', 'rollback'));
--> statement-breakpoint
ALTER TABLE "studio_data_keys" ADD COLUMN "access" text DEFAULT 'read_write' NOT NULL;
--> statement-breakpoint
ALTER TABLE "studio_data_keys" ADD COLUMN "tables" text[];
--> statement-breakpoint
ALTER TABLE "studio_data_keys" ADD CONSTRAINT "studio_data_keys_access_known" CHECK ("access" IN ('read', 'read_write'));
--> statement-breakpoint
ALTER TABLE "studio_data_keys" ADD CONSTRAINT "studio_data_keys_tables_bounded" CHECK ("tables" IS NULL OR (cardinality("tables") BETWEEN 1 AND 20 AND array_to_string("tables", ',') ~ '^[a-z][a-z0-9_]{0,47}(,[a-z][a-z0-9_]{0,47})*$'));
--> statement-breakpoint
GRANT SELECT (access, tables), INSERT (access, tables), UPDATE (tables) ON TABLE studio_data_keys TO delegate_app;
--> statement-breakpoint
ALTER TABLE "studio_data_tables" ADD COLUMN "public_insert" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
GRANT INSERT (public_insert), UPDATE (public_insert) ON TABLE studio_data_tables TO delegate_app;
--> statement-breakpoint
GRANT SELECT (public_insert) ON TABLE studio_data_tables TO delegate_public_reader;
--> statement-breakpoint
ALTER TABLE "studio_project_services" ADD COLUMN "app_signups" text DEFAULT 'open' NOT NULL;
--> statement-breakpoint
ALTER TABLE "studio_project_services" ADD CONSTRAINT "studio_project_services_signups_known" CHECK ("app_signups" IN ('open', 'invite', 'closed'));
--> statement-breakpoint
CREATE POLICY "studio_project_services_update" ON "studio_project_services" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
GRANT UPDATE (app_signups) ON TABLE studio_project_services TO delegate_app;
--> statement-breakpoint
CREATE TABLE "studio_app_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"email" text NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_app_invites_project_email_unique" UNIQUE("project_id","email"),
	CONSTRAINT "studio_app_invites_email_format" CHECK ("email" = lower("email") and char_length("email") between 3 and 254 and "email" ~ '^[^\s@]+@[^\s@]+$')
);
--> statement-breakpoint
ALTER TABLE "studio_app_invites" ADD CONSTRAINT "studio_app_invites_services_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_project_services"("project_id","workspace_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_app_invites" ADD CONSTRAINT "studio_app_invites_created_by_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_app_invites" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_app_invites FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "studio_app_invites_select" ON "studio_app_invites" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_app_invites_insert" ON "studio_app_invites" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_app_invites_delete" ON "studio_app_invites" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_app_invites TO delegate_app;
--> statement-breakpoint
GRANT INSERT (project_id, workspace_id, email, created_by) ON TABLE studio_app_invites TO delegate_app;
--> statement-breakpoint
CREATE TABLE "studio_project_domains" (
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"source" text NOT NULL,
	"host" text NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_project_domains_pk" PRIMARY KEY("project_id","source","host"),
	CONSTRAINT "studio_project_domains_source_known" CHECK ("source" IN ('hosted', 'deploy')),
	CONSTRAINT "studio_project_domains_host_format" CHECK (char_length("host") between 3 and 253 and "host" ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$')
);
--> statement-breakpoint
ALTER TABLE "studio_project_domains" ADD CONSTRAINT "studio_project_domains_services_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_project_services"("project_id","workspace_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_project_domains" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_project_domains FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "studio_project_domains_select" ON "studio_project_domains" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_project_domains_insert" ON "studio_project_domains" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_project_domains_update" ON "studio_project_domains" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_project_domains_delete" ON "studio_project_domains" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_project_domains_definer_select" ON "studio_project_domains" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_project_domains TO delegate_app;
--> statement-breakpoint
GRANT INSERT (project_id, workspace_id, source, host, verified), UPDATE (verified, updated_at) ON TABLE studio_project_domains TO delegate_app;
--> statement-breakpoint
GRANT SELECT ON TABLE studio_project_domains TO delegate_definer;
--> statement-breakpoint
CREATE TABLE "studio_app_traffic" (
	"settings_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"day" date NOT NULL,
	"source" text NOT NULL,
	"path" text NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"errors" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "studio_app_traffic_pk" PRIMARY KEY("settings_id","day","source","path"),
	CONSTRAINT "studio_app_traffic_source_known" CHECK ("source" IN ('hosted', 'embed', 'deploy')),
	CONSTRAINT "studio_app_traffic_path_format" CHECK ("path" = '(other)' OR (char_length("path") between 1 and 200 and "path" ~ '^/[^[:space:][:cntrl:]]*$')),
	CONSTRAINT "studio_app_traffic_counts_nonnegative" CHECK ("views" >= 0 and "errors" >= 0)
);
--> statement-breakpoint
CREATE TABLE "studio_app_visitors" (
	"settings_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"day" date NOT NULL,
	"visitor" text NOT NULL,
	CONSTRAINT "studio_app_visitors_pk" PRIMARY KEY("settings_id","day","visitor"),
	CONSTRAINT "studio_app_visitors_visitor_format" CHECK ("visitor" ~ '^[0-9a-f]{32}$')
);
--> statement-breakpoint
CREATE TABLE "studio_app_errors" (
	"settings_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"day" date NOT NULL,
	"message" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "studio_app_errors_pk" PRIMARY KEY("settings_id","day","message"),
	CONSTRAINT "studio_app_errors_message_length" CHECK (char_length("message") between 1 and 200),
	CONSTRAINT "studio_app_errors_count_nonnegative" CHECK ("count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "studio_analytics_salts" (
	"day" date PRIMARY KEY NOT NULL,
	"salt" bytea NOT NULL,
	CONSTRAINT "studio_analytics_salts_length" CHECK (octet_length("salt") = 32)
);
--> statement-breakpoint
ALTER TABLE "studio_app_traffic" ADD CONSTRAINT "studio_app_traffic_settings_fk" FOREIGN KEY ("settings_id") REFERENCES "public"."studio_project_settings"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_app_visitors" ADD CONSTRAINT "studio_app_visitors_settings_fk" FOREIGN KEY ("settings_id") REFERENCES "public"."studio_project_settings"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_app_errors" ADD CONSTRAINT "studio_app_errors_settings_fk" FOREIGN KEY ("settings_id") REFERENCES "public"."studio_project_settings"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "studio_app_traffic" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "studio_app_visitors" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "studio_app_errors" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "studio_analytics_salts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_app_traffic FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_app_visitors FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_app_errors FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_analytics_salts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "studio_app_traffic_select" ON "studio_app_traffic" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_app_visitors_select" ON "studio_app_visitors" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_app_errors_select" ON "studio_app_errors" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_app_traffic_definer_all" ON "studio_app_traffic" AS PERMISSIVE FOR ALL TO "delegate_definer" USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "studio_app_visitors_definer_all" ON "studio_app_visitors" AS PERMISSIVE FOR ALL TO "delegate_definer" USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "studio_app_errors_definer_all" ON "studio_app_errors" AS PERMISSIVE FOR ALL TO "delegate_definer" USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "studio_analytics_salts_definer_all" ON "studio_analytics_salts" AS PERMISSIVE FOR ALL TO "delegate_definer" USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT ON TABLE studio_app_traffic, studio_app_visitors, studio_app_errors TO delegate_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE studio_app_traffic, studio_app_visitors, studio_app_errors, studio_analytics_salts TO delegate_definer;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'delegate_data_query') THEN
    CREATE ROLE delegate_data_query NOLOGIN NOINHERIT NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;
--> statement-breakpoint
GRANT delegate_data_query TO delegate_app_login WITH INHERIT FALSE, SET TRUE;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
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
  IF caller IS NULL OR p_app_id IS NULL OR p_version_id IS NULL OR p_trigger NOT IN ('host', 'auto', 'manual', 'rollback') THEN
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
DROP FUNCTION resolve_studio_data_key(text, text);
--> statement-breakpoint
CREATE FUNCTION resolve_studio_data_key(p_prefix text, p_hash text)
RETURNS TABLE (key_id uuid, project_id uuid, workspace_id uuid, user_id uuid, access text, tables text[])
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
  access := hit.access;
  tables := hit.tables;
  RETURN NEXT;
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
      UNION
      SELECT h.url FROM public.hosted_apps h
      WHERE h.project_id = p_project_id AND h.status IN ('deploying', 'live', 'failed', 'claimed') AND h.url IS NOT NULL
      UNION
      SELECT substring(d.url FROM '^https://[^/]+') FROM public.studio_deploys d
      WHERE d.project_id = p_project_id AND d.status = 'ready' AND d.url IS NOT NULL
      UNION
      SELECT 'https://' || m.host FROM public.studio_project_domains m
      WHERE m.project_id = p_project_id AND m.verified
    ) o
    WHERE o.origin IS NOT NULL
  ), ARRAY[]::text[]);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION record_studio_app_view(
  p_project_id uuid,
  p_source text,
  p_origin text,
  p_path text,
  p_address text,
  p_agent text,
  p_error text
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  target public.studio_project_settings%ROWTYPE;
  today date := (now() AT TIME ZONE 'utc')::date;
  stored_path text := coalesce(p_path, '/');
  error_text text := left(nullif(btrim(regexp_replace(coalesce(p_error, ''), '[[:cntrl:]]+', ' ', 'g')), ''), 200);
  day_salt bytea;
  visitor_hash text;
BEGIN
  IF p_project_id IS NULL OR p_source IS NULL OR p_source NOT IN ('hosted', 'embed', 'deploy') THEN
    RETURN false;
  END IF;
  IF char_length(stored_path) NOT BETWEEN 1 AND 200 OR stored_path !~ '^/[^[:space:][:cntrl:]]*$' THEN
    stored_path := '/';
  END IF;
  SELECT * INTO target FROM public.studio_project_settings s
  WHERE (s.kit_project_id = p_project_id OR s.code_project_id = p_project_id) AND s.analytics_enabled;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF p_source = 'hosted' AND NOT EXISTS (
    SELECT 1 FROM public.hosted_apps h
    WHERE h.project_id = p_project_id AND h.url = p_origin AND h.status IN ('live', 'failed', 'deploying', 'claimed')
    UNION ALL
    SELECT 1 FROM public.studio_project_domains m
    WHERE m.project_id = p_project_id AND m.source = 'hosted' AND m.verified AND 'https://' || m.host = p_origin
  ) THEN
    RETURN false;
  END IF;
  IF p_source = 'deploy' AND NOT EXISTS (
    SELECT 1 FROM public.studio_deploys d
    WHERE d.project_id = p_project_id AND d.status = 'ready' AND substring(d.url FROM '^https://[^/]+') = p_origin
    UNION ALL
    SELECT 1 FROM public.studio_project_domains m
    WHERE m.project_id = p_project_id AND m.source = 'deploy' AND m.verified AND 'https://' || m.host = p_origin
  ) THEN
    RETURN false;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.studio_app_traffic t
    WHERE t.settings_id = target.id AND t.day = today AND t.source = p_source AND t.path = stored_path
  ) AND (
    SELECT count(*) FROM public.studio_app_traffic t WHERE t.settings_id = target.id AND t.day = today
  ) >= 200 THEN
    stored_path := '(other)';
  END IF;
  INSERT INTO public.studio_app_traffic AS t (settings_id, workspace_id, day, source, path, views, errors)
  VALUES (
    target.id, target.workspace_id, today, p_source, stored_path,
    CASE WHEN error_text IS NULL THEN 1 ELSE 0 END, CASE WHEN error_text IS NULL THEN 0 ELSE 1 END
  )
  ON CONFLICT (settings_id, day, source, path) DO UPDATE
  SET views = CASE WHEN error_text IS NULL AND t.views < 2147483647 THEN t.views + 1 ELSE t.views END,
      errors = CASE WHEN error_text IS NOT NULL AND t.errors < 2147483647 THEN t.errors + 1 ELSE t.errors END;
  IF error_text IS NULL THEN
    SELECT s.salt INTO day_salt FROM public.studio_analytics_salts s WHERE s.day = today;
    IF NOT FOUND THEN
      INSERT INTO public.studio_analytics_salts (day, salt)
      VALUES (today, decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex'))
      ON CONFLICT (day) DO NOTHING;
      DELETE FROM public.studio_analytics_salts s WHERE s.day < today;
      SELECT s.salt INTO day_salt FROM public.studio_analytics_salts s WHERE s.day = today;
    END IF;
    visitor_hash := left(encode(sha256(day_salt || convert_to(
      target.id::text || chr(10) || coalesce(p_address, '') || chr(10) || left(coalesce(p_agent, ''), 300),
      'UTF8'
    )), 'hex'), 32);
    INSERT INTO public.studio_app_visitors (settings_id, workspace_id, day, visitor)
    VALUES (target.id, target.workspace_id, today, visitor_hash)
    ON CONFLICT DO NOTHING;
  ELSIF EXISTS (
    SELECT 1 FROM public.studio_app_errors e
    WHERE e.settings_id = target.id AND e.day = today AND e.message = error_text
  ) OR (
    SELECT count(*) FROM public.studio_app_errors e WHERE e.settings_id = target.id AND e.day = today
  ) < 50 THEN
    INSERT INTO public.studio_app_errors AS e (settings_id, workspace_id, day, message, count)
    VALUES (target.id, target.workspace_id, today, error_text, 1)
    ON CONFLICT (settings_id, day, message) DO UPDATE
    SET count = CASE WHEN e.count < 2147483647 THEN e.count + 1 ELSE e.count END;
  END IF;
  DELETE FROM public.studio_app_traffic t WHERE t.settings_id = target.id AND t.day < today - 90;
  DELETE FROM public.studio_app_errors e WHERE e.settings_id = target.id AND e.day < today - 90;
  DELETE FROM public.studio_app_visitors v WHERE v.settings_id = target.id AND v.day < today - 90;
  RETURN true;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  resolve_studio_data_key(text, text),
  record_studio_app_view(uuid, text, text, text, text, text, text)
FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_studio_data_key(text, text) TO delegate_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION record_studio_app_view(uuid, text, text, text, text, text, text) TO delegate_app, delegate_public_reader;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
