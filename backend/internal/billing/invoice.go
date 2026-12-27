package billing

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	htmlPkg "html"
	"log"
	"net/url"
	"strconv"
	"strings"
	"time"

	"backend_encore/internal/appdb"
	"backend_encore/internal/mailer"
)

// isTestRep delegates to appdb.IsTestRep — the single source of truth shared
// with the analytics package, so the billing exclusion can never drift from the
// analytics exclusion. Rep00000001 is a test rep by default; more via the
// TEST_REP_CODES env var (comma-separated, case-insensitive).
func isTestRep(code string) bool { return appdb.IsTestRep(code) }

// copyBcc returns the admin copy address (if configured in Invoice Settings) as
// a BCC list, so every partner invoice / welcome email silently copies the
// admin. Empty when no copy address is set.
func copyBcc(s *InvoiceSettings) []string {
	if s == nil {
		return nil
	}
	if e := strings.TrimSpace(s.CopyEmail); e != "" {
		return []string{e}
	}
	return nil
}

// isNoCommissionRep delegates to appdb.IsNoCommissionRep — reps whose partners
// bill normally but who earn no commission (e.g. the internal "Around You"
// account, Rep00000005).
func isNoCommissionRep(code string) bool { return appdb.IsNoCommissionRep(code) }

// isPromoMonth reports whether a billing period falls in the free introductory
// promotional window (September AND October 2026), when every invoice is issued
// at R0. Normal recurring billing begins November 2026, so a partner's first
// payable invoice falls in November.
func isPromoMonth(periodStart time.Time) bool {
	if periodStart.Year() != 2026 {
		return false
	}
	return periodStart.Month() == time.September || periodStart.Month() == time.October
}

// novSignupHalfOff reports whether the launch promo applies to this invoice:
// partners who sign up during November 2026 (SA time) pay 50% of the monthly
// base for every billing period before 1 February 2027 — i.e. November &
// December 2026 and January 2027. Anyone who signs up from 1 December 2026
// onwards pays normal pricing. Booking usage (covers) is never discounted.
func novSignupHalfOff(ctx context.Context, subID int64, periodStart time.Time) bool {
	sast := time.FixedZone("SAST", 2*3600)
	// Only billing periods that start before 1 Feb 2027 are covered.
	if !periodStart.Before(time.Date(2027, 2, 1, 0, 0, 0, 0, sast)) {
		return false
	}
	var createdAt time.Time
	var repCode string
	var promoHalf sql.NullBool
	if err := appdb.SQLDB.QueryRowContext(ctx,
		`SELECT created_at, COALESCE(rep_code, ''), promo_half FROM partner_subscription WHERE id = $1`, subID,
	).Scan(&createdAt, &repCode, &promoHalf); err != nil {
		return false
	}
	// Don't stack the launch promo on an agent code that ALREADY discounts the
	// monthly fee (half- or quarter-price): their stored monthly is already
	// reduced, so a second 50% off would double-discount them.
	if appdb.IsHalfPriceRep(repCode) || appdb.IsQuarterPriceRep(repCode) {
		return false
	}
	// A per-partner override (set in the Custom Monthly Price panel) wins over
	// the sign-up-date rule — force the 50% on or off for this partner.
	if promoHalf.Valid {
		return promoHalf.Bool
	}
	// Eligible only if the partner signed up during November 2026.
	// The launch promo is now CLOSED to new sign-ups: only partners whose
	// subscription was created before this cutoff keep their 50% (through their
	// Jan 2027 invoice). Anyone onboarded on/after the cutoff pays full price —
	// use a discount Rep Code to give a discount instead.
	novStart := time.Date(2026, 11, 1, 0, 0, 0, 0, sast)
	promoClosed := time.Date(2026, 11, 22, 0, 0, 0, 0, sast)
	return !createdAt.Before(novStart) && createdAt.Before(promoClosed)
}

// Invoice mirrors an invoice row for read APIs.
type Invoice struct {
	ID            int64  `json:"id"`
	InvoiceNumber string `json:"invoiceNumber"`
	PartnerType   string `json:"partnerType"`
	PartnerID     int64  `json:"partnerId"`
	BillName      string `json:"billName"`
	RepCode       string `json:"repCode"`
	PeriodStart   string `json:"periodStart"`
	PeriodEnd     string `json:"periodEnd"`
	TotalCents    int    `json:"totalCents"`
	Status        string `json:"status"`
	IssuedAt      string `json:"issuedAt"`
	DueAt         string `json:"dueAt"`
	PaidAt        string `json:"paidAt"`
	Billable      bool   `json:"billable"` // belongs to a real (non-test) rep — the billing view hides the rest
	PartnerExists    bool `json:"partnerExists"`    // the partner still exists (not deleted/archived)
	PartnerSuspended bool `json:"partnerSuspended"` // the partner is currently suspended
	BillContactNumber string `json:"billContactNumber"` // partner contact number, for the WhatsApp send link
	PdfToken          string `json:"pdfToken"`           // token for the public invoice-PDF link
}

// partnerTable maps a partner_type to its table name. The set is a fixed
// whitelist, so using the result in SQL string-building is safe.
func partnerTable(partnerType string) string {
	switch partnerType {
	case "accommodation":
		return "accommodations"
	case "restaurant":
		return "restaurants"
	case "service":
		return "services"
	case "retail":
		return "retail"
	case "nonprofit":
		return "nonprofits"
	case "attraction":
		return "attractions"
	case "estate_agency":
		return "estate_agencies"
	case "estate_agent":
		return "estate_agents"
	default:
		return ""
	}
}

// OnPartnerOnboarded is the single hook the partner Create handlers call: it
// ensures the billing subscription exists but does NOT invoice. Billing is
// paused (next_bill_date NULL) until a SuperAdmin activates the profile — the
// first invoice and the monthly anchor are set then (see OnPartnerActivated).
// Idempotent: a re-save reconciles the subscription and, as long as the partner
// hasn't been activated yet, leaves billing paused.
func OnPartnerOnboarded(ctx context.Context, partnerType string, partnerID int64, accessLevel, guestType, repCode string) error {
	if err := EnsureSubscription(ctx, partnerType, partnerID, accessLevel, guestType, repCode); err != nil {
		return err
	}
	// Pause billing until activation. Only touch subscriptions that have never
	// been invoiced, so re-saving an already-active partner never clears a live
	// billing anchor.
	if _, err := appdb.SQLDB.ExecContext(ctx, `
		UPDATE partner_subscription
		SET next_bill_date = NULL, updated_at = now()
		WHERE partner_type = $1 AND partner_id = $2
		  AND NOT EXISTS (SELECT 1 FROM invoice WHERE invoice.subscription_id = partner_subscription.id)`,
		partnerType, partnerID); err != nil {
		log.Printf("billing: could not pause billing for %s %d: %v", partnerType, partnerID, err)
	}
	return nil
}

