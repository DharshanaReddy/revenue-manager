CREATE TABLE "value_point" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"text" text NOT NULL,
	"position" integer NOT NULL,
	"approved" boolean DEFAULT false NOT NULL,
	"created_by" text NOT NULL,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "notice" ADD COLUMN "style" text DEFAULT 'plain' NOT NULL;--> statement-breakpoint
ALTER TABLE "notice" ADD COLUMN "style_randomized" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notice" ADD COLUMN "style_stratum" text;--> statement-breakpoint
ALTER TABLE "value_point" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "value_point" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY org_isolation ON "value_point" TO stowly_app USING (org_id = current_setting('app.org_id', true)) WITH CHECK (org_id = current_setting('app.org_id', true));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "value_point" TO stowly_app;
