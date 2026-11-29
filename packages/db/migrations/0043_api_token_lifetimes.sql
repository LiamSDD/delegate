ALTER TABLE "api_tokens" DROP CONSTRAINT "api_tokens_oauth_fields";--> statement-breakpoint
ALTER TABLE "api_tokens" DROP CONSTRAINT "api_tokens_scopes_known";--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_oauth_fields" CHECK (("api_tokens"."audience" is null and ("api_tokens"."scopes" is null or "api_tokens"."scopes" = array['runs:read']::text[])) or ("api_tokens"."audience" is not null and "api_tokens"."expires_at" is not null and "api_tokens"."scopes" is not null));--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_scopes_known" CHECK ("api_tokens"."scopes" is null or (cardinality("api_tokens"."scopes") between 1 and 3 and "api_tokens"."scopes" <@ array['missions:run', 'agents:run', 'runs:read']::text[]));
