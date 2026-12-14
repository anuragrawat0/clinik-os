DO $$
DECLARE tenant uuid;
BEGIN
  FOR tenant IN SELECT id FROM organizations LOOP
    PERFORM set_config('app.current_org_id', tenant::text, true);
    DELETE FROM invitations WHERE organization_id = tenant AND role = 'patient';
  END LOOP;
  PERFORM set_config('app.current_org_id', '', true);
END $$;

ALTER TABLE invitations DROP CONSTRAINT invitations_patient_fkey;
ALTER TABLE invitations DROP CONSTRAINT invitations_role_check;
ALTER TABLE invitations DROP CONSTRAINT invitations_role_scope_check;
ALTER TABLE invitations
  ADD CONSTRAINT invitations_role_check
    CHECK (role IN ('org_owner','org_admin','branch_manager','doctor','receptionist')),
  ADD CONSTRAINT invitations_role_scope_check CHECK (
    (role IN ('org_owner','org_admin') AND branch_id IS NULL AND patient_id IS NULL)
    OR (role IN ('branch_manager','doctor','receptionist') AND branch_id IS NOT NULL AND patient_id IS NULL)
  );
DROP TABLE consultation_messages;
DROP TABLE video_sessions;
DROP TABLE patient_accounts;
