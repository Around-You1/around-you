// Package billing exposes the HTTP surface for the rep billing feature.
// The pricing/subscription logic lives in internal/billing (imported here as
// billingcore); this package only adapts it to the API + auth checks.
package billing

import (
	"context"
	"strings"
	"time"

	"backend_encore/app/auth"
	"backend_encore/internal/appdb"
	billingcore "backend_encore/internal/billing"
	"backend_encore/internal/errs"
)

type ListSubscriptionsResponse struct {
	Subscriptions []billingcore.Subscription `json:"subscriptions"`
}

// ListSubscriptions is SuperAdmin-only — lists every partner billing
// subscription, for verification today and the analytics/billing views later.
//
//encore:api auth method=GET path=/billing/subscriptions
func ListSubscriptions(ctx context.Context) (*ListSubscriptionsResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view subscriptions"}
	}
	subs, err := billingcore.List(ctx)
	if err != nil {
		return nil, err
	}
	return &ListSubscriptionsResponse{Subscriptions: subs}, nil
}

type ListInvoicesResponse struct {
	Invoices []billingcore.Invoice `json:"invoices"`
}

// ListInvoices is SuperAdmin-only — the invoice history across all partners.
//
//encore:api auth method=GET path=/billing/invoices
func ListInvoices(ctx context.Context) (*ListInvoicesResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view invoices"}
	}
	inv, err := billingcore.ListInvoices(ctx)
	if err != nil {
		return nil, err
	}
	return &ListInvoicesResponse{Invoices: inv}, nil
}

type ListCommissionsResponse struct {
	Commissions []billingcore.Commission `json:"commissions"`
}

// ListCommissions is SuperAdmin-only — the rep commission ledger.
//
//encore:api auth method=GET path=/billing/commissions
func ListCommissions(ctx context.Context) (*ListCommissionsResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view commissions"}
	}
	c, err := billingcore.ListCommissions(ctx)
	if err != nil {
		return nil, err
	}
	return &ListCommissionsResponse{Commissions: c}, nil
}

// RunMonthlyBilling wraps the internal billing run so cmd/server can trigger it
// without importing internal/billing directly (which shares this package name).
func RunMonthlyBilling(ctx context.Context) (int, error) {
	return billingcore.RunMonthlyBilling(ctx)
}

// InvoicePDFByID wraps the internal invoice-PDF builder for the public,
// token-signed PDF link (opened from the WhatsApp send flow).
func InvoicePDFByID(ctx context.Context, id int64) ([]byte, string, error) {
	return billingcore.InvoicePDFByID(ctx, id)
}

// VerifyInvoicePDFToken wraps the internal token check for that public link.
func VerifyInvoicePDFToken(id int64, token string) bool {
	return billingcore.VerifyInvoicePDFToken(id, token)
}

type StatementRequest struct {
	Period string `query:"period"` // "YYYY-MM"; defaults to the current month
}

type StatementResponse struct {
	Period     string                     `json:"period"`
	Statements []billingcore.RepStatement `json:"statements"`
}

// MonthlyStatements is SuperAdmin-only — each rep's commission summary for a month.
//
//encore:api auth method=GET path=/billing/statement
func MonthlyStatements(ctx context.Context, req *StatementRequest) (*StatementResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view statements"}
	}
	period := req.Period
	if period == "" {
		period = time.Now().Format("2006-01")
	}
	s, err := billingcore.MonthlyStatements(ctx, period)
	if err != nil {
		return nil, err
	}
	return &StatementResponse{Period: period, Statements: s}, nil
}

type MarkPaidRequest struct {
	Period  string `json:"period"`  // "YYYY-MM"
	RepCode string `json:"repCode"` // empty = all reps for the period
}

type MarkPaidResponse struct {
	Updated int `json:"updated"`
}

