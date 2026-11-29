CREATE TABLE "studio_attachments" (
	"workspace_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"attachment" jsonb NOT NULL,
	"text" text,
	"media_type" text,
	"bytes" bytea,
	"size" integer DEFAULT 0 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone DEFAULT (now() + interval '1 day') NOT NULL,
	CONSTRAINT "studio_attachments_pkey" PRIMARY KEY ("workspace_id", "sha256"),
	CONSTRAINT "studio_attachments_hash_format" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "studio_attachments_attachment_object" CHECK (jsonb_typeof("attachment") = 'object' AND pg_column_size("attachment") <= 4096),
	CONSTRAINT "studio_attachments_text_bounded" CHECK ("text" IS NULL OR char_length("text") <= 20000),
	CONSTRAINT "studio_attachments_image_type" CHECK ("media_type" IS NULL OR "media_type" in ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
	CONSTRAINT "studio_attachments_image_pair" CHECK (("bytes" IS NULL) = ("media_type" IS NULL)),
	CONSTRAINT "studio_attachments_size_matches" CHECK ("size" = coalesce(octet_length("bytes"), 0) AND "size" between 0 and 5242880),
	CONSTRAINT "studio_attachments_created_by_length" CHECK (char_length("created_by") between 1 and 200),
	CONSTRAINT "studio_attachments_expiry_bounded" CHECK ("expires_at" > "created_at" AND "expires_at" <= "created_at" + interval '2 days')
);
--> statement-breakpoint
ALTER TABLE "studio_attachments" ADD CONSTRAINT "studio_attachments_workspace_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "studio_attachments_expiry_idx" ON "studio_attachments" USING btree ("expires_at");
--> statement-breakpoint
ALTER TABLE studio_attachments ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE studio_attachments FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "studio_attachments_select" ON "studio_attachments" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator', 'viewer'));
--> statement-breakpoint
CREATE POLICY "studio_attachments_insert" ON "studio_attachments" AS PERMISSIVE FOR INSERT TO "delegate_app" WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_attachments_update" ON "studio_attachments" AS PERMISSIVE FOR UPDATE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator')) WITH CHECK (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_attachments_delete" ON "studio_attachments" AS PERMISSIVE FOR DELETE TO "delegate_app" USING (app_workspace_role("workspace_id") in ('owner', 'admin', 'operator'));
--> statement-breakpoint
CREATE POLICY "studio_attachments_definer_select" ON "studio_attachments" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);
--> statement-breakpoint
CREATE POLICY "studio_attachments_definer_delete" ON "studio_attachments" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON TABLE studio_attachments TO delegate_app;
--> statement-breakpoint
GRANT UPDATE (attachment, text, media_type, bytes, size, created_at, expires_at) ON TABLE studio_attachments TO delegate_app;
--> statement-breakpoint
GRANT SELECT, DELETE ON TABLE studio_attachments TO delegate_definer;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION sweep_studio_attachments()
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  removed integer;
BEGIN
  DELETE FROM public.studio_attachments a WHERE a.expires_at <= now();
  GET DIAGNOSTICS removed = ROW_COUNT;
  RETURN removed;
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION sweep_studio_attachments() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION sweep_studio_attachments() TO delegate_app;
--> statement-breakpoint
RESET ROLE;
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
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
ALTER FUNCTION delete_workspace_data(uuid) OWNER TO delegate_definer;
--> statement-breakpoint
RESET ROLE;
