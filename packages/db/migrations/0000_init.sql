CREATE TABLE "app_user" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"email" text NOT NULL,
	"name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "app_user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "audit_event" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calibration_version" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"move_out_table" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "holdout_assignment" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"run_id" text NOT NULL,
	"lease_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"group_name" text NOT NULL,
	"stratum" text NOT NULL,
	"randomized" boolean NOT NULL,
	"risk_band" text NOT NULL,
	"baseline_rent" bigint NOT NULL,
	"table_prob" double precision NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	CONSTRAINT "holdout_assignment_orgId_runId_leaseId_unique" UNIQUE("org_id","run_id","lease_id")
);
--> statement-breakpoint
CREATE TABLE "import_batch" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"kind" text NOT NULL,
	"rows" integer NOT NULL,
	"data_as_of" timestamp with time zone NOT NULL,
	"imported_by" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lease" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"site_id" text NOT NULL,
	"unit_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"external_id" text NOT NULL,
	"move_in_date" date,
	"move_out_date" date,
	"current_rent" bigint,
	"billing_day" integer,
	"status" text NOT NULL,
	"on_promo" boolean DEFAULT false NOT NULL,
	"promo_end_date" date,
	"delinquent" boolean,
	"late_payment_last6m" boolean,
	CONSTRAINT "lease_orgId_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "lease_orgId_siteId_externalId_unique" UNIQUE("org_id","site_id","external_id")
);
--> statement-breakpoint
CREATE TABLE "lease_skip" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"run_id" text NOT NULL,
	"lease_id" text NOT NULL,
	"reason" text NOT NULL,
	"detail" text,
	CONSTRAINT "lease_skip_orgId_leaseId_runId_unique" UNIQUE("org_id","lease_id","run_id")
);
--> statement-breakpoint
CREATE TABLE "manual_task" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"recommendation_id" text,
	"notice_id" text,
	"kind" text NOT NULL,
	"dedupe_key" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"detail" jsonb,
	"done_by" text,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "manual_task_orgId_dedupeKey_unique" UNIQUE("org_id","dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "membership" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_orgId_userId_unique" UNIQUE("org_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "notice" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"run_id" text NOT NULL,
	"site_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"template_id" text NOT NULL,
	"kind" text NOT NULL,
	"batch_key" text NOT NULL,
	"channel" text NOT NULL,
	"body" text NOT NULL,
	"subject" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"provider_id" text,
	"last_error" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notice_orgId_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "notice_orgId_batchKey_unique" UNIQUE("org_id","batch_key")
);
--> statement-breakpoint
CREATE TABLE "notice_template" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"jurisdiction" text NOT NULL,
	"kind" text NOT NULL,
	"version" integer NOT NULL,
	"subject" text NOT NULL,
	"greeting" text NOT NULL,
	"closing" text NOT NULL,
	"required_wording" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notice_template_orgId_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "notice_template_orgId_jurisdiction_kind_version_unique" UNIQUE("org_id","jurisdiction","kind","version")
);
--> statement-breakpoint
CREATE TABLE "organization" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"name" text NOT NULL,
	"currency" text NOT NULL,
	"locale" text NOT NULL,
	"ai_name" text NOT NULL,
	"feature_enabled" boolean DEFAULT false NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outcome" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"run_id" text NOT NULL,
	"lease_id" text NOT NULL,
	"group_name" text NOT NULL,
	"checkpoint" integer NOT NULL,
	"still_tenant" boolean NOT NULL,
	"rent_billed" bigint NOT NULL,
	"moved_out_date" date,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outcome_orgId_runId_leaseId_checkpoint_unique" UNIQUE("org_id","run_id","lease_id","checkpoint")
);
--> statement-breakpoint
CREATE TABLE "rate_history" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"lease_id" text NOT NULL,
	"old_rent" bigint NOT NULL,
	"new_rent" bigint NOT NULL,
	"effective_date" date NOT NULL,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rate_history_orgId_leaseId_effectiveDate_newRent_unique" UNIQUE("org_id","lease_id","effective_date","new_rent")
);
--> statement-breakpoint
CREATE TABLE "rate_recommendation" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"run_id" text NOT NULL,
	"lease_id" text NOT NULL,
	"unit_id" text NOT NULL,
	"site_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"current_rent" bigint NOT NULL,
	"street_rate_at_calc" bigint NOT NULL,
	"proposed_rent" bigint NOT NULL,
	"delta" bigint NOT NULL,
	"delta_bp" integer NOT NULL,
	"reason_codes" jsonb NOT NULL,
	"explanation" text NOT NULL,
	"risk_score" integer NOT NULL,
	"risk_band" text NOT NULL,
	"payment_history_unknown" boolean NOT NULL,
	"expected_move_out_prob" double precision NOT NULL,
	"expected_net12m" bigint NOT NULL,
	"engine_version" text NOT NULL,
	"forecast_version" text NOT NULL,
	"status" text NOT NULL,
	"status_reason" text,
	"held_from" text,
	"effective_date" date,
	"notice_scheduled_at" timestamp with time zone,
	"notice_sent_at" timestamp with time zone,
	"notice_id" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"edited_from_rent" bigint,
	"applied_at" timestamp with time zone,
	"apply_attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	CONSTRAINT "rate_recommendation_orgId_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "rate_recommendation_orgId_leaseId_runId_unique" UNIQUE("org_id","lease_id","run_id")
);
--> statement-breakpoint
CREATE TABLE "revenue_settings" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"site_id" text,
	"goal" text,
	"values" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "revenue_settings_orgId_siteId_unique" UNIQUE NULLS NOT DISTINCT("org_id","site_id")
);
--> statement-breakpoint
CREATE TABLE "run" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"period" text NOT NULL,
	"sequence" integer NOT NULL,
	"trigger" text NOT NULL,
	"status" text NOT NULL,
	"mode" text NOT NULL,
	"engine_version" text NOT NULL,
	"forecast_version" text NOT NULL,
	"seed" text NOT NULL,
	"input_hash" text NOT NULL,
	"settings_snapshot" jsonb NOT NULL,
	"move_out_table" jsonb NOT NULL,
	"counts" jsonb NOT NULL,
	"forecast" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "run_orgId_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "run_orgId_period_sequence_unique" UNIQUE("org_id","period","sequence")
);
--> statement-breakpoint
CREATE TABLE "site" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"address" text NOT NULL,
	"time_zone" text NOT NULL,
	"jurisdiction" text NOT NULL,
	"contact" text NOT NULL,
	"notice_days" integer,
	"notice_confirmed_by" text,
	"notice_confirmed_at" timestamp with time zone,
	"requires_mail" boolean DEFAULT false NOT NULL,
	"data_as_of" timestamp with time zone,
	CONSTRAINT "site_orgId_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "site_orgId_externalId_unique" UNIQUE("org_id","external_id")
);
--> statement-breakpoint
CREATE TABLE "tenant" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"external_id" text NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"postal_address" text,
	"erased_at" timestamp with time zone,
	CONSTRAINT "tenant_orgId_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "tenant_orgId_externalId_unique" UNIQUE("org_id","external_id")
);
--> statement-breakpoint
CREATE TABLE "unit" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"site_id" text NOT NULL,
	"unit_type_id" text NOT NULL,
	"external_id" text NOT NULL,
	"label" text NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "unit_orgId_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "unit_orgId_siteId_externalId_unique" UNIQUE("org_id","site_id","external_id")
);
--> statement-breakpoint
CREATE TABLE "unit_type" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"site_id" text NOT NULL,
	"label" text NOT NULL,
	"street_rate" bigint,
	"area" text,
	CONSTRAINT "unit_type_orgId_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "unit_type_orgId_siteId_label_unique" UNIQUE("org_id","site_id","label")
);
--> statement-breakpoint
ALTER TABLE "holdout_assignment" ADD CONSTRAINT "holdout_assignment_org_id_lease_id_lease_org_id_id_fk" FOREIGN KEY ("org_id","lease_id") REFERENCES "public"."lease"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lease" ADD CONSTRAINT "lease_org_id_site_id_site_org_id_id_fk" FOREIGN KEY ("org_id","site_id") REFERENCES "public"."site"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lease" ADD CONSTRAINT "lease_org_id_unit_id_unit_org_id_id_fk" FOREIGN KEY ("org_id","unit_id") REFERENCES "public"."unit"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lease" ADD CONSTRAINT "lease_org_id_tenant_id_tenant_org_id_id_fk" FOREIGN KEY ("org_id","tenant_id") REFERENCES "public"."tenant"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lease_skip" ADD CONSTRAINT "lease_skip_org_id_run_id_run_org_id_id_fk" FOREIGN KEY ("org_id","run_id") REFERENCES "public"."run"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice" ADD CONSTRAINT "notice_org_id_tenant_id_tenant_org_id_id_fk" FOREIGN KEY ("org_id","tenant_id") REFERENCES "public"."tenant"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notice" ADD CONSTRAINT "notice_org_id_template_id_notice_template_org_id_id_fk" FOREIGN KEY ("org_id","template_id") REFERENCES "public"."notice_template"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outcome" ADD CONSTRAINT "outcome_org_id_lease_id_lease_org_id_id_fk" FOREIGN KEY ("org_id","lease_id") REFERENCES "public"."lease"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_history" ADD CONSTRAINT "rate_history_org_id_lease_id_lease_org_id_id_fk" FOREIGN KEY ("org_id","lease_id") REFERENCES "public"."lease"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_recommendation" ADD CONSTRAINT "rate_recommendation_org_id_run_id_run_org_id_id_fk" FOREIGN KEY ("org_id","run_id") REFERENCES "public"."run"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rate_recommendation" ADD CONSTRAINT "rate_recommendation_org_id_lease_id_lease_org_id_id_fk" FOREIGN KEY ("org_id","lease_id") REFERENCES "public"."lease"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_settings" ADD CONSTRAINT "revenue_settings_org_id_site_id_site_org_id_id_fk" FOREIGN KEY ("org_id","site_id") REFERENCES "public"."site"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site" ADD CONSTRAINT "site_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit" ADD CONSTRAINT "unit_org_id_site_id_site_org_id_id_fk" FOREIGN KEY ("org_id","site_id") REFERENCES "public"."site"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit" ADD CONSTRAINT "unit_org_id_unit_type_id_unit_type_org_id_id_fk" FOREIGN KEY ("org_id","unit_type_id") REFERENCES "public"."unit_type"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_type" ADD CONSTRAINT "unit_type_org_id_site_id_site_org_id_id_fk" FOREIGN KEY ("org_id","site_id") REFERENCES "public"."site"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_live_increase_per_lease" ON "rate_recommendation" USING btree ("org_id","lease_id") WHERE status in ('pending_approval','approved','edited','held','awaiting_mail_confirmation','notice_sent','awaiting_manual_apply','apply_failed');