// MarkPeriodPaid is SuperAdmin-only — marks a month's accrued commissions Paid.
//
//encore:api auth method=POST path=/billing/statement/mark-paid
func MarkPeriodPaid(ctx context.Context, req *MarkPaidRequest) (*MarkPaidResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can mark payouts"}
	}
	if req.Period == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "period (YYYY-MM) is required"}
	}
	n, err := billingcore.MarkPeriodPaid(ctx, req.Period, req.RepCode)
	if err != nil {
		return nil, err
	}
	return &MarkPaidResponse{Updated: n}, nil
}

type SetCommissionPaidRequest struct {
	CommissionID int64 `json:"commissionId"`
	Paid         bool  `json:"paid"`
}

type SetCommissionPaidResponse struct {
	OK bool `json:"ok"`
}

// SetCommissionPaid is SuperAdmin-only — marks a single commission row Paid or
// Accrued (the per-row payout toggle in the Admin Billing tab).
//
//encore:api auth method=POST path=/billing/commission/set-paid
func SetCommissionPaid(ctx context.Context, req *SetCommissionPaidRequest) (*SetCommissionPaidResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can mark commissions paid"}
	}
	if req.CommissionID == 0 {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "commissionId is required"}
	}
	if err := billingcore.SetCommissionPaid(ctx, req.CommissionID, req.Paid); err != nil {
		return nil, err
	}
	return &SetCommissionPaidResponse{OK: true}, nil
}

// --- New Billing Run: per-partner "paid" tracker -------------------------
// A SuperAdmin ticks off who has paid for an upcoming run. Purely a visual
// tracker keyed by (partner, bill date); it does NOT touch invoices, reminders
// or partner status.

type NextRunPaidRow struct {
	PartnerType string `json:"partnerType"`
	PartnerID   int64  `json:"partnerId"`
	BillDate    string `json:"billDate"` // YYYY-MM-DD
}
type NextRunPaidResponse struct {
	Paid []NextRunPaidRow `json:"paid"`
}

// NextRunPaid lists every (partner, bill date) a SuperAdmin has marked paid, so
// the New Billing Run view can show green/empty circles. SuperAdmin-only.
//
//encore:api auth method=GET path=/billing/next-run-paid
func NextRunPaid(ctx context.Context) (*NextRunPaidResponse, error) {
	if !isSuperAdmin(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view the billing run"}
	}
	rows, err := appdb.SQLDB.QueryContext(ctx, `
		SELECT partner_type, partner_id, to_char(bill_date, 'YYYY-MM-DD')
		FROM billing_run_paid`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []NextRunPaidRow{}
	for rows.Next() {
		var r NextRunPaidRow
		if err := rows.Scan(&r.PartnerType, &r.PartnerID, &r.BillDate); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return &NextRunPaidResponse{Paid: out}, rows.Err()
}

type SetNextRunPaidRequest struct {
	PartnerType string `json:"partnerType"`
	PartnerID   int64  `json:"partnerId"`
	BillDate    string `json:"billDate"` // YYYY-MM-DD
	Paid        bool   `json:"paid"`
}
type SetNextRunPaidResponse struct {
	OK bool `json:"ok"`
}

// SetNextRunPaid marks one partner paid (green) or outstanding (empty) for a
// given bill date. SuperAdmin-only.
//
//encore:api auth method=POST path=/billing/next-run/set-paid
func SetNextRunPaid(ctx context.Context, req *SetNextRunPaidRequest) (*SetNextRunPaidResponse, error) {
	if !isSuperAdmin(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can update the billing run"}
	}
	if strings.TrimSpace(req.PartnerType) == "" || req.PartnerID == 0 || strings.TrimSpace(req.BillDate) == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "partnerType, partnerId and billDate are required"}
	}
	if req.Paid {
		_, err := appdb.SQLDB.ExecContext(ctx, `
			INSERT INTO billing_run_paid (partner_type, partner_id, bill_date, paid_at)
			VALUES ($1, $2, $3::date, now())
			ON CONFLICT (partner_type, partner_id, bill_date) DO UPDATE SET paid_at = now()`,
			req.PartnerType, req.PartnerID, req.BillDate)
		if err != nil {
			return nil, err
		}
	} else {
		_, err := appdb.SQLDB.ExecContext(ctx, `
			DELETE FROM billing_run_paid WHERE partner_type = $1 AND partner_id = $2 AND bill_date = $3::date`,
			req.PartnerType, req.PartnerID, req.BillDate)
		if err != nil {
			return nil, err
		}
	}
	return &SetNextRunPaidResponse{OK: true}, nil
}

