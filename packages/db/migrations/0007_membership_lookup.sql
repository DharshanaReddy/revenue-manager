-- Sign-in needs to know a user's organizations before one is chosen. The worker role may read exactly these columns.
GRANT SELECT (org_id, user_id, role, created_at) ON membership TO stowly_worker;
--> statement-breakpoint
CREATE POLICY worker_lookup ON membership FOR SELECT TO stowly_worker USING (true);