// OnPartnerActivated is called when a SuperAdmin activates a partner profile. It
// issues the partner's FIRST invoice (with onboarding codes) the first time
// they're activated and sets the monthly billing anchor to one month from the
// activation day. Idempotent: re-activating a partner who was already invoiced
// does not send a second first-invoice — it only resumes the monthly cycle.
// Test reps never bill.
func OnPartnerActivated(ctx context.Context, partnerType string, partnerID int64) error {
	var subID int64
	var repCode string
	err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, COALESCE(rep_code, '') FROM partner_subscription
		WHERE partner_type = $1 AND partner_id = $2`, partnerType, partnerID,
	).Scan(&subID, &repCode)
	if errors.Is(err, sql.ErrNoRows) {
		return nil // no subscription — nothing to bill
	}
	if err != nil {
		return err
	}
	// Non Profit Organizations (Services flagged is_nonprofit) are free — no
	// invoice and no recurring billing — but still receive the onboarding email
	// with their codes and profile QR.
	if partnerType == "nonprofit" {
		return SendComplimentaryOnboardingEmail(ctx, partnerType, partnerID)
	}
	if partnerType == "service" {
		var isNonProfit bool
		_ = appdb.SQLDB.QueryRowContext(ctx,
			`SELECT COALESCE(is_nonprofit, false) FROM services WHERE id = $1`, partnerID,
		).Scan(&isNonProfit)
		if isNonProfit {
			return SendComplimentaryOnboardingEmail(ctx, partnerType, partnerID)
		}
	}
	if isTestRep(repCode) {
		// Test-rep partners are complimentary — free, with no invoice and no
		// recurring billing (used for friends or people in need). They still get
		// the onboarding email with their access + edit codes and profile QR so
		// they can use the app, and so activation can be tested end-to-end.
		return SendComplimentaryOnboardingEmail(ctx, partnerType, partnerID)
	}

	var invoiced bool
	if err := appdb.SQLDB.QueryRowContext(ctx,
		`SELECT EXISTS(SELECT 1 FROM invoice WHERE subscription_id = $1)`, subID,
	).Scan(&invoiced); err != nil {
		return err
	}

	// Issue the first invoice now if Accept hasn't already — so there is always a
	// first invoice to anchor the recurring cycle to.
	if !invoiced {
		if err := IssueFirstInvoice(ctx, partnerType, partnerID); err != nil {
			return err
		}
	}

	// Start recurring from the END of the first invoice's period, so the monthly
	// billing date is the ACCEPTANCE anniversary (accepted the 10th -> billed the
	// 10th each month), not the activation day. COALESCE leaves an already-set
	// anchor untouched and falls back to one month out if no invoice exists yet.
	if _, err := appdb.SQLDB.ExecContext(ctx, `
		UPDATE partner_subscription ps
		SET next_bill_date = COALESCE(
		        ps.next_bill_date,
		        (SELECT MAX(period_end) FROM invoice WHERE subscription_id = ps.id),
		        ((now() at time zone 'utc')::date + interval '1 month')
		    ),
		    updated_at = now()
		WHERE ps.id = $1`, subID); err != nil {
		return err
	}
	return nil
}

// AcceptPartner is called when a SuperAdmin ACCEPTS an onboarded partner (after
// their tier/pricing has been set): it issues the partner's FIRST invoice with
// their onboarding codes AND sets the recurring billing anchor, so the partner is
// billed on the 28th from their next month onward even while that first pro-rata
// invoice is still unpaid. Activation later makes the partner live on the site,
// but is no longer what starts billing. Idempotent: a second Accept never sends a
// second first-invoice. Free listings (NPO/charity) and test-rep partners get the
// complimentary onboarding email instead of an invoice, exactly as on activation.
func AcceptPartner(ctx context.Context, partnerType string, partnerID int64) error {
	var subID int64
	var repCode string
	err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, COALESCE(rep_code, '') FROM partner_subscription
		WHERE partner_type = $1 AND partner_id = $2`, partnerType, partnerID,
	).Scan(&subID, &repCode)
	if errors.Is(err, sql.ErrNoRows) {
		return nil // no subscription — nothing to invoice
	}
	if err != nil {
		return err
	}
	if partnerType == "nonprofit" {
		return SendComplimentaryOnboardingEmail(ctx, partnerType, partnerID)
	}
	if partnerType == "service" {
		var isNonProfit bool
		_ = appdb.SQLDB.QueryRowContext(ctx,
			`SELECT COALESCE(is_nonprofit, false) FROM services WHERE id = $1`, partnerID,
		).Scan(&isNonProfit)
		if isNonProfit {
			return SendComplimentaryOnboardingEmail(ctx, partnerType, partnerID)
		}
	}
	if isTestRep(repCode) {
		return SendComplimentaryOnboardingEmail(ctx, partnerType, partnerID)
	}

	var invoiced bool
	if err := appdb.SQLDB.QueryRowContext(ctx,
		`SELECT EXISTS(SELECT 1 FROM invoice WHERE subscription_id = $1)`, subID,
	).Scan(&invoiced); err != nil {
		return err
	}
	if invoiced {
		// Already has a first invoice — re-send that invoice's email (with codes)
		// instead of doing nothing, so clicking Accept again reliably re-delivers
		// the invoice + codes (e.g. after a mail hiccup or a late email capture).
		var invID int64
		if err := appdb.SQLDB.QueryRowContext(ctx,
			`SELECT id FROM invoice WHERE subscription_id = $1 ORDER BY id DESC LIMIT 1`, subID,
		).Scan(&invID); err == nil && invID > 0 {
			return ResendInvoiceEmail(ctx, invID, true)
		}
		return nil
	}
	// First invoice (with codes), then set the recurring anchor so billing runs on
	// the 28th from the next month onward — even while the first pro-rata invoice
	// is unpaid. Activation makes the partner live; it no longer starts billing.
	if err := IssueFirstInvoice(ctx, partnerType, partnerID); err != nil {
		return err
	}
	_, err = appdb.SQLDB.ExecContext(ctx, `
		UPDATE partner_subscription ps
		SET next_bill_date = COALESCE(
		        ps.next_bill_date,
		        (SELECT MAX(period_end) FROM invoice WHERE subscription_id = ps.id),
		        ((now() at time zone 'utc')::date + interval '1 month')
		    ),
		    updated_at = now()
		WHERE ps.id = $1`, subID)
	return err
}

// PausePartnerBilling stops recurring billing for a partner (used when a
// SuperAdmin deactivates a profile). Clearing next_bill_date takes it out of
// the monthly run; re-activating restores the anchor via OnPartnerActivated.
func PausePartnerBilling(ctx context.Context, partnerType string, partnerID int64) error {
	_, err := appdb.SQLDB.ExecContext(ctx,
		`UPDATE partner_subscription SET next_bill_date = NULL, updated_at = now()
		 WHERE partner_type = $1 AND partner_id = $2`, partnerType, partnerID)
	return err
}

// prorateCents returns the pro-rata share of a full monthly fee for the part of
// the calendar month from `from` (the acceptance day, inclusive) through the end
// of that month. A partner accepted on the 1st pays the full month; one accepted
// mid-month pays only for the days remaining. Integer cents, rounded to nearest.
func prorateCents(monthlyCents int, from time.Time) int {
	daysInMonth := time.Date(from.Year(), from.Month()+1, 0, 0, 0, 0, 0, from.Location()).Day()
	remaining := daysInMonth - from.Day() + 1 // include the acceptance day itself
	if remaining < 1 {
		remaining = 1
	}
	if remaining >= daysInMonth {
		return monthlyCents
	}
	return (monthlyCents*remaining + daysInMonth/2) / daysInMonth
}

