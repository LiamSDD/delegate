ALTER TABLE "model_role_assignments" ADD COLUMN "effort" text;--> statement-breakpoint
ALTER TABLE "model_role_assignments" ADD CONSTRAINT "model_role_assignments_effort" CHECK ("model_role_assignments"."effort" IS NULL OR "model_role_assignments"."effort" IN ('low', 'medium', 'high', 'xhigh', 'max'));
