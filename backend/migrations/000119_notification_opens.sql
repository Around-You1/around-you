-- Per-user record of which broadcast alerts a Local/Guest has opened (seen) in
-- their in-app inbox. One row per (notification, user), deduped — powers the
-- per-alert "opens" count in the Admin Alert Delivery report.
create table if not exists notification_opens (
  notification_id bigint not null,
  user_id         bigint not null,
  created_at      timestamptz not null default now(),
  primary key (notification_id, user_id)
);
create index if not exists idx_notification_opens_nid on notification_opens (notification_id);