// IssueFirstInvoice bills the current month for a freshly-onboarded partner.
// Idempotent per period via the invoice unique constraint.
func IssueFirstInvoice(ctx context.Context, partnerType string, partnerID int64) error {
	var subID, monthly int64
	var plan string
	var tier int
	err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, plan, monthly_cents, COALESCE(tier, 0)
		FROM partner_subscription
		WHERE partner_type = $1 AND partner_id = $2`,
		partnerType, partnerID,
	).Scan(&subID, &plan, &monthly, &tier)
	if err != nil {
		return err
	}
	start := time.Now()
	proRata := true
	// Onboarded on or after the 27th: don't bill a few days' pro-rata now and then
	// the full next month days later. Instead issue a single FULL invoice for next
	// month (still with the onboarding codes); recurring then starts the month
	// after. So a partner accepted on, say, 28 Nov gets one full December invoice.
	if start.Day() >= 27 {
		start = time.Date(start.Year(), start.Month(), 1, 0, 0, 0, 0, start.Location()).AddDate(0, 1, 0)
		proRata = false
	}
	// period_end is the 1st of the month after `start`, so the next invoice's
	// period follows on contiguously.
	end := time.Date(start.Year(), start.Month(), 1, 0, 0, 0, 0, start.Location()).AddDate(0, 1, 0)
	due := start.AddDate(0, 0, 2)
	base := int(monthly)
	if proRata {
		base = prorateCents(base, start)
	}
	return GenerateInvoice(ctx, subID, partnerType, partnerID, plan, tier, base, 0, start, end, due, true, proRata)
}

// ReissueInvoice voids an existing UNPAID invoice and regenerates it for the
// SAME billing period at the subscription's CURRENT monthly price, recomputing
// its line items and rep commissions and re-emailing it. Used to correct an
// invoice that went out at the wrong amount (e.g. after fixing a partner's
// pricing). Deleting the old row cascades its line items and commissions away.
func ReissueInvoice(ctx context.Context, invoiceID int64) error {
	var subID, partnerID int64
	var partnerType, status, plan string
	var tier int
	var periodStart, periodEnd time.Time
	if err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT i.subscription_id, i.partner_type, i.partner_id, i.status,
		       i.period_start, i.period_end,
		       COALESCE(ps.plan, ''), COALESCE(ps.tier, 0)
		FROM invoice i
		JOIN partner_subscription ps ON ps.id = i.subscription_id
		WHERE i.id = $1`, invoiceID,
	).Scan(&subID, &partnerType, &partnerID, &status, &periodStart, &periodEnd, &plan, &tier); err != nil {
		return err
	}
	if strings.EqualFold(strings.TrimSpace(status), "Paid") {
		return fmt.Errorf("invoice is marked Paid - mark it unpaid before re-issuing")
	}
	var monthly int64
	if err := appdb.SQLDB.QueryRowContext(ctx,
		`SELECT monthly_cents FROM partner_subscription WHERE id = $1`, subID).Scan(&monthly); err != nil {
		return err
	}
	// A first/onboarding invoice starts mid-month (period_start not the 1st) and is
	// pro-rated; a recurring invoice starts on the 1st and bills the full month.
	proRata := periodStart.Day() != 1
	base := int(monthly)
	if proRata {
		base = prorateCents(base, periodStart)
	}
	due := periodStart.AddDate(0, 0, 2)
	if _, err := appdb.SQLDB.ExecContext(ctx, `DELETE FROM invoice WHERE id = $1`, invoiceID); err != nil {
		return err
	}
	return GenerateInvoice(ctx, subID, partnerType, partnerID, plan, tier, base, 0, periodStart, periodEnd, due, false, proRata)
}

