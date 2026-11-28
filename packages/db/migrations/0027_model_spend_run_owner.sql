
GRANT CREATE ON SCHEMA public TO delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpointCREATE OR REPLACE FUNCTION record_model_spend(p_workspace_id uuid, p_month date, p_micro_usd bigint, p_tokens bigint, p_run_id uuid DEFAULT NULL)
RETURNS bigint
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  total bigint;
  month_start date := date_trunc('month', p_month)::date;
  claimed uuid;
  prior_micro_usd bigint;
  prior_tokens bigint;
  added_micro_usd bigint := p_micro_usd;
  added_tokens bigint := p_tokens;
BEGIN
  IF coalesce(public.app_workspace_role(p_workspace_id), '') NOT IN ('owner', 'admin', 'operator') THEN
    RAISE EXCEPTION 'record_model_spend: workspace not found' USING ERRCODE = 'no_data_found';
  END IF;
  IF p_micro_usd < 0 OR p_tokens < 0 THEN
    RAISE EXCEPTION 'record_model_spend: amounts must not be negative' USING ERRCODE = 'check_violation';
  END IF;
  IF p_run_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.runs r WHERE r.id = p_run_id AND r.workspace_id <> p_workspace_id
  ) THEN
    RAISE EXCEPTION 'record_model_spend: the run belongs to another workspace' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_run_id IS NOT NULL THEN
    INSERT INTO public.model_spend_runs (workspace_id, run_id, month, micro_usd, tokens)
    VALUES (p_workspace_id, p_run_id, month_start, p_micro_usd, p_tokens)
    ON CONFLICT (run_id) DO NOTHING
    RETURNING run_id INTO claimed;
    IF claimed IS NULL THEN
      SELECT r.micro_usd, r.tokens INTO prior_micro_usd, prior_tokens
      FROM public.model_spend_runs r
      WHERE r.run_id = p_run_id AND r.workspace_id = p_workspace_id
      FOR UPDATE;
      added_micro_usd := CASE WHEN FOUND THEN greatest(p_micro_usd - prior_micro_usd, 0) ELSE 0 END;
      added_tokens := CASE WHEN FOUND THEN greatest(p_tokens - prior_tokens, 0) ELSE 0 END;
      IF added_micro_usd = 0 AND added_tokens = 0 THEN
        SELECT s.micro_usd INTO total FROM public.model_spend s
        WHERE s.workspace_id = p_workspace_id AND s.month = month_start;
        RETURN coalesce(total, 0);
      END IF;
      UPDATE public.model_spend_runs r
      SET micro_usd = r.micro_usd + added_micro_usd, tokens = r.tokens + added_tokens, settled_at = now()
      WHERE r.run_id = p_run_id;
    END IF;
  END IF;
  INSERT INTO public.model_spend AS s (workspace_id, month, micro_usd, tokens)
  VALUES (p_workspace_id, month_start, added_micro_usd, added_tokens)
  ON CONFLICT (workspace_id, month) DO UPDATE
    SET micro_usd = s.micro_usd + EXCLUDED.micro_usd, tokens = s.tokens + EXCLUDED.tokens
  RETURNING s.micro_usd INTO total;
  RETURN total;
END
$$;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
REVOKE CREATE ON SCHEMA public FROM delegate_definer;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
ALTER FUNCTION record_model_spend(uuid, date, bigint, bigint, uuid) OWNER TO delegate_definer;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
REVOKE ALL ON FUNCTION record_model_spend(uuid, date, bigint, bigint, uuid) FROM PUBLIC;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
SET ROLE delegate_definer;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION record_model_spend(uuid, date, bigint, bigint, uuid) TO delegate_app;
--> statement-breakpoint
RESET ROLE;
--> statement-breakpoint
GRANT UPDATE ON TABLE model_spend_runs TO delegate_definer;
