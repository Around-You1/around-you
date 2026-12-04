-- Billing tier for restaurants is now an explicit admin choice, stored on the
-- restaurant and independent of the "Restaurant/Takeaway Type" offering tags
-- shown to Locals and Guests. 'Restaurant' = R300/month, 'Takeaway' = R150/month.
ALTER TABLE restaurants ADD COLUMN IF NOT EXISTS billing_type text NOT NULL DEFAULT '';

-- Backfill from the legacy rule so no existing partner is re-priced: a profile
-- currently tagged "Restaurant" keeps R300, everything else becomes Takeaway (R150).
UPDATE restaurants
   SET billing_type = CASE WHEN 'Restaurant' = ANY(restaurant_type) THEN 'Restaurant' ELSE 'Takeaway' END
 WHERE billing_type IS NULL OR billing_type = '';