type NextRunCancelledResponse struct {
	Cancelled []NextRunPaidRow `json:"cancelled"`
}

// NextRunCancelled lists every (partner, bill date) a SuperAdmin has cancelled
// for the upcoming run, so the New Billing Run view can show it. SuperAdmin-only.
//
//encore:api auth method=GET path=/billing/next-run-cancelled
func NextRunCancelled(ctx context.Context) (*NextRunCancelledResponse, error) {
	if !isSuperAdmin(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view the billing run"}
	}
	rows, err := appdb.SQLDB.QueryContext(ctx, `
		SELECT partner_type, partner_id, to_char(bill_date, 'YYYY-MM-DD')
		FROM billing_run_cancelled`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []NextRunPaidRow{}
	for rows.Next() {
		var r NextRunPaidRow
		if err := rows.Scan(&r.PartnerType, &r.PartnerID, &r.BillDate); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return &NextRunCancelledResponse{Cancelled: out}, rows.Err()
}

type SetNextRunCancelledRequest struct {
	PartnerType string `json:"partnerType"`
	PartnerID   int64  `json:"partnerId"`
	BillDate    string `json:"billDate"` // YYYY-MM-DD
	Cancelled   bool   `json:"cancelled"`
}
type SetNextRunCancelledResponse struct {
	OK bool `json:"ok"`
}

// SetNextRunCancelled cancels (or un-cancels) a partner's upcoming invoice for a
// given bill date. Unlike the paid tracker, this ACTUALLY skips billing: the
// monthly run creates no invoice for a (partner, bill date) listed here, then
// advances the cycle so the partner bills normally the following month.
// SuperAdmin-only.
//
//encore:api auth method=POST path=/billing/next-run/set-cancelled
func SetNextRunCancelled(ctx context.Context, req *SetNextRunCancelledRequest) (*SetNextRunCancelledResponse, error) {
	if !isSuperAdmin(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can update the billing run"}
	}
	if strings.TrimSpace(req.PartnerType) == "" || req.PartnerID == 0 || strings.TrimSpace(req.BillDate) == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "partnerType, partnerId and billDate are required"}
	}
	if req.Cancelled {
		_, err := appdb.SQLDB.ExecContext(ctx, `
			INSERT INTO billing_run_cancelled (partner_type, partner_id, bill_date, cancelled_at)
			VALUES ($1, $2, $3::date, now())
			ON CONFLICT (partner_type, partner_id, bill_date) DO UPDATE SET cancelled_at = now()`,
			req.PartnerType, req.PartnerID, req.BillDate)
		if err != nil {
			return nil, err
		}
	} else {
		_, err := appdb.SQLDB.ExecContext(ctx, `
			DELETE FROM billing_run_cancelled WHERE partner_type = $1 AND partner_id = $2 AND bill_date = $3::date`,
			req.PartnerType, req.PartnerID, req.BillDate)
		if err != nil {
			return nil, err
		}
	}
	return &SetNextRunCancelledResponse{OK: true}, nil
}

type EmailStatementsRequest struct {
	Period string `json:"period"`
}

type EmailStatementsResponse struct {
	Sent int `json:"sent"`
}