// GenerateInvoice creates one invoice (+ its line items) for a subscription's
// billing period and emails it. No-op if an invoice already exists for that
// (subscription, period_start) — the idempotency the monthly run relies on.
// baseCents is the fixed monthly amount; coversCents is the Booking-plan usage
// charge for the period (restaurant covers at R10 each, service/attraction
// bookings at 10% of chosen items) and is 0 for tier/units partners. Booking
// partners get two lines (…BookM base + …BookC/…Book usage); everyone else gets
// one. withCodes is true only for the FIRST (onboarding) invoice — when set, the
// email also includes the partner's Access Code, Partner Edit Code and Profile
// QR Code. The monthly billing run passes false so those go out only once.
func GenerateInvoice(ctx context.Context, subID int64, partnerType string, partnerID int64, plan string, tier, baseCents, coversCents int, start, end, due time.Time, withCodes, proRata bool) error {
	var exists bool
	if err := appdb.SQLDB.QueryRowContext(ctx,
		`SELECT EXISTS(SELECT 1 FROM invoice WHERE subscription_id = $1 AND period_start = $2)`,
		subID, start,
	).Scan(&exists); err != nil {
		return err
	}
	if exists {
		return nil // already billed this period
	}

	// September and October 2026 are a free introductory promotional window —
	// every invoice (all partners, base + any booking portion) is issued at R0,
	// so the first payable invoice falls in November 2026.
	if isPromoMonth(start) {
		baseCents = 0
		coversCents = 0
	}

	// The November launch 50% promo has been discontinued: no invoice is
	// discounted. Special pricing is set per partner via the Custom Monthly Price
	// panel, or via a discount Rep Code.

	// Snapshot billing identity from the partner row (columns common to all
	// four partner tables).
	tbl := partnerTable(partnerType)
	if tbl == "" {
		return fmt.Errorf("billing: unknown partner type %q", partnerType)
	}
	var name, holding, reg, vat, repName, repCode, email, contactName, contactNumber string
	if err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT COALESCE(name,''), COALESCE(official_holding_company,''),
		       COALESCE(company_reg_number,''), COALESCE(company_vat_number,''),
		       COALESCE(official_rep_name,''), COALESCE(official_rep_code,''),
		       COALESCE(official_email,''), COALESCE(official_contact_name,''),
		       COALESCE(official_contact_number,'')
		FROM `+tbl+` WHERE id = $1`, partnerID,
	).Scan(&name, &holding, &reg, &vat, &repName, &repCode, &email, &contactName, &contactNumber); err != nil {
		return err
	}
	// Estate pages capture a single contact email (labelled "for your account &
	// invoices") in the `email` column, not Official Use → Email. Fall back to it
	// so the invoice actually reaches the agency/agent.
	if strings.TrimSpace(email) == "" {
		switch partnerType {
		case "estate_agency", "estate_agent":
			_ = appdb.SQLDB.QueryRowContext(ctx,
				`SELECT COALESCE(email,'') FROM `+tbl+` WHERE id = $1`, partnerID).Scan(&email)
			email = strings.TrimSpace(email)
		}
	}

	// Item code + description from the subscription's tier/audience and (for
	// accommodation) unit count — e.g. AccT4G, Acc6-10, Agency.
	var audience string
	_ = appdb.SQLDB.QueryRowContext(ctx, `SELECT COALESCE(audience,'') FROM partner_subscription WHERE id = $1`, subID).Scan(&audience)
	units := 1
	if partnerType == "accommodation" {
		_ = appdb.SQLDB.QueryRowContext(ctx, `SELECT COALESCE(units,1) FROM accommodations WHERE id = $1`, partnerID).Scan(&units)
	}
	itemCode, itemDesc := InvoiceItem(partnerType, tier, audience, units)

	// Build the invoice's line items. Booking partners get a fixed monthly base
	// line plus a usage line (covers/bookings); everyone else gets one line.
	var lines []invoiceLine
	// The first invoice is pro-rated for the remainder of its month; label it so.
	proRataNote := ""
	if proRata {
		proRataNote = " — pro-rata for " + start.Format("January 2006")
	}
	if plan == "booking" {
		mCode, mDesc, uCode, uDesc := BookingItemCodes(partnerType)
		lines = append(lines, invoiceLine{Code: mCode, Desc: mDesc + " — " + start.Format("January 2006") + proRataNote, Cents: baseCents})
		if coversCents > 0 {
			lines = append(lines, invoiceLine{Code: uCode, Desc: uDesc + " — " + start.Format("January 2006"), Cents: coversCents})
		}
	} else {
		lines = append(lines, invoiceLine{Code: itemCode, Desc: itemDesc + proRataNote, Cents: baseCents})
	}
	totalCents := 0
	for _, l := range lines {
		totalCents += l.Cents
	}

	var seq int64
	if err := appdb.SQLDB.QueryRowContext(ctx, `SELECT nextval('invoice_number_seq')`).Scan(&seq); err != nil {
		return err
	}
	number := fmt.Sprintf("AY-%d", seq)

	var invID int64
	if err := appdb.SQLDB.QueryRowContext(ctx, `
		INSERT INTO invoice
		  (invoice_number, subscription_id, partner_type, partner_id,
		   period_start, period_end, subtotal_cents, vat_cents, total_cents, status,
		   bill_name, bill_holding_company, bill_reg_number, bill_vat_number,
		   bill_rep_name, bill_rep_code, bill_email, due_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,0,$7,'Issued',$8,$9,$10,$11,$12,$13,$14,$15)
		RETURNING id`,
		number, subID, partnerType, partnerID, start, end, totalCents,
		name, holding, reg, vat, repName, repCode, email, due,
	).Scan(&invID); err != nil {
		return err
	}

	for _, l := range lines {
		if _, err := appdb.SQLDB.ExecContext(ctx, `
			INSERT INTO invoice_line_item (invoice_id, description, qty, unit_cents, line_cents)
			VALUES ($1, $2, 1, $3, $3)`, invID, l.Desc, l.Cents); err != nil {
			return err
		}
	}

	// Accrue rep commissions for this invoice (25% own + 10% upline override) on
	// the full invoiced total (base + any booking usage). Test reps earn nothing
	// (their partners are excluded from all metrics); no-commission reps like the
	// internal "Around You" account (Rep00000005) also earn nothing, but their
	// partners ARE billed and counted normally.
	if !isTestRep(repCode) && !isNoCommissionRep(repCode) {
		if err := accrueCommissions(ctx, invID, partnerType, partnerID, repCode, totalCents, start); err != nil {
			log.Printf("commission accrual for invoice %s failed: %v", number, err)
		}
	}

	// Best-effort email — never block on a mail hiccup.
	if email != "" {
		settings, _ := LoadInvoiceSettings(ctx) // nil is fine — render falls back to defaults
		bizName := "Around You"
		if settings != nil && strings.TrimSpace(settings.BusinessName) != "" {
			bizName = settings.BusinessName
		}
		view := invoiceView{
			Number: number, Date: start, Due: due,
			Lines:    lines,
			BillName: firstNonEmpty(holding, name), BillBusinessName: name, BillReg: reg, BillVat: vat,
			BillContactName: contactName, BillContactNumber: contactNumber, BillEmail: email,
		}
		html := invoiceEmailBodyHTML(view, withCodes)
		if withCodes {
			html += onboardingCodesHTML(ctx, partnerType, partnerID)
		}
		pdf := buildInvoicePDF(settings, view)
		atts := []mailer.Attachment{{Filename: invoicePDFName(number), Content: pdf}}
		if qr, ok := buildQRCodePDF(ctx, partnerType, partnerID); ok {
			atts = append(atts, mailer.Attachment{Filename: "profile-qr-code.pdf", Content: qr})
			html = qrDecalNoteHTML(name) + html
		}
		_ = mailer.SendFull(email, "Your "+bizName+" invoice "+number, html, "", []string{"accounts@aroundyou.co.za"}, copyBcc(settings), atts)
	}
	return nil
}

// ResendInvoiceEmail re-sends the email for an invoice that already exists,
// rebuilt from the stored invoice data. withCodes appends the partner's Access
// Code / Edit Code / QR Code block (as on the first invoice). Returns the
// mailer error so the caller can report whether it actually sent.
func buildInvoiceEmail(ctx context.Context, invoiceID int64, withCodes bool) (string, string, []mailer.Attachment, string, *InvoiceSettings, error) {
	var number, partnerType, billName, billHolding, billReg, billVat, email string
	var partnerID int64
	var start, due time.Time
	var totalCents int
	if err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT invoice_number, partner_type, partner_id,
		       COALESCE(bill_name,''), COALESCE(bill_holding_company,''),
		       COALESCE(bill_reg_number,''), COALESCE(bill_vat_number,''),
		       COALESCE(bill_email,''), period_start, due_at, total_cents
		FROM invoice WHERE id = $1`, invoiceID,
	).Scan(&number, &partnerType, &partnerID, &billName, &billHolding, &billReg, &billVat, &email, &start, &due, &totalCents); err != nil {
		return "", "", nil, "", nil, err
	}

	// Load every line item so multi-line (Booking) invoices resend in full.
	// Stored line items keep description + unit cost, not the item code, so the
	// Item column is blank on a resend — the description carries the meaning.
	var lines []invoiceLine
	if lrows, err := appdb.SQLDB.QueryContext(ctx,
		`SELECT COALESCE(description,''), COALESCE(unit_cents,0) FROM invoice_line_item WHERE invoice_id = $1 ORDER BY id`,
		invoiceID); err == nil {
		for lrows.Next() {
			var l invoiceLine
			if err := lrows.Scan(&l.Desc, &l.Cents); err == nil {
				lines = append(lines, l)
			}
		}
		lrows.Close()
	}
	if len(lines) == 0 {
		lines = []invoiceLine{{Desc: "Subscription", Cents: totalCents}}
	}

	// Contact name/number + a live email fallback come from the partner row
	// (the invoice snapshot may pre-date the email being captured).
	var contactName, contactNumber, partnerEmail string
	if tbl := partnerTable(partnerType); tbl != "" {
		_ = appdb.SQLDB.QueryRowContext(ctx,
			`SELECT COALESCE(official_contact_name,''), COALESCE(official_contact_number,''), COALESCE(official_email,'') FROM `+tbl+` WHERE id = $1`,
			partnerID).Scan(&contactName, &contactNumber, &partnerEmail)
	}
	if strings.TrimSpace(email) == "" {
		email = strings.TrimSpace(partnerEmail)
	}
	// Estate pages store their billing email in the contact `email` column, not
	// Official Use → Email — fall back to it before giving up.
	if strings.TrimSpace(email) == "" {
		if tbl := partnerTable(partnerType); tbl != "" {
			switch partnerType {
			case "estate_agency", "estate_agent":
				var contactEmail string
				_ = appdb.SQLDB.QueryRowContext(ctx,
					`SELECT COALESCE(email,'') FROM `+tbl+` WHERE id = $1`, partnerID).Scan(&contactEmail)
				email = strings.TrimSpace(contactEmail)
			}
		}
	}
	if strings.TrimSpace(email) == "" {
		return "", "", nil, "", nil, fmt.Errorf("this invoice has no billing email on file — set the partner's Email, then try again")
	}

	settings, _ := LoadInvoiceSettings(ctx)
	bizName := "Around You"
	if settings != nil && strings.TrimSpace(settings.BusinessName) != "" {
		bizName = settings.BusinessName
	}
	view := invoiceView{
		Number: number, Date: start, Due: due,
		Lines:    lines,
		BillName: firstNonEmpty(billHolding, billName), BillBusinessName: billName, BillReg: billReg, BillVat: billVat,
		BillContactName: contactName, BillContactNumber: contactNumber, BillEmail: email,
	}
	html := invoiceEmailBodyHTML(view, withCodes)
	if withCodes {
		html += onboardingCodesHTML(ctx, partnerType, partnerID)
	}
	pdf := buildInvoicePDF(settings, view)
	atts := []mailer.Attachment{{Filename: invoicePDFName(number), Content: pdf}}
	if qr, ok := buildQRCodePDF(ctx, partnerType, partnerID); ok {
		atts = append(atts, mailer.Attachment{Filename: "profile-qr-code.pdf", Content: qr})
		html = qrDecalNoteHTML(billName) + html
	}
	return "Your " + bizName + " invoice " + number, html, atts, email, settings, nil
}

// ResendInvoiceEmail re-sends an existing invoice to the partner (CC accounts@,
// BCC the admin copy address). withCodes appends the Access/Edit/QR block.
func ResendInvoiceEmail(ctx context.Context, invoiceID int64, withCodes bool) error {
	subject, html, atts, email, settings, err := buildInvoiceEmail(ctx, invoiceID, withCodes)
	if err != nil {
		return err
	}
	return mailer.SendFull(email, subject, html, "", []string{"accounts@aroundyou.co.za"}, copyBcc(settings), atts)
}

// SendInvoiceCopyTo emails a copy of an existing invoice to `to` ONLY — the
// partner is NOT contacted and there is no CC or BCC. Backs the "Send me a copy"
// button on the Invoices tab, so the admin can get their own copy of an invoice
// already sent, without re-emailing the partner. Always includes the codes block
// so the copy matches what the partner received.
func SendInvoiceCopyTo(ctx context.Context, invoiceID int64, to string) error {
	to = strings.TrimSpace(to)
	if to == "" {
		return fmt.Errorf("an email address is required")
	}
	subject, html, atts, _, _, err := buildInvoiceEmail(ctx, invoiceID, true)
	if err != nil {
		return err
	}
	return mailer.SendWithAttachments(to, subject+" (copy)", html, "", nil, atts)
}

