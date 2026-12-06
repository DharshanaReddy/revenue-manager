CREATE TABLE "retention_offer" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"recommendation_id" text NOT NULL,
	"lease_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"site_id" text NOT NULL,
	"run_id" text NOT NULL,
	"group_name" text NOT NULL,
	"stratum" text NOT NULL,
	"randomized" boolean NOT NULL,
	"options" jsonb NOT NULL,
	"chosen" jsonb,
	"status" text NOT NULL,
	"closes_on" date NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"provider_id" text,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"letter_id" text,
	"version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "retention_offer_orgId_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "retention_offer_orgId_recommendationId_unique" UNIQUE("org_id","recommendation_id")
);
--> statement-breakpoint
ALTER TABLE "retention_offer" ADD CONSTRAINT "retention_offer_org_id_recommendation_id_rate_recommendation_org_id_id_fk" FOREIGN KEY ("org_id","recommendation_id") REFERENCES "public"."rate_recommendation"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retention_offer" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "retention_offer" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_isolation ON "retention_offer" TO stowly_app USING (org_id = current_setting('app.org_id', true)) WITH CHECK (org_id = current_setting('app.org_id', true));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "retention_offer" TO stowly_app;
