ALTER TABLE "studio_project_services" ADD COLUMN "file_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "studio_project_services" ADD COLUMN "file_bytes" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "studio_project_services" ADD CONSTRAINT "studio_project_services_file_quota" CHECK ("file_bytes" between 0 and 26214400);--> statement-breakpoint
ALTER TABLE "studio_project_services" ADD CONSTRAINT "studio_project_services_file_count_quota" CHECK ("file_count" between 0 and 2000);--> statement-breakpoint
GRANT UPDATE (file_count, file_bytes) ON TABLE studio_project_services TO delegate_definer;--> statement-breakpoint
ALTER TABLE "studio_data_tables" ADD COLUMN "owned_rows" boolean DEFAULT false NOT NULL;--> statement-breakpoint
GRANT INSERT (owned_rows), UPDATE (owned_rows) ON TABLE studio_data_tables TO delegate_app;--> statement-breakpoint
GRANT SELECT (owned_rows) ON TABLE studio_data_tables TO delegate_public_reader;--> statement-breakpoint
CREATE TABLE "studio_app_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"disabled_at" timestamp with time zone,
	"last_sign_in_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_app_users_project_email_unique" UNIQUE("project_id","email"),
	CONSTRAINT "studio_app_users_identity_unique" UNIQUE("id","project_id"),
	CONSTRAINT "studio_app_users_email_format" CHECK ("email" = lower("email") and char_length("email") between 3 and 254 and "email" ~ '^[^\s@]+@[^\s@]+$'),
	CONSTRAINT "studio_app_users_password_format" CHECK ("password_hash" ~ '^scrypt\$[0-9]+\$[0-9]+\$[0-9]+\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$')
);
--> statement-breakpoint
CREATE TABLE "studio_app_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "studio_app_sessions_token_unique" UNIQUE("token_hash"),
	CONSTRAINT "studio_app_sessions_token_format" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_app_sessions_lifetime" CHECK ("expires_at" <= "created_at" + interval '31 days')
);
--> statement-breakpoint
CREATE TABLE "studio_app_password_resets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "studio_app_password_resets_token_unique" UNIQUE("token_hash"),
	CONSTRAINT "studio_app_password_resets_token_format" CHECK ("token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_app_password_resets_lifetime" CHECK ("expires_at" <= "created_at" + interval '1 hour')
);
--> statement-breakpoint
CREATE TABLE "studio_app_buckets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"public_read" boolean DEFAULT false NOT NULL,
	"owned_files" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_app_buckets_project_name_unique" UNIQUE("project_id","name"),
	CONSTRAINT "studio_app_buckets_identity_unique" UNIQUE("id","project_id","workspace_id"),
	CONSTRAINT "studio_app_buckets_name_format" CHECK ("name" ~ '^[a-z][a-z0-9_-]{0,47}$')
);
--> statement-breakpoint
CREATE TABLE "studio_app_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bucket_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"owner_id" uuid,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"content" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "studio_app_files_name_length" CHECK (char_length("name") between 1 and 200 and "name" !~ '[/\\[:cntrl:]]'),
	CONSTRAINT "studio_app_files_type_format" CHECK ("content_type" ~ '^[a-z0-9.+-]+/[a-z0-9.+-]+$' and char_length("content_type") <= 100),
	CONSTRAINT "studio_app_files_bytes_bounded" CHECK ("bytes" between 0 and 5242880 and "bytes" = octet_length("content")),
	CONSTRAINT "studio_app_files_sha256_format" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "studio_data_rows" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
