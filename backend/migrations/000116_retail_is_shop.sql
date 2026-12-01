-- Retail/Shops split: a retail profile is either "Retail" (default, R500) or a
-- "Shop" (R150). Existing retail partners default to false (Retail/R500) and are
-- only re-priced when re-saved with the Shops box ticked.
alter table retail add column if not exists is_shop boolean not null default false;
