-- Migration 0005: Production Work Shifts Uniqueness & Real Shift Readiness
-- Ensures each Legal Entity has deterministic unique shift codes and removes any reliance on hardcoded shift constants.

CREATE UNIQUE INDEX IF NOT EXISTS uq_work_shifts_enterprise_entity_code
  ON work_shifts (enterprise_id, legal_entity_id, code);
