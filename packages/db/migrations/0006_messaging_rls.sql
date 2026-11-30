DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['proactive_message', 'owner_preference'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I TO stowly_app USING (org_id = current_setting(''app.org_id'', true)) WITH CHECK (org_id = current_setting(''app.org_id'', true))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO stowly_app', t);
  END LOOP;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stowly_worker') THEN CREATE ROLE stowly_worker NOLOGIN; END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN EXECUTE format('GRANT stowly_worker TO %I', current_user); END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO stowly_worker;
--> statement-breakpoint
-- The worker may list organization IDs and nothing else. Everything else it does goes through withOrg.
GRANT SELECT (id) ON organization TO stowly_worker;
--> statement-breakpoint
CREATE POLICY worker_list ON organization FOR SELECT TO stowly_worker USING (true);
