ALTER TABLE "lease" ADD COLUMN "balance_due" bigint;--> statement-breakpoint
ALTER TABLE "lease" ADD COLUMN "past_due_since" date;--> statement-breakpoint
CREATE TABLE "payment_reminder" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"lease_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"site_id" text NOT NULL,
	"past_due_since" date NOT NULL,
	"day_mark" integer NOT NULL,
	"balance_due" bigint NOT NULL,
	"status" text NOT NULL,
	"status_reason" text,
	"template_id" text,
	"subject" text,
	"body" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"provider_id" text,
	"last_error" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_reminder_orgId_id_unique" UNIQUE("org_id","id"),
	CONSTRAINT "payment_reminder_orgId_leaseId_pastDueSince_dayMark_unique" UNIQUE("org_id","lease_id","past_due_since","day_mark")
);
--> statement-breakpoint
ALTER TABLE "payment_reminder" ADD CONSTRAINT "payment_reminder_org_id_lease_id_lease_org_id_id_fk" FOREIGN KEY ("org_id","lease_id") REFERENCES "public"."lease"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reminder" ADD CONSTRAINT "payment_reminder_org_id_tenant_id_tenant_org_id_id_fk" FOREIGN KEY ("org_id","tenant_id") REFERENCES "public"."tenant"("org_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reminder" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payment_reminder" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_isolation ON "payment_reminder" TO stowly_app USING (org_id = current_setting('app.org_id', true)) WITH CHECK (org_id = current_setting('app.org_id', true));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "payment_reminder" TO stowly_app;
