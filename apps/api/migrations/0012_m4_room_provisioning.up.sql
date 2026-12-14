ALTER TABLE video_sessions
  ADD COLUMN room_creation_claimed boolean NOT NULL DEFAULT false,
  ADD COLUMN pending_room_deletions text[] NOT NULL DEFAULT '{}';

-- M4 recorded a successful join before returning its token. Preserve those room names
-- as already provisioned, using the same transaction-local tenant context as runtime.
DO $$
DECLARE tenant uuid;
BEGIN
  FOR tenant IN SELECT id FROM organizations LOOP
    PERFORM set_config('app.current_org_id', tenant::text, true);
    UPDATE video_sessions s SET room_creation_claimed = true
      WHERE s.organization_id = tenant
        AND EXISTS (
          SELECT 1 FROM audit_logs a
          WHERE a.organization_id = tenant AND a.resource_type = 'video_session'
            AND a.resource_id = s.id::text AND a.action = 'video.join'
        );
  END LOOP;
  PERFORM set_config('app.current_org_id', '', true);
END $$;
