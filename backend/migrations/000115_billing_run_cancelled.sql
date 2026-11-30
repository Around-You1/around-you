-- Tracks partners a SuperAdmin has CANCELLED for a given billing-run date in the
-- admin "New Billing Run" view. Unlike billing_run_paid (a visual tracker), this
-- actually skips billing: the monthly run creates no invoice for a listed
-- (partner, bill_date), then advances the cycle so they bill normally next month.
CREATE TABLE IF NOT EXISTS billing_run_cancelled (
    partner_type TEXT        NOT NULL,
    partner_id   BIGINT      NOT NULL,
    bill_date    DATE        NOT NULL,
    cancelled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (partner_type, partner_id, bill_date)
);