ALTER TABLE "studio_app_users" ADD CONSTRAINT "studio_app_users_services_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_project_services"("project_id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_app_sessions" ADD CONSTRAINT "studio_app_sessions_user_fk" FOREIGN KEY ("user_id","project_id") REFERENCES "public"."studio_app_users"("id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_app_password_resets" ADD CONSTRAINT "studio_app_password_resets_user_fk" FOREIGN KEY ("user_id","project_id") REFERENCES "public"."studio_app_users"("id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_app_buckets" ADD CONSTRAINT "studio_app_buckets_services_fk" FOREIGN KEY ("project_id","workspace_id") REFERENCES "public"."studio_project_services"("project_id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_app_files" ADD CONSTRAINT "studio_app_files_bucket_fk" FOREIGN KEY ("bucket_id","project_id","workspace_id") REFERENCES "public"."studio_app_buckets"("id","project_id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_app_files" ADD CONSTRAINT "studio_app_files_owner_fk" FOREIGN KEY ("owner_id","project_id") REFERENCES "public"."studio_app_users"("id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "studio_data_rows" ADD CONSTRAINT "studio_data_rows_owner_fk" FOREIGN KEY ("owner_id","project_id") REFERENCES "public"."studio_app_users"("id","project_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "studio_data_rows_owner_idx" ON "studio_data_rows" USING btree ("owner_id") WHERE "owner_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "studio_app_sessions_user_idx" ON "studio_app_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "studio_app_password_resets_user_idx" ON "studio_app_password_resets" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "studio_app_files_bucket_idx" ON "studio_app_files" USING btree ("bucket_id","created_at");--> statement-breakpoint
CREATE INDEX "studio_app_files_owner_idx" ON "studio_app_files" USING btree ("owner_id") WHERE "owner_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "studio_app_users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "studio_app_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "studio_app_password_resets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "studio_app_buckets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "studio_app_files" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE studio_app_users FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE studio_app_sessions FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE studio_app_password_resets FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE studio_app_buckets FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE studio_app_files FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "studio_app_users_select" ON "studio_app_users" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_app_users_insert" ON "studio_app_users" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_users_update" ON "studio_app_users" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_users_delete" ON "studio_app_users" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_users_definer_select" ON "studio_app_users" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_app_sessions_select" ON "studio_app_sessions" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_sessions_insert" ON "studio_app_sessions" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_sessions_update" ON "studio_app_sessions" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_sessions_definer_select" ON "studio_app_sessions" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "studio_app_password_resets_select" ON "studio_app_password_resets" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_password_resets_insert" ON "studio_app_password_resets" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_password_resets_update" ON "studio_app_password_resets" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_buckets_select" ON "studio_app_buckets" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_app_buckets_insert" ON "studio_app_buckets" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_buckets_update" ON "studio_app_buckets" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_buckets_delete" ON "studio_app_buckets" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_files_select" ON "studio_app_files" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "studio_app_files_insert" ON "studio_app_files" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_files_delete" ON "studio_app_files" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "studio_app_buckets_public_select" ON "studio_app_buckets" AS PERMISSIVE FOR SELECT TO "delegate_public_reader" USING ("public_read" AND studio_data_project_open("project_id"));--> statement-breakpoint
CREATE POLICY "studio_app_files_public_select" ON "studio_app_files" AS PERMISSIVE FOR SELECT TO "delegate_public_reader" USING (EXISTS (SELECT 1 FROM studio_app_buckets b WHERE b.id = "studio_app_files"."bucket_id" AND b.public_read));--> statement-breakpoint
GRANT SELECT (id, project_id, workspace_id, email, disabled_at, last_sign_in_at, created_at) ON TABLE studio_app_users TO delegate_app;--> statement-breakpoint
GRANT INSERT (id, project_id, workspace_id, email, password_hash) ON TABLE studio_app_users TO delegate_app;--> statement-breakpoint
GRANT UPDATE (password_hash, disabled_at, last_sign_in_at) ON TABLE studio_app_users TO delegate_app;--> statement-breakpoint
GRANT DELETE ON TABLE studio_app_users TO delegate_app;--> statement-breakpoint
GRANT SELECT ON TABLE studio_app_users TO delegate_definer;--> statement-breakpoint
GRANT SELECT (id, user_id, project_id, workspace_id, created_at, expires_at, revoked_at) ON TABLE studio_app_sessions TO delegate_app;--> statement-breakpoint
GRANT INSERT (user_id, project_id, workspace_id, token_hash, expires_at) ON TABLE studio_app_sessions TO delegate_app;--> statement-breakpoint
GRANT UPDATE (revoked_at) ON TABLE studio_app_sessions TO delegate_app;--> statement-breakpoint
GRANT SELECT ON TABLE studio_app_sessions TO delegate_definer;--> statement-breakpoint
GRANT SELECT (id, user_id, project_id, workspace_id, created_at, expires_at, used_at) ON TABLE studio_app_password_resets TO delegate_app;--> statement-breakpoint
GRANT INSERT (user_id, project_id, workspace_id, token_hash, expires_at) ON TABLE studio_app_password_resets TO delegate_app;--> statement-breakpoint
GRANT UPDATE (used_at) ON TABLE studio_app_password_resets TO delegate_app;--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_app_buckets TO delegate_app;--> statement-breakpoint
GRANT INSERT (project_id, workspace_id, name, public_read, owned_files) ON TABLE studio_app_buckets TO delegate_app;--> statement-breakpoint
GRANT UPDATE (public_read, owned_files) ON TABLE studio_app_buckets TO delegate_app;--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_app_files TO delegate_app;--> statement-breakpoint
GRANT INSERT (bucket_id, project_id, workspace_id, owner_id, name, content_type, bytes, sha256, content) ON TABLE studio_app_files TO delegate_app;--> statement-breakpoint
GRANT INSERT (owner_id) ON TABLE studio_data_rows TO delegate_app;--> statement-breakpoint
GRANT SELECT (id, project_id, name, public_read, created_at) ON TABLE studio_app_buckets TO delegate_public_reader;--> statement-breakpoint
GRANT SELECT (id, bucket_id, project_id, name, content_type, bytes, sha256, content, created_at) ON TABLE studio_app_files TO delegate_public_reader;--> statement-breakpoint
GRANT SELECT (owner_id) ON TABLE studio_data_rows TO delegate_public_reader;--> statement-breakpoint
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
    NEW.owner_id := OLD.owner_id;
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
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_app_count_files()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.studio_project_services s
    SET file_count = s.file_count + d.n, file_bytes = s.file_bytes + d.b
    FROM (SELECT f.project_id, count(*)::integer AS n, coalesce(sum(f.bytes), 0)::bigint AS b FROM new_files f GROUP BY f.project_id) d
    WHERE s.project_id = d.project_id;
  ELSE
    UPDATE public.studio_project_services s
    SET file_count = greatest(s.file_count - d.n, 0), file_bytes = greatest(s.file_bytes - d.b, 0)
    FROM (SELECT f.project_id, count(*)::integer AS n, coalesce(sum(f.bytes), 0)::bigint AS b FROM old_files f GROUP BY f.project_id) d
    WHERE s.project_id = d.project_id;
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_app_files_storage_guard()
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
CREATE OR REPLACE FUNCTION studio_app_actor(p_project_id uuid)
RETURNS TABLE (workspace_id uuid, actor_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  found_workspace uuid;
  preferred uuid;
  candidate uuid;
BEGIN
  SELECT k.workspace_id, k.created_by INTO found_workspace, preferred FROM public.studio_projects k
  WHERE k.id = p_project_id AND k.status = 'active' AND (k.expires_at IS NULL OR k.expires_at > now());
  IF found_workspace IS NULL THEN
    SELECT c.workspace_id, c.created_by INTO found_workspace, preferred FROM public.studio_code_projects c
    WHERE c.id = p_project_id AND c.status = 'active' AND (c.expires_at IS NULL OR c.expires_at > now());
  END IF;
  IF found_workspace IS NULL THEN
    RETURN;
  END IF;
  SELECT coalesce(s.created_by, preferred) INTO preferred FROM public.studio_project_services s
  WHERE s.project_id = p_project_id;
  SELECT m.user_id INTO candidate FROM public.members m
  WHERE m.workspace_id = found_workspace AND m.role IN ('owner', 'admin', 'operator')
  ORDER BY (m.user_id = preferred) DESC, m.created_at ASC
  LIMIT 1;
  IF candidate IS NULL THEN
    RETURN;
  END IF;
  workspace_id := found_workspace;
  actor_id := candidate;
  RETURN NEXT;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_studio_app_session(p_project_id uuid, p_hash text)
RETURNS TABLE (session_id uuid, user_id uuid, email text, workspace_id uuid, actor_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  found_session uuid;
  found_user uuid;
  found_email text;
  actor record;
BEGIN
  SELECT s.id, u.id, u.email INTO found_session, found_user, found_email
  FROM public.studio_app_sessions s
  JOIN public.studio_app_users u ON u.id = s.user_id AND u.project_id = s.project_id
  WHERE s.project_id = p_project_id AND s.token_hash = p_hash
    AND s.revoked_at IS NULL AND s.expires_at > now() AND u.disabled_at IS NULL;
  IF found_user IS NULL THEN
    RETURN;
  END IF;
  SELECT * INTO actor FROM public.studio_app_actor(p_project_id);
  IF actor.actor_id IS NULL THEN
    RETURN;
  END IF;
  session_id := found_session;
  user_id := found_user;
  email := found_email;
  workspace_id := actor.workspace_id;
  actor_id := actor.actor_id;
  RETURN NEXT;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_app_password_hash(p_project_id uuid, p_email text)
RETURNS TABLE (user_id uuid, password_hash text, disabled boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  SELECT u.id, u.password_hash, u.disabled_at IS NOT NULL
  FROM public.studio_app_users u
  WHERE u.project_id = p_project_id AND u.email = lower(p_email);
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION studio_app_reset_target(p_project_id uuid, p_hash text)
RETURNS TABLE (reset_id uuid, user_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  RETURN QUERY
  SELECT r.id, r.user_id FROM public.studio_app_password_resets r
  WHERE r.project_id = p_project_id AND r.token_hash = p_hash AND r.used_at IS NULL AND r.expires_at > now();
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
GRANT SELECT ON TABLE studio_app_password_resets TO delegate_definer;--> statement-breakpoint
CREATE POLICY "studio_app_password_resets_definer_select" ON "studio_app_password_resets" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE TRIGGER studio_app_files_count_insert
AFTER INSERT ON studio_app_files
REFERENCING NEW TABLE AS new_files
FOR EACH STATEMENT EXECUTE FUNCTION studio_app_count_files();
--> statement-breakpoint
CREATE TRIGGER studio_app_files_count_delete
AFTER DELETE ON studio_app_files
REFERENCING OLD TABLE AS old_files
FOR EACH STATEMENT EXECUTE FUNCTION studio_app_count_files();
--> statement-breakpoint
CREATE TRIGGER studio_app_files_storage_guard
BEFORE INSERT ON studio_app_files
FOR EACH STATEMENT EXECUTE FUNCTION studio_app_files_storage_guard();
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  studio_app_count_files(),
  studio_app_files_storage_guard(),
  studio_app_actor(uuid),
  resolve_studio_app_session(uuid, text),
  studio_app_password_hash(uuid, text),
  studio_app_reset_target(uuid, text)
FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  studio_app_actor(uuid),
  resolve_studio_app_session(uuid, text),
  studio_app_password_hash(uuid, text),
  studio_app_reset_target(uuid, text)
TO delegate_app;
--> statement-breakpoint
RESET ROLE;
