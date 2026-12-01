-- Markets/Events as its own independent table (structural copy of services).
create table if not exists markets_events (like services including all);

drop trigger if exists trg_markets_events_updated_at on markets_events;
create trigger trg_markets_events_updated_at
  before update on markets_events
  for each row execute function set_updated_at();

alter table ratings drop constraint if exists ratings_entity_type_check;
alter table ratings add constraint ratings_entity_type_check
  check (entity_type = any (array['restaurant','service','attraction','retail','nonprofit','marketsevents']));

alter table partner_subscription drop constraint if exists partner_subscription_partner_type_check;
alter table partner_subscription add constraint partner_subscription_partner_type_check
  check (partner_type = any (array['accommodation','restaurant','service','attraction','estate_agency','estate_agent','retail','nonprofit','marketsevents']));
