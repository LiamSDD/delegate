CREATE TABLE "agent_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"title" text NOT NULL,
	"spec" jsonb NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"next_run_at" timestamp with time zone,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_tasks_id_workspace_unique" UNIQUE("id","workspace_id"),
	CONSTRAINT "agent_tasks_status" CHECK ("agent_tasks"."status" in ('active', 'archived')),
	CONSTRAINT "agent_tasks_title_length" CHECK (char_length("agent_tasks"."title") between 1 and 120),
	CONSTRAINT "agent_tasks_spec_size" CHECK (octet_length("agent_tasks"."spec"::text) <= 65536)
);
--> statement-breakpoint
CREATE TABLE "agent_task_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"task_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"origin" text NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"run_id" uuid,
	"output" jsonb,
	"model" text,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"duration_ms" integer,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_task_runs_status" CHECK ("agent_task_runs"."status" in ('pending', 'running', 'done', 'failed')),
	CONSTRAINT "agent_task_runs_origin" CHECK ("agent_task_runs"."origin" in ('manual', 'schedule', 'workflow')),
	CONSTRAINT "agent_task_runs_attempt" CHECK ("agent_task_runs"."attempt" between 1 and 2),
	CONSTRAINT "agent_task_runs_output_size" CHECK ("agent_task_runs"."output" is null or octet_length("agent_task_runs"."output"::text) <= 65536),
	CONSTRAINT "agent_task_runs_error_length" CHECK ("agent_task_runs"."error" is null or char_length("agent_task_runs"."error") <= 600)
);
--> statement-breakpoint
CREATE TABLE "agent_workflows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"name" text NOT NULL,
	"graph" jsonb NOT NULL,
	"trigger_kind" text NOT NULL,
	"trigger" jsonb NOT NULL,
	"secrets" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"secret_hints" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"entry_token_prefix" text,
	"entry_token_sha256" text,
	"next_run_at" timestamp with time zone,
	"lease_run_id" uuid,
	"lease_until" timestamp with time zone,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_workflows_id_workspace_unique" UNIQUE("id","workspace_id"),
	CONSTRAINT "agent_workflows_status" CHECK ("agent_workflows"."status" in ('active', 'archived')),
	CONSTRAINT "agent_workflows_trigger_kind" CHECK ("agent_workflows"."trigger_kind" in ('manual', 'schedule', 'webhook', 'form', 'message', 'event', 'data')),
	CONSTRAINT "agent_workflows_name_length" CHECK (char_length("agent_workflows"."name") between 1 and 80),
	CONSTRAINT "agent_workflows_version_positive" CHECK ("agent_workflows"."version" > 0),
	CONSTRAINT "agent_workflows_graph_size" CHECK (octet_length("agent_workflows"."graph"::text) <= 262144),
	CONSTRAINT "agent_workflows_secrets_size" CHECK (octet_length("agent_workflows"."secrets"::text) <= 65536),
	CONSTRAINT "agent_workflows_entry_token_pair" CHECK (("agent_workflows"."entry_token_prefix" is null) = ("agent_workflows"."entry_token_sha256" is null)),
	CONSTRAINT "agent_workflows_entry_prefix_format" CHECK ("agent_workflows"."entry_token_prefix" is null or "agent_workflows"."entry_token_prefix" ~ '^dlgwf_[A-Za-z0-9_-]{8}$'),
	CONSTRAINT "agent_workflows_entry_hash_format" CHECK ("agent_workflows"."entry_token_sha256" is null or "agent_workflows"."entry_token_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "agent_workflow_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"workflow_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"trigger_kind" text NOT NULL,
	"trigger_payload" jsonb NOT NULL,
	"graph" jsonb NOT NULL,
	"graph_version" integer NOT NULL,
	"wake_at" timestamp with time zone,
	"error" text,
	"created_by" uuid DEFAULT nullif(current_setting('app.user_id', true), '')::uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_workflow_runs_id_workspace_unique" UNIQUE("id","workspace_id"),
	CONSTRAINT "agent_workflow_runs_status" CHECK ("agent_workflow_runs"."status" in ('queued', 'running', 'waiting', 'succeeded', 'failed', 'cancelled')),
	CONSTRAINT "agent_workflow_runs_payload_size" CHECK (octet_length("agent_workflow_runs"."trigger_payload"::text) <= 65536),
	CONSTRAINT "agent_workflow_runs_error_length" CHECK ("agent_workflow_runs"."error" is null or char_length("agent_workflow_runs"."error") <= 600)
);
--> statement-breakpoint
CREATE TABLE "agent_workflow_events" (
	"run_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"workspace_id" uuid NOT NULL,
	"type" text NOT NULL,
	"node_id" text,
	"payload" jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_workflow_events_pk" PRIMARY KEY("run_id","seq"),
	CONSTRAINT "agent_workflow_events_seq_positive" CHECK ("agent_workflow_events"."seq" > 0),
	CONSTRAINT "agent_workflow_events_type" CHECK ("agent_workflow_events"."type" ~ '^[a-z]+(\.[a-z]+)+$'),
	CONSTRAINT "agent_workflow_events_payload_size" CHECK (octet_length("agent_workflow_events"."payload"::text) <= 131072)
);
--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD CONSTRAINT "agent_tasks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD CONSTRAINT "agent_tasks_agent_id_custom_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."custom_agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_tasks" ADD CONSTRAINT "agent_tasks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_task_runs" ADD CONSTRAINT "agent_task_runs_task_fk" FOREIGN KEY ("task_id","workspace_id") REFERENCES "public"."agent_tasks"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_task_runs" ADD CONSTRAINT "agent_task_runs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_task_runs" ADD CONSTRAINT "agent_task_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_workflows" ADD CONSTRAINT "agent_workflows_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_workflows" ADD CONSTRAINT "agent_workflows_agent_id_custom_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."custom_agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_workflows" ADD CONSTRAINT "agent_workflows_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_workflow_runs" ADD CONSTRAINT "agent_workflow_runs_workflow_fk" FOREIGN KEY ("workflow_id","workspace_id") REFERENCES "public"."agent_workflows"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_workflow_runs" ADD CONSTRAINT "agent_workflow_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_workflow_events" ADD CONSTRAINT "agent_workflow_events_run_fk" FOREIGN KEY ("run_id","workspace_id") REFERENCES "public"."agent_workflow_runs"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_tasks_agent_idx" ON "agent_tasks" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_tasks_due_idx" ON "agent_tasks" USING btree ("next_run_at") WHERE "agent_tasks"."next_run_at" is not null;--> statement-breakpoint
CREATE INDEX "agent_task_runs_task_idx" ON "agent_task_runs" USING btree ("task_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_workflows_agent_idx" ON "agent_workflows" USING btree ("agent_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_workflows_workspace_idx" ON "agent_workflows" USING btree ("workspace_id","updated_at");--> statement-breakpoint
CREATE INDEX "agent_workflows_due_idx" ON "agent_workflows" USING btree ("next_run_at") WHERE "agent_workflows"."next_run_at" is not null;--> statement-breakpoint
CREATE INDEX "agent_workflows_trigger_idx" ON "agent_workflows" USING btree ("trigger_kind","workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_workflows_entry_prefix_unique" ON "agent_workflows" USING btree ("entry_token_prefix") WHERE "agent_workflows"."entry_token_prefix" is not null;--> statement-breakpoint
CREATE INDEX "agent_workflow_runs_workflow_idx" ON "agent_workflow_runs" USING btree ("workflow_id","created_at");--> statement-breakpoint
CREATE INDEX "agent_workflow_runs_wake_idx" ON "agent_workflow_runs" USING btree ("wake_at") WHERE "agent_workflow_runs"."status" in ('queued', 'running', 'waiting');--> statement-breakpoint
ALTER TABLE "agent_tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_task_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_workflows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_workflow_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_workflow_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE agent_tasks FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE agent_task_runs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE agent_workflows FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE agent_workflow_runs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE agent_workflow_events FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "agent_tasks_select" ON "agent_tasks" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("agent_tasks"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "agent_tasks_insert" ON "agent_tasks" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("agent_tasks"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_tasks_update" ON "agent_tasks" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("agent_tasks"."workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("agent_tasks"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_tasks_delete" ON "agent_tasks" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("agent_tasks"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "agent_tasks_definer_select" ON "agent_tasks" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "agent_task_runs_select" ON "agent_task_runs" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("agent_task_runs"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "agent_task_runs_insert" ON "agent_task_runs" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("agent_task_runs"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_task_runs_update" ON "agent_task_runs" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("agent_task_runs"."workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("agent_task_runs"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_workflows_select" ON "agent_workflows" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("agent_workflows"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "agent_workflows_insert" ON "agent_workflows" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("agent_workflows"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_workflows_update" ON "agent_workflows" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("agent_workflows"."workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("agent_workflows"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_workflows_delete" ON "agent_workflows" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("agent_workflows"."workspace_id") in ('owner', 'admin'));--> statement-breakpoint
CREATE POLICY "agent_workflows_definer_select" ON "agent_workflows" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "agent_workflow_runs_select" ON "agent_workflow_runs" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("agent_workflow_runs"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "agent_workflow_runs_insert" ON "agent_workflow_runs" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("agent_workflow_runs"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_workflow_runs_update" ON "agent_workflow_runs" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("agent_workflow_runs"."workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("agent_workflow_runs"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
CREATE POLICY "agent_workflow_runs_definer_select" ON "agent_workflow_runs" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "agent_workflow_events_select" ON "agent_workflow_events" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("agent_workflow_events"."workspace_id") in ('owner', 'admin', 'operator', 'viewer'));--> statement-breakpoint
CREATE POLICY "agent_workflow_events_insert" ON "agent_workflow_events" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("agent_workflow_events"."workspace_id") in ('owner', 'admin', 'operator'));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE agent_tasks TO delegate_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE agent_task_runs TO delegate_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE agent_workflows TO delegate_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE agent_workflow_runs TO delegate_app;--> statement-breakpoint
GRANT SELECT, INSERT ON TABLE agent_workflow_events TO delegate_app;--> statement-breakpoint
GRANT SELECT ON TABLE agent_tasks TO delegate_definer;--> statement-breakpoint
GRANT SELECT ON TABLE agent_workflows TO delegate_definer;--> statement-breakpoint
GRANT SELECT ON TABLE agent_workflow_runs TO delegate_definer;--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION agent_flow_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.created_at := now();
    NEW.updated_at := now();
    NEW.created_by := nullif(current_setting('app.user_id', true), '')::uuid;
    IF TG_TABLE_NAME IN ('agent_tasks', 'agent_workflows') THEN
      IF NOT EXISTS (
        SELECT 1 FROM public.custom_agents a
        WHERE a.id = NEW.agent_id AND a.workspace_id = NEW.workspace_id AND a.status = 'active'
      ) THEN
        RAISE EXCEPTION 'agent_flow_defaults: agent not found in this workspace' USING ERRCODE = 'foreign_key_violation';
      END IF;
    END IF;
  ELSE
    NEW.workspace_id := OLD.workspace_id;
    NEW.created_by := OLD.created_by;
    NEW.created_at := OLD.created_at;
    NEW.updated_at := now();
    IF TG_TABLE_NAME IN ('agent_tasks', 'agent_workflows') THEN
      NEW.agent_id := OLD.agent_id;
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION agent_flow_owner(p_kind text, p_id uuid)
RETURNS TABLE (workspace_id uuid, user_id uuid)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit_workspace uuid;
  hit_user uuid;
BEGIN
  IF p_kind = 'task' THEN
    SELECT t.workspace_id, t.created_by INTO hit_workspace, hit_user
    FROM public.agent_tasks t
    JOIN public.custom_agents a ON a.id = t.agent_id AND a.status = 'active'
    WHERE t.id = p_id AND t.status = 'active';
  ELSIF p_kind = 'workflow' THEN
    SELECT w.workspace_id, w.created_by INTO hit_workspace, hit_user
    FROM public.agent_workflows w
    JOIN public.custom_agents a ON a.id = w.agent_id AND a.status = 'active'
    WHERE w.id = p_id AND w.status = 'active';
  ELSIF p_kind = 'workflow_run' THEN
    SELECT r.workspace_id, w.created_by INTO hit_workspace, hit_user
    FROM public.agent_workflow_runs r
    JOIN public.agent_workflows w ON w.id = r.workflow_id AND w.status = 'active'
    JOIN public.custom_agents a ON a.id = w.agent_id AND a.status = 'active'
    WHERE r.id = p_id;
  ELSE
    RETURN;
  END IF;
  IF hit_workspace IS NULL OR hit_user IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.members m
    WHERE m.workspace_id = hit_workspace
      AND m.user_id = hit_user
      AND m.role IN ('owner', 'admin', 'operator')
  ) THEN
    RETURN;
  END IF;
  workspace_id := hit_workspace;
  user_id := hit_user;
  RETURN NEXT;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION due_agent_flows(p_now timestamp with time zone, p_limit integer)
RETURNS TABLE (kind text, id uuid, due_at timestamp with time zone)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT * FROM (
    SELECT 'task'::text AS kind, t.id, t.next_run_at AS due_at
    FROM public.agent_tasks t
    WHERE t.status = 'active' AND t.next_run_at IS NOT NULL AND t.next_run_at <= p_now
    UNION ALL
    SELECT 'workflow'::text, w.id, w.next_run_at
    FROM public.agent_workflows w
    WHERE w.status = 'active' AND w.enabled AND w.next_run_at IS NOT NULL AND w.next_run_at <= p_now
    UNION ALL
    SELECT 'workflow_run'::text, r.id, coalesce(r.wake_at, r.updated_at)
    FROM public.agent_workflow_runs r
    WHERE r.status IN ('queued', 'running', 'waiting')
      AND coalesce(r.wake_at, r.updated_at + interval '5 minutes') <= p_now
  ) due
  ORDER BY due.due_at, due.id
  LIMIT greatest(1, least(p_limit, 200))
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION resolve_workflow_entry(p_prefix text, p_sha text)
RETURNS TABLE (workflow_id uuid, workspace_id uuid, user_id uuid, trigger_kind text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  hit public.agent_workflows%ROWTYPE;
BEGIN
  SELECT * INTO hit FROM public.agent_workflows w
  WHERE w.entry_token_prefix = p_prefix AND w.entry_token_sha256 = p_sha
    AND w.status = 'active' AND w.enabled;
  IF NOT FOUND OR hit.created_by IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.custom_agents a WHERE a.id = hit.agent_id AND a.status = 'active'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.members m
    WHERE m.workspace_id = hit.workspace_id
      AND m.user_id = hit.created_by
      AND m.role IN ('owner', 'admin', 'operator')
  ) THEN
    RETURN;
  END IF;
  workflow_id := hit.id;
  workspace_id := hit.workspace_id;
  user_id := hit.created_by;
  trigger_kind := hit.trigger_kind;
  RETURN NEXT;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION workflows_for_data_change(p_project_id uuid, p_table text, p_op text)
RETURNS TABLE (workflow_id uuid, workspace_id uuid, user_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT w.id, w.workspace_id, w.created_by
  FROM public.agent_workflows w
  JOIN public.custom_agents a ON a.id = w.agent_id AND a.status = 'active'
  JOIN public.members m
    ON m.workspace_id = w.workspace_id AND m.user_id = w.created_by
   AND m.role IN ('owner', 'admin', 'operator')
  WHERE w.status = 'active'
    AND w.enabled
    AND w.trigger_kind = 'data'
    AND w.trigger->>'projectId' = p_project_id::text
    AND w.trigger->>'table' = p_table
    AND jsonb_typeof(w.trigger->'ops') = 'array'
    AND w.trigger->'ops' ? p_op
    AND (
      EXISTS (SELECT 1 FROM public.studio_projects p WHERE p.id = p_project_id AND p.workspace_id = w.workspace_id)
      OR EXISTS (SELECT 1 FROM public.studio_code_projects p WHERE p.id = p_project_id AND p.workspace_id = w.workspace_id)
    )
  ORDER BY w.created_at, w.id
  LIMIT 20
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
CREATE TRIGGER agent_tasks_defaults
BEFORE INSERT OR UPDATE ON agent_tasks
FOR EACH ROW EXECUTE FUNCTION agent_flow_defaults();
--> statement-breakpoint
CREATE TRIGGER agent_task_runs_defaults
BEFORE INSERT OR UPDATE ON agent_task_runs
FOR EACH ROW EXECUTE FUNCTION agent_flow_defaults();
--> statement-breakpoint
CREATE TRIGGER agent_workflows_defaults
BEFORE INSERT OR UPDATE ON agent_workflows
FOR EACH ROW EXECUTE FUNCTION agent_flow_defaults();
--> statement-breakpoint
CREATE TRIGGER agent_workflow_runs_defaults
BEFORE INSERT OR UPDATE ON agent_workflow_runs
FOR EACH ROW EXECUTE FUNCTION agent_flow_defaults();
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  agent_flow_defaults(),
  agent_flow_owner(text, uuid),
  due_agent_flows(timestamp with time zone, integer),
  resolve_workflow_entry(text, text),
  workflows_for_data_change(uuid, text, text)
FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  agent_flow_owner(text, uuid),
  due_agent_flows(timestamp with time zone, integer),
  resolve_workflow_entry(text, text),
  workflows_for_data_change(uuid, text, text)
TO delegate_app;
--> statement-breakpoint
RESET ROLE;