// EmailStatements is SuperAdmin-only — emails each rep (who has an email) their
// commission statement for the month.
//
//encore:api auth method=POST path=/billing/statement/email
func EmailStatements(ctx context.Context, req *EmailStatementsRequest) (*EmailStatementsResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can email statements"}
	}
	period := req.Period
	if period == "" {
		period = time.Now().Format("2006-01")
	}
	n, err := billingcore.EmailStatements(ctx, period)
	if err != nil {
		return nil, err
	}
	return &EmailStatementsResponse{Sent: n}, nil
}

type SetSubscriptionStatusRequest struct {
	ID     int64  `json:"id"`
	Status string `json:"status"` // "Active" | "Paused" | "Cancelled"
}

type SetSubscriptionStatusResponse struct {
	Updated bool `json:"updated"`
}

// SetSubscriptionStatus is SuperAdmin-only — pause, cancel, or reactivate a
// partner's subscription. Cancelling records the churn timestamp.
//
//encore:api auth method=POST path=/billing/subscription/status
func SetSubscriptionStatus(ctx context.Context, req *SetSubscriptionStatusRequest) (*SetSubscriptionStatusResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can change a subscription"}
	}
	switch req.Status {
	case "Active", "Paused", "Cancelled":
	default:
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "status must be Active, Paused, or Cancelled"}
	}
	n, err := billingcore.SetSubscriptionStatus(ctx, req.ID, req.Status)
	if err != nil {
		return nil, err
	}
	if n == 0 {
		return nil, &errs.Error{Code: errs.NotFound, Message: "subscription not found"}
	}
	return &SetSubscriptionStatusResponse{Updated: true}, nil
}

type InvoiceSettingsResponse struct {
	Settings billingcore.InvoiceSettings `json:"settings"`
}

// GetInvoiceSettings is SuperAdmin-only — the business/bank details shown on invoices.
//
//encore:api auth method=GET path=/billing/invoice-settings
func GetInvoiceSettings(ctx context.Context) (*InvoiceSettingsResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view invoice settings"}
	}
	s, err := billingcore.LoadInvoiceSettings(ctx)
	if err != nil {
		return nil, err
	}
	return &InvoiceSettingsResponse{Settings: *s}, nil
}

type InvoicePreviewResponse struct {
	Html string `json:"html"`
}

// InvoicePreview is SuperAdmin-only — a sample invoice rendered with the current
// settings, for previewing the design.
//
//encore:api auth method=GET path=/billing/invoice-preview
func InvoicePreview(ctx context.Context) (*InvoicePreviewResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can preview invoices"}
	}
	html, err := billingcore.PreviewInvoiceHTML(ctx)
	if err != nil {
		return nil, err
	}
	return &InvoicePreviewResponse{Html: html}, nil
}

// SetInvoiceSettings is SuperAdmin-only — update the business/bank details.
//
//encore:api auth method=POST path=/billing/invoice-settings
func SetInvoiceSettings(ctx context.Context, req *billingcore.InvoiceSettings) (*InvoiceSettingsResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can change invoice settings"}
	}
	if err := billingcore.SaveInvoiceSettings(ctx, req); err != nil {
		return nil, err
	}
	s, err := billingcore.LoadInvoiceSettings(ctx)
	if err != nil {
		return nil, err
	}
	return &InvoiceSettingsResponse{Settings: *s}, nil
}

type EmailLogRow struct {
	ToAddr    string    `json:"toAddr"`
	Subject   string    `json:"subject"`
	Status    string    `json:"status"`
	Detail    string    `json:"detail"`
	CreatedAt time.Time `json:"createdAt"`
}
type EmailLogResponse struct {
	Entries []EmailLogRow `json:"entries"`
}