// SendTestInvoiceWithCodes emails a SAMPLE invoice — including a sample Access
// Code, Partner Edit Code and Profile QR block — to `to`, so an admin can preview
// exactly what a partner's first invoice looks like. All values are placeholder.
func SendTestInvoiceWithCodes(ctx context.Context, to string) error {
	to = strings.TrimSpace(to)
	if to == "" {
		return fmt.Errorf("no recipient address")
	}
	settings, _ := LoadInvoiceSettings(ctx)
	bizName := "Around You"
	if settings != nil && strings.TrimSpace(settings.BusinessName) != "" {
		bizName = settings.BusinessName
	}
	now := time.Now()
	view := invoiceView{
		Number:            "TEST-0001",
		Date:              now,
		Due:               now.AddDate(0, 0, 2),
		Lines:             []invoiceLine{{Desc: "Around You partner subscription (SAMPLE)", Cents: 30000}},
		BillName:          "Sample Partner (Pty) Ltd",
		BillReg:           "2020/123456/07",
		BillVat:           "4123456789",
		BillContactName:   "Sample Contact",
		BillContactNumber: "071 000 0000",
		BillEmail:         to,
	}
	html := invoiceEmailBodyHTML(view, true) + sampleCodesHTML()
	return mailer.Send(to, "TEST — Your "+bizName+" invoice "+view.Number, html)
}

// sampleCodesHTML mirrors onboardingCodesHTML with placeholder codes + a QR to a
// sample profile, for the test-invoice preview.
func sampleCodesHTML() string {
	loginURL := "https://aroundyou.co.za/?code=SAMPLE123&role=partner"
	qrSrc := "https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&bgcolor=000000&color=39FF14&data=" + url.QueryEscape(loginURL)
	qr := fmt.Sprintf(
		`<p style="margin:16px 0 4px;font-weight:bold">Your Profile QR Code</p>`+
			`<img src="%s" alt="Profile QR Code" width="200" height="200" style="border:2px solid #39FF14;border-radius:8px;background:#000"/>`+
			`<p style="font-size:12px;color:#666;margin:4px 0 0">Print or share this — guests scan it to open your profile.</p>`,
		qrSrc)
	return fmt.Sprintf(
		`<hr style="margin:24px 0;border:none;border-top:1px solid #e5e7eb"/>`+
			`<h3 style="margin:0 0 10px">Welcome to Around You — your profile codes (SAMPLE)</h3>`+
			`<p style="margin:2px 0"><strong>Profile Access Code:</strong> %s</p>`+
			`<p style="margin:2px 0"><strong>Partner Edit Code:</strong> %s</p>`+
			`<p style="font-size:12px;color:#666;margin:8px 0 0">Please keep these confidential. The Access Code logs you in; the Edit Code unlocks editing of your own profile.</p>`+
			`<p style="margin:12px 0 0">When using aroundyou.co.za, click <strong>“Sign In”</strong>, then choose the <strong>“Partner”</strong> button. Use the Access Code or QR Code to gain entry to your dedicated partner profile page. Then when you are prompted, enter the Partner Edit Code so as to change any of the information at any time.</p>`+
			`<ul style="margin:8px 0 0;padding-left:20px"><li style="margin:6px 0">Please complete as much information as possible, such as your Province, Area and Postal Code, and select your Business/Services categories.</li><li style="margin:6px 0">Once you are in, add as many images as possible (bright coloured entertaining images where possible).</li><li style="margin:6px 0">Word your Description so that you include as many items/products that you use or offer, as Guests and Locals can search for you in the search bar using key words (hairdressers sometimes use and sell Kérastase Paris). Sometimes a Guest or Local might search for this product and if the hairdresser has listed it, their business will come up.</li><li style="margin:6px 0">If not already done, when you are at the premises, click the “Use my current location” button so as to populate the Latitude and Longitude co-ordinates.</li><li style="margin:6px 0">Consider offering discounts as this will draw users to you. You can offer discounts to Guests or Locals or both (e.g. something simple like buy a main meal and get a free cup of coffee).</li><li style="margin:6px 0">Also include your Trading Hours.</li></ul>`+
			`%s`,
		"SAMPLE-ACCESS-123", "SAMPLE-EDIT-456", qr)
}

// onboardingCodesHTML builds the "welcome" block appended to the FIRST invoice
// email only: the partner's Access Code, Partner Edit Code and Profile QR Code.
// SendComplimentaryOnboardingEmail emails a free (test-rep) partner their
// welcome with Access Code, Partner Edit Code and profile QR — no invoice and no
// recurring billing. Best-effort: a missing email just means nothing is sent.
func SendComplimentaryOnboardingEmail(ctx context.Context, partnerType string, partnerID int64) error {
	tbl := partnerTable(partnerType)
	if tbl == "" {
		return nil
	}
	var name, email string
	if err := appdb.SQLDB.QueryRowContext(ctx,
		`SELECT COALESCE(name,''), COALESCE(official_email,'') FROM `+tbl+` WHERE id = $1`, partnerID,
	).Scan(&name, &email); err != nil {
		return err
	}
	if strings.TrimSpace(email) == "" {
		return nil
	}
	settings, _ := LoadInvoiceSettings(ctx)
	bizName := "Around You"
	if settings != nil && strings.TrimSpace(settings.BusinessName) != "" {
		bizName = settings.BusinessName
	}
	var b strings.Builder
	b.WriteString(`<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;color:#1a1f2e">`)
	b.WriteString(`<h2 style="margin:0 0 6px">Welcome to ` + htmlPkg.EscapeString(bizName) + `</h2>`)
	b.WriteString(`<p style="margin:0 0 12px">Your listing <b>` + htmlPkg.EscapeString(name) +
		`</b> is now live. This is a <b>complimentary</b> partnership — there is no charge.</p>`)
	b.WriteString(onboardingCodesHTML(ctx, partnerType, partnerID))
	b.WriteString(`</div>`)
	// Attach a R0 "complimentary" invoice PDF so every partner receives an
	// invoice document — even free (test-rep) ones.
	compView := invoiceView{
		Number:    "COMPLIMENTARY",
		Date:      time.Now(),
		Due:       time.Now(),
		Lines:     []invoiceLine{{Desc: "Complimentary partnership - no charge", Cents: 0}},
		BillName:  name,
		BillEmail: email,
	}
	pdf := buildInvoicePDF(settings, compView)
	atts := []mailer.Attachment{{Filename: "complimentary-invoice.pdf", Content: pdf}}
	body := b.String()
	if qr, ok := buildQRCodePDF(ctx, partnerType, partnerID); ok {
		atts = append(atts, mailer.Attachment{Filename: "profile-qr-code.pdf", Content: qr})
		body = qrDecalNoteHTML(name) + body
	}
	return mailer.SendFull(email, "Welcome to "+bizName+" — "+name, body, "", []string{"accounts@aroundyou.co.za"}, copyBcc(settings), atts)
}

// ResendPartnerWelcome re-sends a partner's welcome email — their Access Code,
// Partner Edit Code and profile QR decal — WITHOUT creating an invoice or
// changing billing. Used by the admin "Resend" button. Returns (sent, err):
// sent=false with a nil error when the partner has no email address on file.
func ResendPartnerWelcome(ctx context.Context, partnerType string, partnerID int64) (bool, error) {
	tbl := partnerTable(partnerType)
	if tbl == "" {
		return false, fmt.Errorf("unknown partner type %q", partnerType)
	}
	var name, email string
	if err := appdb.SQLDB.QueryRowContext(ctx,
		`SELECT COALESCE(name,''), COALESCE(official_email,'') FROM `+tbl+` WHERE id = $1`, partnerID,
	).Scan(&name, &email); err != nil {
		return false, err
	}
	if strings.TrimSpace(email) == "" {
		return false, nil
	}
	settings, _ := LoadInvoiceSettings(ctx)
	bizName := "Around You"
	if settings != nil && strings.TrimSpace(settings.BusinessName) != "" {
		bizName = settings.BusinessName
	}
	var b strings.Builder
	b.WriteString(`<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;color:#1a1f2e">`)
	b.WriteString(`<h2 style="margin:0 0 6px">Your ` + htmlPkg.EscapeString(bizName) + ` sign-in details</h2>`)
	b.WriteString(`<p style="margin:0 0 12px">Here are the sign-in codes and profile QR code for <b>` + htmlPkg.EscapeString(name) + `</b>.</p>`)
	b.WriteString(onboardingCodesHTML(ctx, partnerType, partnerID))
	b.WriteString(`</div>`)
	body := b.String()
	var atts []mailer.Attachment
	if qr, ok := buildQRCodePDF(ctx, partnerType, partnerID); ok {
		atts = append(atts, mailer.Attachment{Filename: "profile-qr-code.pdf", Content: qr})
		body = qrDecalNoteHTML(name) + body
	}
	if err := mailer.SendFull(email, bizName+" — your sign-in details ("+name+")", body, "", []string{"accounts@aroundyou.co.za"}, copyBcc(settings), atts); err != nil {
		return false, err
	}
	return true, nil
}

