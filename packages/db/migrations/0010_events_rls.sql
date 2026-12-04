DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['outbox_event', 'webhook_endpoint', 'webhook_delivery', 'inbound_secret', 'inbound_event', 'tenant_signal'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I TO stowly_app USING (org_id = current_setting(''app.org_id'', true)) WITH CHECK (org_id = current_setting(''app.org_id'', true))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO stowly_app', t);
  END LOOP;
END $$;
--> statement-breakpoint
-- Removing a connection deletes its endpoint row; nothing else is deleted by the app.
GRANT DELETE ON webhook_endpoint TO stowly_app;
