DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['conversation', 'chat_message', 'pending_confirmation'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY org_isolation ON %I TO stowly_app USING (org_id = current_setting(''app.org_id'', true)) WITH CHECK (org_id = current_setting(''app.org_id'', true))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO stowly_app', t);
  END LOOP;
END $$;