func onboardingCodesHTML(ctx context.Context, partnerType string, partnerID int64) string {
	tbl := partnerTable(partnerType)
	if tbl == "" {
		return ""
	}
	var editCode, profileRef string
	_ = appdb.SQLDB.QueryRowContext(ctx,
		"SELECT COALESCE(edit_code,''), COALESCE(profile_reference_code,'') FROM "+tbl+" WHERE id = $1", partnerID,
	).Scan(&editCode, &profileRef)

	// Access Code = partner_code for the three partner-login categories; for
	// accommodation and estate pages it's the profile_reference_code.
	access := profileRef
	if partnerType == "restaurant" || partnerType == "service" || partnerType == "attraction" {
		_ = appdb.SQLDB.QueryRowContext(ctx,
			"SELECT COALESCE(partner_code,'') FROM "+tbl+" WHERE id = $1", partnerID,
		).Scan(&access)
	}
	if access == "" && editCode == "" && profileRef == "" {
		return ""
	}

	qr := ""
	if profileRef != "" {
		loginURL := profileURL(partnerType, profileRef)
		qrSrc := "https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&bgcolor=000000&color=39FF14&data=" + url.QueryEscape(loginURL)
		qr = fmt.Sprintf(
			`<p style="margin:16px 0 4px;font-weight:bold">Your Profile QR Code</p>`+
				`<img src="%s" alt="Profile QR Code" width="200" height="200" style="border:2px solid #39FF14;border-radius:8px;background:#000"/>`+
				`<p style="font-size:12px;color:#666;margin:4px 0 0">Print or share this — guests scan it to open your profile.</p>`,
			qrSrc)
	}

	isAccom := partnerType == "accommodation"

	// Accommodation gets its own wording: a different confidentiality note, a
	// guest-sharing message they can copy, and a trimmed tips list.
	confidential := `<p style="font-size:12px;color:#666;margin:8px 0 0">Please keep these confidential. The Access Code logs you in; the Edit Code unlocks editing of your own profile.</p>`
	if isAccom {
		confidential = `<p style="font-size:12px;color:#666;margin:8px 0 0">Please keep the Edit code confidential as this allows changes to the profile.</p>`
	}

	guestBlock := ""
	if isAccom {
		guestBlock = `<p style="margin:12px 0 0">The Access Code can be sent to a guest so that they can view your accommodation digitally before they even get to you. You could send something like:</p>` +
			`<div style="margin:8px 0 0;padding:12px 14px;border-left:3px solid #39FF14;background:#f6fff2;font-style:italic;color:#333">` +
			`Hi [insert their name here].<br/>` +
			`[insert your name] here from [insert your accommodation name].<br/>` +
			`Looking forward to hosting you next week.<br/>` +
			`To see more about us, go to aroundyou.co.za, click on Holiday Guest and enter the code below into the “Profile Access Code” field.<br/>` +
			`This takes you to the [insert your accommodation name] profile.<br/>` +
			`Click more info, open the Directions drop down to see how to get to us.<br/>` +
			`When here, open the Check-in Instructions to see how to collect the key.<br/>` +
			`You can also see what else is around us (restaurants, spas, etc.).` +
			`</div>` +
			`<p style="margin:8px 0 0">Then send the Access Code in a separate message (for extra security precautions).</p>`
	}

	bullets := `<ul style="margin:8px 0 0;padding-left:20px"><li style="margin:6px 0">Please complete as much information as possible, such as your Province, Area and Postal Code, and select your Business/Services categories.</li><li style="margin:6px 0">Once you are in, add as many images as possible (bright coloured entertaining images where possible).</li><li style="margin:6px 0">Word your Description so that you include as many items/products that you use or offer, as Guests and Locals can search for you in the search bar using key words (hairdressers sometimes use and sell Kérastase Paris). Sometimes a Guest or Local might search for this product and if the hairdresser has listed it, their business will come up.</li><li style="margin:6px 0">If not already done, when you are at the premises, click the “Use my current location” button so as to populate the Latitude and Longitude co-ordinates.</li><li style="margin:6px 0">Consider offering discounts as this will draw users to you. You can offer discounts to Guests or Locals or both (e.g. something simple like buy a main meal and get a free cup of coffee).</li><li style="margin:6px 0">Also include your Trading Hours.</li></ul>`
	if isAccom {
		bullets = `<ul style="margin:8px 0 0;padding-left:20px"><li style="margin:6px 0">Please complete as much information as possible, such as your Province, Area and Postal Code, and select your Business/Services categories.</li><li style="margin:6px 0">Once you are in, add as many images as possible (bright coloured entertaining images where possible).</li><li style="margin:6px 0">If not already done, when you are at the premises, click the “Use my current location” button so as to populate the Latitude and Longitude co-ordinates.</li></ul>`
	}

	return fmt.Sprintf(
		`<hr style="margin:24px 0;border:none;border-top:1px solid #e5e7eb"/>`+
			`<h3 style="margin:0 0 10px">Welcome to Around You — your profile codes</h3>`+
			`<p style="margin:2px 0"><strong>Profile Access Code:</strong> %s</p>`+
			`<p style="margin:2px 0"><strong>Partner Edit Code:</strong> %s</p>`+
			`%s`+
			`%s`+
			`<p style="margin:12px 0 0">When using aroundyou.co.za, click <strong>“Sign In”</strong>, then choose the <strong>“Partner”</strong> button. Use the Access Code or QR Code to gain entry to your dedicated partner profile page. Then when you are prompted, enter the Partner Edit Code so as to change any of the information at any time.</p>`+
			`%s`+
			`%s`,
		htmlPkg.EscapeString(access), htmlPkg.EscapeString(editCode), confidential, guestBlock, bullets, qr)
}

// profileURL is the link the QR encodes for each partner type.
func profileURL(partnerType, code string) string {
	switch partnerType {
	case "accommodation":
		return "https://aroundyou.co.za/?code=" + url.QueryEscape(code)
	case "estate_agency":
		return "https://aroundyou.co.za/estate/agency/" + url.PathEscape(code)
	case "estate_agent":
		return "https://aroundyou.co.za/estate/agent/" + url.PathEscape(code)
	default: // restaurant | service | attraction
		return "https://aroundyou.co.za/?code=" + url.QueryEscape(code) + "&role=partner"
	}
}

func lineDescription(plan string, tier int, start time.Time) string {
	period := start.Format("January 2006")
	if plan == "booking" {
		return "Booking plan monthly fee — " + period
	}
	tierWord := "Basic"
	if tier >= 2 {
		tierWord = "Premium"
	}
	return fmt.Sprintf("%s subscription — %s", tierWord, period)
}

func rands(cents int) string { return fmt.Sprintf("R%.2f", float64(cents)/100) }

// invoiceLine is one row of an invoice's item table.
type invoiceLine struct {
	Code, Desc string
	Cents      int
}

