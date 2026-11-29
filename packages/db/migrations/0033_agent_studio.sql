ALTER TABLE "custom_agents" ADD CONSTRAINT "custom_agents_id_workspace_unique" UNIQUE("id","workspace_id");--> statement-breakpoint
CREATE TABLE "agent_knowledge" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"media_type" text,
	"source_url" text,
	"bytes" integer DEFAULT 0 NOT NULL,
	"status" text NOT NULL,
	"chunk_count" integer DEFAULT 0 NOT NULL,
	"flagged_count" integer DEFAULT 0 NOT NULL,
	"error" text,
	"text" text DEFAULT '' NOT NULL,
	"document_url" text,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_knowledge_kind" CHECK ("agent_knowledge"."kind" in ('file', 'url', 'text')),
	CONSTRAINT "agent_knowledge_status" CHECK ("agent_knowledge"."status" in ('indexed', 'failed')),
	CONSTRAINT "agent_knowledge_title_length" CHECK (char_length("agent_knowledge"."title") between 1 and 200),
	CONSTRAINT "agent_knowledge_text_size" CHECK (char_length("agent_knowledge"."text") <= 400000),
	CONSTRAINT "agent_knowledge_error_length" CHECK ("agent_knowledge"."error" is null or char_length("agent_knowledge"."error") <= 500),
	CONSTRAINT "agent_knowledge_counts" CHECK ("agent_knowledge"."chunk_count" >= 0 and "agent_knowledge"."flagged_count" >= 0 and "agent_knowledge"."bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "agent_memories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"visitor_key" text,
	"fact" text NOT NULL,
	"source_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "agent_memories_scope" CHECK ("agent_memories"."scope" in ('visitor', 'global')),
	CONSTRAINT "agent_memories_visitor_pair" CHECK (("agent_memories"."scope" = 'visitor') = ("agent_memories"."visitor_key" is not null)),
	CONSTRAINT "agent_memories_visitor_format" CHECK ("agent_memories"."visitor_key" is null or "agent_memories"."visitor_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "agent_memories_fact_length" CHECK (char_length("agent_memories"."fact") between 3 and 200)
);
--> statement-breakpoint
CREATE TABLE "agent_api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"key_sha256" text NOT NULL,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "agent_api_keys_name_length" CHECK (char_length("agent_api_keys"."name") between 1 and 80),
	CONSTRAINT "agent_api_keys_prefix_format" CHECK ("agent_api_keys"."prefix" ~ '^dlgak_[A-Za-z0-9_-]{8}$'),
	CONSTRAINT "agent_api_keys_hash_format" CHECK ("agent_api_keys"."key_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "agent_knowledge" ADD CONSTRAINT "agent_knowledge_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_knowledge" ADD CONSTRAINT "agent_knowledge_agent_fk" FOREIGN KEY ("agent_id","workspace_id") REFERENCES "public"."custom_agents"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_knowledge" ADD CONSTRAINT "agent_knowledge_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memories" ADD CONSTRAINT "agent_memories_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memories" ADD CONSTRAINT "agent_memories_agent_fk" FOREIGN KEY ("agent_id","workspace_id") REFERENCES "public"."custom_agents"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_memories" ADD CONSTRAINT "agent_memories_source_run_id_runs_id_fk" FOREIGN KEY ("source_run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_api_keys" ADD CONSTRAINT "agent_api_keys_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_api_keys" ADD CONSTRAINT "agent_api_keys_agent_fk" FOREIGN KEY ("agent_id","workspace_id") REFERENCES "public"."custom_agents"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_api_keys" ADD CONSTRAINT "agent_api_keys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_knowledge_agent_idx" ON "agent_knowledge" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_memories_lookup_idx" ON "agent_memories" USING btree ("agent_id","scope","visitor_key","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_api_keys_prefix_unique" ON "agent_api_keys" USING btree ("prefix");--> statement-breakpoint
CREATE INDEX "agent_api_keys_agent_idx" ON "agent_api_keys" USING btree ("agent_id","created_at");--> statement-breakpoint
ALTER TABLE "agent_knowledge" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE agent_knowledge FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_memories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE agent_memories FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_api_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE agent_api_keys FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "agent_knowledge_select" ON "agent_knowledge" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("agent_knowledge"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "agent_knowledge_insert" ON "agent_knowledge" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("agent_knowledge"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_knowledge_update" ON "agent_knowledge" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("agent_knowledge"."workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("agent_knowledge"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_knowledge_delete" ON "agent_knowledge" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("agent_knowledge"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_memories_select" ON "agent_memories" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("agent_memories"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "agent_memories_insert" ON "agent_memories" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("agent_memories"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_memories_update" ON "agent_memories" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("agent_memories"."workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("agent_memories"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_memories_delete" ON "agent_memories" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("agent_memories"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_api_keys_select" ON "agent_api_keys" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("agent_api_keys"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "agent_api_keys_insert" ON "agent_api_keys" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("agent_api_keys"."workspace_id") in ('owner', 'admin', 'operator') and "agent_api_keys"."created_by" = nullif(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "agent_api_keys_update" ON "agent_api_keys" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("agent_api_keys"."workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("agent_api_keys"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_api_keys_delete" ON "agent_api_keys" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("agent_api_keys"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "agent_api_keys_definer_select" ON "agent_api_keys" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "agent_api_keys_definer_update" ON "agent_api_keys" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE agent_knowledge TO delegate_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE agent_memories TO delegate_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON TABLE agent_api_keys TO delegate_app;--> statement-breakpoint
GRANT UPDATE (revoked_at) ON TABLE agent_api_keys TO delegate_app;--> statement-breakpoint
GRANT SELECT ON TABLE agent_api_keys TO delegate_definer;--> statement-breakpoint
GRANT UPDATE (last_used_at) ON TABLE agent_api_keys TO delegate_definer;--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_public_agent(p_agent_id uuid)
RETURNS TABLE (agent_id uuid, workspace_id uuid, user_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.custom_agents%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.custom_agents a
  WHERE a.id = p_agent_id
    AND a.status = 'active'
    AND jsonb_typeof(a.spec->'share') = 'object'
    AND a.spec->'share'->'public' = 'true'::jsonb;
  IF NOT FOUND OR hit.created_by IS NULL THEN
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
  agent_id := hit.id;
  workspace_id := hit.workspace_id;
  user_id := hit.created_by;
  RETURN NEXT;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_agent_api_key(p_prefix text, p_sha text)
RETURNS TABLE (key_id uuid, agent_id uuid, workspace_id uuid, user_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.agent_api_keys%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.agent_api_keys k
  WHERE k.prefix = p_prefix AND k.key_sha256 = p_sha AND k.revoked_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.custom_agents a
    WHERE a.id = hit.agent_id AND a.workspace_id = hit.workspace_id AND a.status = 'active'
  ) THEN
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
    UPDATE public.agent_api_keys SET last_used_at = now() WHERE id = hit.id;
  END IF;
  key_id := hit.id;
  agent_id := hit.agent_id;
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
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  resolve_public_agent(uuid),
  resolve_agent_api_key(text, text)
FROM PUBLIC;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  resolve_public_agent(uuid),
  resolve_agent_api_key(text, text)
TO delegate_app;
--> statement-breakpoint
RESET ROLE;