// EmailLog lists the most recent transactional-email attempts (sent / failed /
// skipped) so a SuperAdmin can see whether invoices, codes and statements are
// actually being delivered. SuperAdmin-only.
//
//encore:api auth method=GET path=/billing/email-log
func EmailLog(ctx context.Context) (*EmailLogResponse, error) {
	if !isSuperAdmin(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view the email log"}
	}
	rows, err := appdb.SQLDB.QueryContext(ctx, `
		SELECT to_addr, subject, status, detail, created_at
		FROM email_log ORDER BY created_at DESC LIMIT 50`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []EmailLogRow{}
	for rows.Next() {
		var r EmailLogRow
		if err := rows.Scan(&r.ToAddr, &r.Subject, &r.Status, &r.Detail, &r.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return &EmailLogResponse{Entries: out}, rows.Err()
}

type ResendInvoiceRequest struct {
	InvoiceID int64 `json:"invoiceId"`
}
type ResendInvoiceResponse struct {
	OK bool `json:"ok"`
}

// ResendInvoice re-sends the email for an existing invoice (invoice + the
// partner's Access/Edit/QR codes). SuperAdmin-only.
//
//encore:api auth method=POST path=/billing/invoice/resend
func ResendInvoice(ctx context.Context, req *ResendInvoiceRequest) (*ResendInvoiceResponse, error) {
	if !isSuperAdmin(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can resend invoices"}
	}
	if req.InvoiceID == 0 {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "invoiceId is required"}
	}
	if err := billingcore.ResendInvoiceEmail(ctx, req.InvoiceID, true); err != nil {
		return nil, &errs.Error{Code: errs.Internal, Message: err.Error()}
	}
	return &ResendInvoiceResponse{OK: true}, nil
}

type ReissueInvoiceRequest struct {
	InvoiceID int64 `json:"invoiceId"`
}
type ReissueInvoiceResponse struct {
	OK bool `json:"ok"`
}

// ReissueInvoice voids an unpaid invoice and regenerates it at the partner's
// current price (recomputing amount + commission) and re-emails it. SuperAdmin-only.
//
//encore:api auth method=POST path=/billing/invoice/reissue
func ReissueInvoice(ctx context.Context, req *ReissueInvoiceRequest) (*ReissueInvoiceResponse, error) {
	if !isSuperAdmin(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can re-issue invoices"}
	}
	if req.InvoiceID == 0 {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "invoiceId is required"}
	}
	if err := billingcore.ReissueInvoice(ctx, req.InvoiceID); err != nil {
		return nil, &errs.Error{Code: errs.Internal, Message: err.Error()}
	}
	return &ReissueInvoiceResponse{OK: true}, nil
}

type SendInvoiceCopyRequest struct {
	InvoiceID int64  `json:"invoiceId"`
	To        string `json:"to"`
}
type SendInvoiceCopyResponse struct {
	OK bool   `json:"ok"`
	To string `json:"to"`
}

// SendInvoiceCopy emails a copy of an existing invoice to the given address
// ONLY — the partner is not contacted. Backs the "Send me a copy" button on the
// Invoices tab. SuperAdmin-only.
//
//encore:api auth method=POST path=/billing/invoice/copy
func SendInvoiceCopy(ctx context.Context, req *SendInvoiceCopyRequest) (*SendInvoiceCopyResponse, error) {
	if !isSuperAdmin(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can send an invoice copy"}
	}
	if req.InvoiceID == 0 {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "invoiceId is required"}
	}
	to := strings.TrimSpace(req.To)
	if to == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "an email address is required"}
	}
	if err := billingcore.SendInvoiceCopyTo(ctx, req.InvoiceID, to); err != nil {
		return nil, &errs.Error{Code: errs.Internal, Message: err.Error()}
	}
	return &SendInvoiceCopyResponse{OK: true, To: to}, nil
}

type SendTestInvoiceRequest struct {
	To string `json:"to,omitempty"`
}
type SendTestInvoiceResponse struct {
	OK bool   `json:"ok"`
	To string `json:"to"`
}

