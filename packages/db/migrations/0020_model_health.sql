CREATE TABLE "model_health" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "model_health_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"kind" text NOT NULL,
	"ok" boolean NOT NULL,
	"latency_ms" integer,
	"first_token_ms" integer,
	"failure" text,
	"detail" text,
	"probed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "model_health_kind" CHECK ("model_health"."kind" in ('text', 'tool', 'catalogue')),
	CONSTRAINT "model_health_detail_length" CHECK (char_length("model_health"."detail") <= 200),
	CONSTRAINT "model_health_provider_length" CHECK (char_length("model_health"."provider") between 1 and 64),
	CONSTRAINT "model_health_model_length" CHECK (char_length("model_health"."model") between 1 and 200),
	CONSTRAINT "model_health_failure_format" CHECK ("model_health"."failure" ~ '^[a-z_]{1,40}$'),
	CONSTRAINT "model_health_timings_nonnegative" CHECK (coalesce("model_health"."latency_ms", 0) >= 0 and coalesce("model_health"."first_token_ms", 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "model_health_slot" (
	"name" text PRIMARY KEY NOT NULL,
	"claimed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "model_health_entry_idx" ON "model_health" USING btree ("provider","model","probed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "model_health_probed_idx" ON "model_health" USING btree ("probed_at");--> statement-breakpoint
ALTER TABLE "model_health" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "model_health_slot" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE model_health FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE model_health_slot FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "model_health_select" ON "model_health" AS PERMISSIVE FOR SELECT TO "delegate_app" USING (true);--> statement-breakpoint
CREATE POLICY "model_health_definer_select" ON "model_health" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "model_health_definer_insert" ON "model_health" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "model_health_definer_delete" ON "model_health" AS PERMISSIVE FOR DELETE TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "model_health_slot_definer_select" ON "model_health_slot" AS PERMISSIVE FOR SELECT TO "delegate_definer" USING (true);--> statement-breakpoint
CREATE POLICY "model_health_slot_definer_insert" ON "model_health_slot" AS PERMISSIVE FOR INSERT TO "delegate_definer" WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "model_health_slot_definer_update" ON "model_health_slot" AS PERMISSIVE FOR UPDATE TO "delegate_definer" USING (true) WITH CHECK (true);--> statement-breakpoint
GRANT SELECT ON TABLE model_health TO delegate_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON TABLE model_health TO delegate_definer;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE model_health_slot TO delegate_definer;--> statement-breakpoint
CREATE OR REPLACE FUNCTION record_model_probes(p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_stored integer;
BEGIN
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'record_model_probes takes a JSON array of rows' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_rows) > 64 THEN
    RAISE EXCEPTION 'record_model_probes takes at most 64 rows per call' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_rows) AS r(probed_at timestamptz)
    WHERE r.probed_at > now() + interval '5 minutes'
  ) THEN
    RAISE EXCEPTION 'record_model_probes refuses a row dated in the future' USING ERRCODE = '22023';
  END IF;
  WITH pruned AS (
    DELETE FROM public.model_health h WHERE h.probed_at < now() - interval '24 hours'
  ),
  stored AS (
    INSERT INTO public.model_health
      (provider, model, kind, ok, latency_ms, first_token_ms, failure, detail, probed_at)
    SELECT r.provider, r.model, r.kind, r.ok, r.latency_ms, r.first_token_ms, r.failure, r.detail,
           coalesce(r.probed_at, now())
    FROM jsonb_to_recordset(p_rows) AS r(
      provider text, model text, kind text, ok boolean, latency_ms integer,
      first_token_ms integer, failure text, detail text, probed_at timestamptz
    )
    WHERE coalesce(r.probed_at, now()) >= now() - interval '24 hours'
    RETURNING 1
  )
  SELECT count(*)::integer INTO v_stored FROM stored;
  RETURN v_stored;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION claim_model_probe_slot(p_window_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_claimed boolean;
BEGIN
  IF p_window_seconds IS NULL OR p_window_seconds NOT BETWEEN 1 AND 86400 THEN
    RAISE EXCEPTION 'claim_model_probe_slot takes a window between 1 and 86400 seconds' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.model_health_slot AS s (name, claimed_at)
  VALUES ('probe', clock_timestamp())
  ON CONFLICT (name) DO UPDATE SET claimed_at = excluded.claimed_at
  WHERE s.claimed_at <= clock_timestamp() - make_interval(secs => p_window_seconds)
  RETURNING true INTO v_claimed;
  RETURN coalesce(v_claimed, false);
END
$$;
--> statement-breakpoint
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION record_model_probes(jsonb) OWNER TO delegate_definer;
--> statement-breakpoint
ALTER FUNCTION claim_model_probe_slot(integer) OWNER TO delegate_definer;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION
  record_model_probes(jsonb),
  claim_model_probe_slot(integer)
FROM PUBLIC;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION
  record_model_probes(jsonb),
  claim_model_probe_slot(integer)
TO delegate_app;
--> statement-breakpoint
RESET ROLE;
