CREATE TABLE "competitor_price" (
	"id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
	"org_id" text NOT NULL,
	"unit_type_id" text NOT NULL,
	"competitor" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"price" bigint NOT NULL,
	"seen_on" date NOT NULL,
	"source" text NOT NULL,
	"entered_by" text NOT NULL,
	"via" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competitor_price_orgId_id_unique" UNIQUE("org_id","id")
);
--> statement-breakpoint
ALTER TABLE "competitor_price" ADD CONSTRAINT "competitor_price_org_id_unit_type_id_unit_type_org_id_id_fk" FOREIGN KEY ("org_id","unit_type_id") REFERENCES "public"."unit_type"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitor_price" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "competitor_price" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_isolation ON "competitor_price" TO stowly_app USING (org_id = current_setting('app.org_id', true)) WITH CHECK (org_id = current_setting('app.org_id', true));--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "competitor_price" TO stowly_app;