// SendTestInvoice emails a SAMPLE invoice (with sample Access/Edit/QR codes) so
// an admin can preview the layout. Defaults to accounts@aroundyou.co.za.
// SuperAdmin-only.
//
//encore:api auth method=POST path=/billing/invoice/test-send
func SendTestInvoice(ctx context.Context, req *SendTestInvoiceRequest) (*SendTestInvoiceResponse, error) {
	if !isSuperAdmin(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can send a test invoice"}
	}
	to := req.To
	if to == "" {
		to = "accounts@aroundyou.co.za"
	}
	if err := billingcore.SendTestInvoiceWithCodes(ctx, to); err != nil {
		return nil, &errs.Error{Code: errs.Internal, Message: err.Error()}
	}
	return &SendTestInvoiceResponse{OK: true, To: to}, nil
}

type ResendWelcomeRequest struct {
	PartnerType string `json:"partnerType"`
	PartnerID   int64  `json:"partnerId"`
}
type ResendWelcomeResponse struct {
	Sent  bool   `json:"sent"`
	Error string `json:"error,omitempty"`
}

// ResendWelcome re-sends a partner's welcome email (Access Code, Partner Edit
// Code and profile QR decal) without creating an invoice or changing billing.
// SuperAdmin-only. A missing email is reported in the response, not as an error.
//
//encore:api auth method=POST path=/partner/resend-welcome
func ResendWelcome(ctx context.Context, req *ResendWelcomeRequest) (*ResendWelcomeResponse, error) {
	if !isSuperAdmin(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can resend a partner welcome"}
	}
	if req.PartnerID == 0 || req.PartnerType == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "partnerType and partnerId are required"}
	}
	sent, err := billingcore.ResendPartnerWelcome(ctx, req.PartnerType, req.PartnerID)
	if err != nil {
		return &ResendWelcomeResponse{Sent: false, Error: err.Error()}, nil
	}
	if !sent {
		return &ResendWelcomeResponse{Sent: false, Error: "no email address on file for this partner"}, nil
	}
	return &ResendWelcomeResponse{Sent: true}, nil
}

// canSeeAccounts allows the Accountant role as well as SuperAdmin — used for the
// invoice list + mark-paid, which the accountant needs to reconcile payments.
func canSeeAccounts(ctx context.Context) bool {
	data := auth.FromContext(ctx)
	return data != nil && data.User != nil &&
		(data.User.Role == "SuperAdmin" || data.User.Role == "Accountant")
}

// isSuperAdmin gates the business-level roll-ups (totals, commissions, bookings)
// so the accountant can reconcile invoices without seeing overall revenue,
// commission structure, or margins.
func isSuperAdmin(ctx context.Context) bool {
	data := auth.FromContext(ctx)
	return data != nil && data.User != nil && data.User.Role == "SuperAdmin"
}

type AccountsInvoicesResponse struct {
	Invoices []billingcore.Invoice `json:"invoices"`
}

// AccountsInvoices lists every invoice for the accountant (number, company,
// amount, status, due/paid). Accountant or SuperAdmin.
//
//encore:api auth method=GET path=/accounts/invoices
func AccountsInvoices(ctx context.Context) (*AccountsInvoicesResponse, error) {
	if !canSeeAccounts(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "accountant or admin access required"}
	}
	inv, err := billingcore.ListInvoices(ctx)
	if err != nil {
		return nil, err
	}
	return &AccountsInvoicesResponse{Invoices: inv}, nil
}

type AccountsSummaryResponse struct {
	Summary billingcore.AccountsSummary `json:"summary"`
}

// AccountsSummaryReport is the invoice roll-up (invoiced/paid/outstanding/overdue).
//
//encore:api auth method=GET path=/accounts/summary
func AccountsSummaryReport(ctx context.Context) (*AccountsSummaryResponse, error) {
	if !isSuperAdmin(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view business totals"}
	}
	s, err := billingcore.LoadAccountsSummary(ctx)
	if err != nil {
		return nil, err
	}
	return &AccountsSummaryResponse{Summary: *s}, nil
}