// invoiceView is the data the redesigned invoice template renders. Lines holds
// the item rows (one for tier/units partners, two for Booking partners:
// monthly base + covers/bookings). ItemCode/ItemDesc/Cents remain for the
// single-line callers (preview) — when Lines is empty the renderer falls back
// to them.
type invoiceView struct {
	Number             string
	Date, Due          time.Time
	ItemCode, ItemDesc string
	Cents              int
	Lines              []invoiceLine
	Paid               bool
	// Bill-to (pulled from the partner's Official Use).
	BillName, BillBusinessName, BillReg, BillVat, BillContactName, BillContactNumber, BillEmail string
}

// lines normalises a view to its item rows, folding the single-item fields into
// a one-row slice when Lines isn't set.
func (v invoiceView) lines() []invoiceLine {
	if len(v.Lines) > 0 {
		return v.Lines
	}
	return []invoiceLine{{Code: v.ItemCode, Desc: v.ItemDesc, Cents: v.Cents}}
}

// total sums the line amounts.
func (v invoiceView) total() int {
	sum := 0
	for _, l := range v.lines() {
		sum += l.Cents
	}
	return sum
}

func firstNonEmpty(a, b string) string {
	if strings.TrimSpace(a) != "" {
		return a
	}
	return b
}

// money formats ZAR cents as "R1,875.00" with thousands separators.
func money(cents int) string {
	neg := cents < 0
	if neg {
		cents = -cents
	}
	digits := strconv.Itoa(cents / 100)
	var b strings.Builder
	n := len(digits)
	for i, c := range digits {
		if i > 0 && (n-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(c)
	}
	out := fmt.Sprintf("R%s.%02d", b.String(), cents%100)
	if neg {
		out = "-" + out
	}
	return out
}

// qrDecalNoteHTML is the one-line note shown at the top of partner emails that
// carry the profile-QR attachment, so partners know what the QR is for.
func qrDecalNoteHTML(businessName string) string {
	who := ""
	if b := strings.TrimSpace(businessName); b != "" {
		who = " for " + htmlPkg.EscapeString(b)
	}
	return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:780px;color:#111;font-size:13px;margin:0 0 14px"><p style="margin:0;font-weight:bold">The attached QR Code` + who + ` opens your Around You profile when scanned. Print it for your front door, window or vehicle decals (such as car branding), so Guests and Locals can scan straight through to your listing.</p></div>`
}

// invoiceEmailBodyHTML is the short message shown in the invoice EMAIL body. The
// full invoice is the attached PDF, so the body only tells the partner which
// month it covers and the date it must be paid by (its due date, in lumo green)
// to keep their listing active.
func invoiceEmailBodyHTML(v invoiceView, firstInvoice bool) string {
	month := v.Date.Format("January 2006")
	due := v.Due.Format("02/Jan/2006")
	number := htmlPkg.EscapeString(v.Number)
	// The first invoice gets the profile activated; later invoices keep it active.
	outcome := "so as to avoid deactivation"
	if firstInvoice {
		outcome = "so as to have the profile activated"
	}
	return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:780px;color:#111;font-size:14px;line-height:1.55">` +
		`<p style="margin:0">Please see the attached invoice for the month of <strong>` + htmlPkg.EscapeString(month) + `</strong>, ` +
		`which is payable by <strong style="color:#39FF14">` + htmlPkg.EscapeString(due) + `</strong> ` + outcome + `.</p>` +
		`<h3 style="margin:18px 0 6px">How to pay</h3>` +
		`<p style="margin:0">Payment is by EFT (bank transfer) to the banking details shown on the attached invoice. ` +
		`Please use your invoice number <strong>` + number + `</strong> as the payment reference, so we can match your payment to your account. ` +
		`Your listing stays live for as long as each payment reaches us by the due date above.</p>` +
		`</div>`
}

// renderInvoiceHTML builds the branded invoice (Invoice-Ninja-style layout):
// logo + Around You details + address on top, invoice meta + Official-Use
// bill-to below, an item table, then bank details and totals.
func renderInvoiceHTML(s *InvoiceSettings, v invoiceView) string {
	if s == nil {
		s = &InvoiceSettings{BusinessName: "Around You", PaymentTerms: "Payment due within 2 days of the invoice date."}
	}
	esc := htmlPkg.EscapeString
	bizName := firstNonEmpty(s.BusinessName, "Around You")
	total := money(v.total())

	logo := ""
	if strings.TrimSpace(s.LogoURL) != "" {
		logo = fmt.Sprintf(`<img src="%s" alt="%s" style="max-height:96px" />`, s.LogoURL, esc(bizName))
	}
	addrRight := strings.ReplaceAll(esc(strings.TrimSpace(s.Address)), "\n", "<br>")

	var b strings.Builder
	b.WriteString(`<div style="font-family:Arial,Helvetica,sans-serif;max-width:780px;color:#111;font-size:13px">`)

	// --- Top: logo | Around You | address ---
	b.WriteString(`<table width="100%" cellpadding="0" cellspacing="0"><tr>`)
	b.WriteString(`<td valign="top" width="34%">` + logo + `</td>`)
	b.WriteString(`<td valign="top" width="33%"><div style="color:#2f80ed;font-weight:bold;font-size:15px">` + esc(bizName) + `</div>`)
	if s.ContactEmail != "" {
		b.WriteString(`<div>` + esc(s.ContactEmail) + `</div>`)
	}
	if s.ContactPhone != "" {
		b.WriteString(`<div>` + esc(s.ContactPhone) + `</div>`)
	}
	b.WriteString(`</td><td valign="top" width="33%" align="right">` + addrRight + `</td></tr></table>`)

	b.WriteString(`<div style="color:#2f80ed;font-weight:bold;margin:18px 0 6px">TAX INVOICE</div>`)
	b.WriteString(`<hr style="border:none;border-top:1px solid #e5e7eb">`)

	// --- Second level: meta (left) | bill-to from Official Use (right) ---
	b.WriteString(`<table width="100%" cellpadding="0" cellspacing="0"><tr><td valign="top" width="50%"><table cellpadding="2">`)
	row := func(k, val string) {
		b.WriteString(`<tr><td style="color:#555;padding-right:16px">` + k + `</td><td>` + val + `</td></tr>`)
	}
	row("Invoice Number", esc(v.Number))
	row("Invoice Date", v.Date.Format("02/Jan/2006"))
	row("Due Date", v.Due.Format("02/Jan/2006"))
	row("Invoice Total", total)
	row("Balance Due", total)
	b.WriteString(`</table></td><td valign="top" width="50%">`)
	b.WriteString(`<div style="font-weight:bold">` + esc(firstNonEmpty(v.BillName, "Partner")) + `</div>`)
	if bn := strings.TrimSpace(v.BillBusinessName); bn != "" && !strings.EqualFold(bn, strings.TrimSpace(v.BillName)) {
		b.WriteString(`<div>` + esc(bn) + `</div>`)
	}
	addBill := func(val string) {
		if strings.TrimSpace(val) != "" {
			b.WriteString(`<div>` + esc(val) + `</div>`)
		}
	}
	addBill(v.BillReg)
	addBill(v.BillVat)
	addBill(v.BillContactName)
	addBill(v.BillContactNumber)
	addBill(v.BillEmail)
	b.WriteString(`</td></tr></table>`)

	// Payment reference note — sits below Balance Due, above the line items.
	b.WriteString(`<p style="margin:16px 0 0;font-weight:bold;color:#111">` +
		`Please use your invoice number as reference, when making payment.</p>`)

	// --- Item table (one row per line item) ---
	b.WriteString(`<table width="100%" cellpadding="8" cellspacing="0" style="margin-top:22px;border-collapse:collapse">`)
	b.WriteString(`<tr style="border-bottom:1px solid #ccc;text-align:left"><th>Item</th><th>Description</th>` +
		`<th style="text-align:right">Unit Cost</th><th style="text-align:right">Quantity</th><th style="text-align:right">Line Total</th></tr>`)
	for _, l := range v.lines() {
		amt := money(l.Cents)
		b.WriteString(`<tr style="border-bottom:1px solid #eee"><td style="color:#2f80ed">` + esc(l.Code) + `</td>` +
			`<td>` + esc(l.Desc) + `</td><td style="text-align:right">` + amt + `</td>` +
			`<td style="text-align:right">1</td><td style="text-align:right">` + amt + `</td></tr>`)
	}
	b.WriteString(`</table>`)

	// --- Bottom: bank (left) | totals without Paid to Date (right) ---
	bank := ""
	addBank := func(label, val string) {
		if strings.TrimSpace(val) != "" {
			bank += `<div>` + label + ": " + esc(val) + `</div>`
		}
	}
	addBank("Bank", s.BankName)
	addBank("Account No.", s.AccountNumber)
	addBank("Branch Code", s.BranchCode)

	b.WriteString(`<table width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px"><tr>`)
	b.WriteString(`<td valign="top" width="55%" style="line-height:1.9">` + bank + `</td>`)
	b.WriteString(`<td valign="top" width="45%"><table width="100%" cellpadding="3">`)
	trow := func(k, val string) {
		b.WriteString(`<tr><td style="color:#555">` + k + `</td><td style="text-align:right">` + val + `</td></tr>`)
	}
	trow("Net", total)
	trow("Subtotal", total)
	trow("Total", total)
	trow("Balance Due", total)
	b.WriteString(`</table></td></tr></table>`)

	terms := firstNonEmpty(strings.TrimSpace(s.PaymentTerms), "Payment due within 2 days of the invoice date.")
	b.WriteString(`<p style="color:#888;font-size:11px;margin-top:18px">` + esc(bizName) +
		` is not currently VAT-registered; no VAT has been charged. ` + esc(terms) + `</p></div>`)
	return b.String()
}

// PreviewInvoiceHTML renders a sample invoice using the current settings, so the
// admin can preview the design without onboarding a partner or sending email.
func PreviewInvoiceHTML(ctx context.Context) (string, error) {
	s, _ := LoadInvoiceSettings(ctx) // nil is fine — renders with defaults
	now := time.Now()
	return renderInvoiceHTML(s, invoiceView{
		Number:            "AY-123",
		Date:              now,
		Due:               now.AddDate(0, 0, 2),
		ItemCode:          "ResT2L",
		ItemDesc:          "Restaurant Premium Local",
		Cents:             20000,
		BillName:          "Sample Partner (Pty) Ltd",
		BillReg:           "2020/123456/07",
		BillVat:           "4001234567",
		BillContactName:   "Jane Doe",
		BillContactNumber: "+27 21 000 0000",
		BillEmail:         "billing@sample.co.za",
	}), nil
}

// ListInvoices returns invoices newest-first — powers the admin billing view.
func ListInvoices(ctx context.Context) ([]Invoice, error) {
	rows, err := appdb.SQLDB.QueryContext(ctx, `
		SELECT i.id, i.invoice_number, i.partner_type, i.partner_id,
		       COALESCE(i.bill_name,''), COALESCE(i.bill_rep_code,''),
		       to_char(i.period_start,'YYYY-MM-DD'), to_char(i.period_end,'YYYY-MM-DD'),
		       i.total_cents, i.status, to_char(i.issued_at,'YYYY-MM-DD'),
		       COALESCE(to_char(i.due_at,'YYYY-MM-DD'),''), COALESCE(to_char(i.paid_at,'YYYY-MM-DD'),''),
		       COALESCE((CASE i.partner_type
		         WHEN 'restaurant'    THEN (SELECT official_rep_code FROM restaurants     WHERE id = i.partner_id)
		         WHEN 'service'       THEN (SELECT official_rep_code FROM services        WHERE id = i.partner_id)
		         WHEN 'attraction'    THEN (SELECT official_rep_code FROM attractions     WHERE id = i.partner_id)
		         WHEN 'accommodation' THEN (SELECT official_rep_code FROM accommodations  WHERE id = i.partner_id)
		         WHEN 'estate_agency' THEN (SELECT official_rep_code FROM estate_agencies WHERE id = i.partner_id)
		         WHEN 'estate_agent'  THEN (SELECT official_rep_code FROM estate_agents   WHERE id = i.partner_id)
		       END), COALESCE(i.bill_rep_code,'')),
		       COALESCE((CASE i.partner_type
		         WHEN 'restaurant'    THEN EXISTS(SELECT 1 FROM restaurants     WHERE id = i.partner_id)
		         WHEN 'service'       THEN EXISTS(SELECT 1 FROM services        WHERE id = i.partner_id)
		         WHEN 'retail'        THEN EXISTS(SELECT 1 FROM retail          WHERE id = i.partner_id)
		         WHEN 'nonprofit'     THEN EXISTS(SELECT 1 FROM nonprofits      WHERE id = i.partner_id)
		         WHEN 'attraction'    THEN EXISTS(SELECT 1 FROM attractions     WHERE id = i.partner_id)
		         WHEN 'accommodation' THEN EXISTS(SELECT 1 FROM accommodations  WHERE id = i.partner_id)
		         WHEN 'estate_agency' THEN EXISTS(SELECT 1 FROM estate_agencies WHERE id = i.partner_id)
		         WHEN 'estate_agent'  THEN EXISTS(SELECT 1 FROM estate_agents   WHERE id = i.partner_id)
		       END), true),
		       COALESCE((CASE i.partner_type
		         WHEN 'restaurant'    THEN (SELECT suspended FROM restaurants     WHERE id = i.partner_id)
		         WHEN 'service'       THEN (SELECT suspended FROM services        WHERE id = i.partner_id)
		         WHEN 'retail'        THEN (SELECT suspended FROM retail          WHERE id = i.partner_id)
		         WHEN 'nonprofit'     THEN (SELECT suspended FROM nonprofits      WHERE id = i.partner_id)
		         WHEN 'attraction'    THEN (SELECT suspended FROM attractions     WHERE id = i.partner_id)
		         WHEN 'accommodation' THEN (SELECT suspended FROM accommodations  WHERE id = i.partner_id)
		         WHEN 'estate_agency' THEN (SELECT suspended FROM estate_agencies WHERE id = i.partner_id)
		         WHEN 'estate_agent'  THEN (SELECT suspended FROM estate_agents   WHERE id = i.partner_id)
		       END), false),
		       COALESCE((CASE i.partner_type
		         WHEN 'restaurant'    THEN (SELECT official_contact_number FROM restaurants     WHERE id = i.partner_id)
		         WHEN 'service'       THEN (SELECT official_contact_number FROM services        WHERE id = i.partner_id)
		         WHEN 'attraction'    THEN (SELECT official_contact_number FROM attractions     WHERE id = i.partner_id)
		         WHEN 'accommodation' THEN (SELECT official_contact_number FROM accommodations  WHERE id = i.partner_id)
		         WHEN 'estate_agency' THEN (SELECT official_contact_number FROM estate_agencies WHERE id = i.partner_id)
		         WHEN 'estate_agent'  THEN (SELECT official_contact_number FROM estate_agents   WHERE id = i.partner_id)
		       END), '')
		FROM invoice i ORDER BY i.issued_at DESC, i.id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := []Invoice{}
	for rows.Next() {
		var v Invoice
		var currentRep string
		if err := rows.Scan(&v.ID, &v.InvoiceNumber, &v.PartnerType, &v.PartnerID,
			&v.BillName, &v.RepCode, &v.PeriodStart, &v.PeriodEnd,
			&v.TotalCents, &v.Status, &v.IssuedAt, &v.DueAt, &v.PaidAt, &currentRep, &v.PartnerExists, &v.PartnerSuspended, &v.BillContactNumber); err != nil {
			return nil, err
		}
		// Billable is judged on the partner's CURRENT profile rep, not the rep
		// frozen on the invoice — so reassigning a partner to the test rep removes
		// its past invoices from the billing view too, just like its subscription,
		// with no re-save needed. Falls back to the invoice's own rep if the
		// partner record is gone. Complimentary/no-rep and test-rep partners are
		// excluded.
		v.Billable = strings.TrimSpace(currentRep) != "" && !isTestRep(currentRep)
		v.PdfToken = InvoicePDFToken(v.ID)
		out = append(out, v)
	}
	return out, rows.Err()
}
