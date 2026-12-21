-- Ensure each (connected_account_id, schedule_id, slot_date) can only exist once
-- so ON CONFLICT clauses in lib/schedule.ts and auto-post routes deduplicate reliably.
CREATE UNIQUE INDEX IF NOT EXISTS idx_generation_slots_account_schedule_date
  ON generation_slots (connected_account_id, schedule_id, slot_date);
