CREATE TABLE "occupancy_snapshot" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"site_id" text NOT NULL,
	"unit_type_id" text NOT NULL,
	"day" date NOT NULL,
	"occupied" integer NOT NULL,
	"rentable" integer NOT NULL,
	CONSTRAINT "occupancy_snapshot_orgId_unitTypeId_day_unique" UNIQUE("org_id","unit_type_id","day")
);
--> statement-breakpoint
CREATE TABLE "street_rate_change" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"unit_type_id" text NOT NULL,
	"old_rate" bigint,
	"new_rate" bigint NOT NULL,
	"on" date NOT NULL,
	"source" text NOT NULL,
	"recommendation_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "street_rate_limit" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"unit_type_id" text NOT NULL,
	"min" bigint NOT NULL,
	"max" bigint NOT NULL,
	"source" text NOT NULL,
	"set_by" text NOT NULL,
	"set_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "street_rate_limit_orgId_unitTypeId_unique" UNIQUE("org_id","unit_type_id")
);
--> statement-breakpoint
CREATE TABLE "street_rate_recommendation" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"period" text NOT NULL,
	"site_id" text NOT NULL,
	"unit_type_id" text NOT NULL,
	"current_rate" bigint NOT NULL,
	"proposed_rate" bigint NOT NULL,
	"delta" bigint NOT NULL,
	"delta_bp" integer NOT NULL,
	"reasons" jsonb NOT NULL,
	"explanation" text NOT NULL,
	"signals" jsonb NOT NULL,
	"version" text NOT NULL,
	"status" text NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"applied_at" timestamp with time zone,
	"apply_attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "unit" ADD COLUMN "status_since" date;--> statement-breakpoint
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['occupancy_snapshot', 'street_rate_limit', 'street_rate_recommendation', 'street_rate_change'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I TO stowly_app USING (org_id = current_setting(''app.org_id'', true)) WITH CHECK (org_id = current_setting(''app.org_id'', true))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO stowly_app', t);
  END LOOP;
END $$;
