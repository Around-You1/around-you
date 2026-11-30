-- Up to 3 images can be attached to a broadcast/alert (e.g. a ward councillor
-- alert). Stored as public image URLs; NULL/empty when no images were added.
alter table notifications add column if not exists images text[];