type SetInvoiceStatusRequest struct {
	ID     int64  `json:"id"`
	Status string `json:"status"` // Issued | Paid | Overdue | Void
}

type SetInvoiceStatusResponse struct {
	Updated bool `json:"updated"`
}

// SetInvoiceStatus marks an invoice Paid/Issued/Overdue/Void. Accountant or SuperAdmin.
//
//encore:api auth method=POST path=/accounts/invoice-status
func SetInvoiceStatus(ctx context.Context, req *SetInvoiceStatusRequest) (*SetInvoiceStatusResponse, error) {
	if !canSeeAccounts(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "accountant or admin access required"}
	}
	switch req.Status {
	case "Issued", "Paid", "Overdue", "Void", "Cancelled":
	default:
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "status must be Issued, Paid, Overdue, Void or Cancelled"}
	}
	n, err := billingcore.SetInvoiceStatus(ctx, req.ID, req.Status)
	if err != nil {
		return nil, err
	}
	if n == 0 {
		return nil, &errs.Error{Code: errs.NotFound, Message: "invoice not found"}
	}
	return &SetInvoiceStatusResponse{Updated: true}, nil
}

type CommissionRollupResponse struct {
	Rollup billingcore.CommissionRollup `json:"rollup"`
}

// AccountsCommissions is the per-rep commission roll-up. SuperAdmin only —
// the accountant must not see how much the business earns or pays out.
//
//encore:api auth method=GET path=/accounts/commissions
func AccountsCommissions(ctx context.Context) (*CommissionRollupResponse, error) {
	if !isSuperAdmin(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view commissions"}
	}
	r, err := billingcore.LoadCommissionRollup(ctx)
	if err != nil {
		return nil, err
	}
	return &CommissionRollupResponse{Rollup: *r}, nil
}

type BookingLedgerResponse struct {
	Ledger billingcore.BookingLedger `json:"ledger"`
}

// AccountsBookings is the bookings ledger (value + platform commission). SuperAdmin only —
// hidden from the accountant so revenue/commission totals aren't exposed.
//
//encore:api auth method=GET path=/accounts/bookings
func AccountsBookings(ctx context.Context) (*BookingLedgerResponse, error) {
	if !isSuperAdmin(ctx) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view the bookings ledger"}
	}
	l, err := billingcore.LoadBookingLedger(ctx)
	if err != nil {
		return nil, err
	}
	return &BookingLedgerResponse{Ledger: *l}, nil
}

// --- Payment reminders -------------------------------------------------------

type PaymentRemindersResponse struct {
	Reminders []billingcore.ReminderRow `json:"reminders"`
}

// ListPaymentReminders is SuperAdmin-only — the partners with an unpaid invoice
// who would receive a payment reminder (for the review list before sending).
//
//encore:api auth method=GET path=/billing/reminders
func ListPaymentReminders(ctx context.Context) (*PaymentRemindersResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view payment reminders"}
	}
	rows, err := billingcore.ListUnpaidReminders(ctx)
	if err != nil {
		return nil, err
	}
	return &PaymentRemindersResponse{Reminders: rows}, nil
}

type SendRemindersRequest struct {
	InvoiceIDs []int64 `json:"invoiceIds"`
}

type SendRemindersResponse struct {
	Sent   int `json:"sent"`
	Failed int `json:"failed"`
}

// SendPaymentReminders is SuperAdmin-only — emails the reminder to the chosen
// unpaid invoices (the admin reviews and selects recipients first).
//
//encore:api auth method=POST path=/billing/reminders/send
func SendPaymentReminders(ctx context.Context, req *SendRemindersRequest) (*SendRemindersResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can send reminders"}
	}
	resp := &SendRemindersResponse{}
	for _, id := range req.InvoiceIDs {
		if err := billingcore.SendReminderForInvoice(ctx, id); err != nil {
			resp.Failed++
		} else {
			resp.Sent++
		}
	}
	return resp, nil
}
