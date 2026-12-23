-- Performance composite indexes for hot query paths (P10)
-- Safe additive migration: creates non-blocking read indexes only; no table rewrites or data mutations.
-- Rollback: DROP INDEX IF EXISTS <index_name>;

CREATE INDEX IF NOT EXISTS "inventory_balances_location_id_updated_at_idx" ON "inventory_balances"("location_id", "updated_at");
CREATE INDEX IF NOT EXISTS "ledger_entries_location_id_created_at_idx" ON "ledger_entries"("location_id", "created_at");
CREATE INDEX IF NOT EXISTS "ledger_entries_product_id_created_at_idx" ON "ledger_entries"("product_id", "created_at");
CREATE INDEX IF NOT EXISTS "sessions_user_id_is_revoked_idx" ON "sessions"("user_id", "is_revoked");
CREATE INDEX IF NOT EXISTS "stock_requests_status_created_at_idx" ON "stock_requests"("status", "created_at");
CREATE INDEX IF NOT EXISTS "stock_requests_project_id_created_at_idx" ON "stock_requests"("project_id", "created_at");
CREATE INDEX IF NOT EXISTS "stock_requests_source_location_id_idx" ON "stock_requests"("source_location_id");
CREATE INDEX IF NOT EXISTS "stock_requests_destination_location_id_idx" ON "stock_requests"("destination_location_id");
CREATE INDEX IF NOT EXISTS "shipments_status_created_at_idx" ON "shipments"("status", "created_at");
CREATE INDEX IF NOT EXISTS "shipments_destination_location_id_created_at_idx" ON "shipments"("destination_location_id", "created_at");
CREATE INDEX IF NOT EXISTS "production_runs_project_id_created_at_idx" ON "production_runs"("project_id", "created_at");
CREATE INDEX IF NOT EXISTS "production_runs_status_created_at_idx" ON "production_runs"("status", "created_at");
CREATE INDEX IF NOT EXISTS "department_issues_project_id_created_at_idx" ON "department_issues"("project_id", "created_at");
CREATE INDEX IF NOT EXISTS "department_returns_project_id_created_at_idx" ON "department_returns"("project_id", "created_at");
CREATE INDEX IF NOT EXISTS "import_batches_uploaded_by_id_created_at_idx" ON "import_batches"("uploaded_by_id", "created_at");
CREATE INDEX IF NOT EXISTS "notifications_recipient_user_id_read_at_idx" ON "notifications"("recipient_user_id", "read_at");
CREATE INDEX IF NOT EXISTS "notifications_recipient_user_id_created_at_idx" ON "notifications"("recipient_user_id", "created_at");
CREATE INDEX IF NOT EXISTS "audit_events_action_occurred_at_idx" ON "audit_events"("action", "occurred_at");
CREATE INDEX IF NOT EXISTS "audit_events_correlation_id_idx" ON "audit_events"("correlation_id");
