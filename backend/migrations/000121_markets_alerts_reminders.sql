-- 000121: Markets/Events end date, reminder date, organizer contact; alert reminders.
ALTER TABLE markets_events
  ADD COLUMN IF NOT EXISTS event_end_at             timestamptz,
  ADD COLUMN IF NOT EXISTS remind_at                timestamptz,
  ADD COLUMN IF NOT EXISTS contact_organizer_name   text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS contact_organizer_number text NOT NULL DEFAULT '';

-- Notifications can carry a reminder time; remind_sent guards one-time delivery.
ALTER TABLE notifications
  ADD COLUMN IF NOT EXISTS remind_at   timestamptz,
  ADD COLUMN IF NOT EXISTS remind_sent boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_notifications_due_reminders
  ON notifications (remind_at) WHERE remind_at IS NOT NULL AND remind_sent = false;
CREATE INDEX IF NOT EXISTS idx_markets_events_end ON markets_events (event_end_at);
