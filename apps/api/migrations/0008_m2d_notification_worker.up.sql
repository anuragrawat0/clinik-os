GRANT SELECT ON appointments TO clinic_worker;
GRANT SELECT, UPDATE (status, attempts, last_error, sent_at) ON notifications TO clinic_worker;

CREATE POLICY worker_due_select ON notifications FOR SELECT TO clinic_worker
  USING (
    app_current_org() IS NULL
    AND status IN ('pending', 'sending')
    AND scheduled_for <= now() + interval '1 minute'
  );

CREATE POLICY worker_due_update ON notifications FOR UPDATE TO clinic_worker
  USING (app_current_org() IS NULL AND status IN ('pending', 'sending'))
  WITH CHECK (app_current_org() IS NULL AND status IN ('pending', 'sending'));
