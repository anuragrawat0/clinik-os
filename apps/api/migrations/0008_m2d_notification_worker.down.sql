DROP POLICY worker_due_update ON notifications;
DROP POLICY worker_due_select ON notifications;
REVOKE SELECT, UPDATE (status, attempts, last_error, sent_at) ON notifications FROM clinic_worker;
REVOKE SELECT ON appointments FROM clinic_worker;
