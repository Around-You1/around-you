package billing

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"strings"
	"time"

	"backend_encore/internal/appdb"
)

// invoiceLinkSecret is the HMAC key used to sign public invoice-PDF links.
// It prefers a dedicated INVOICE_LINK_SECRET, falling back to the existing
// BILLING_RUN_TOKEN so no new secret has to be provisioned.
func invoiceLinkSecret() string {
	if s := strings.TrimSpace(os.Getenv("INVOICE_LINK_SECRET")); s != "" {
		return s
	}
	return os.Getenv("BILLING_RUN_TOKEN")
}

// InvoicePDFToken returns a short, unguessable token tying a link to one
// invoice id, so a public PDF link cannot be enumerated.
func InvoicePDFToken(id int64) string {
	mac := hmac.New(sha256.New, []byte(invoiceLinkSecret()))
	fmt.Fprintf(mac, "invoice-pdf:%d", id)
	return hex.EncodeToString(mac.Sum(nil))[:32]
}

// VerifyInvoicePDFToken checks a token against the expected value in constant time.
func VerifyInvoicePDFToken(id int64, token string) bool {
	want := InvoicePDFToken(id)
	return len(token) == len(want) && hmac.Equal([]byte(token), []byte(want))
}

// InvoicePDFByID builds the invoice PDF for an existing invoice by its id. Unlike
// the email path it does NOT require a billing email on file (a partner may be
// contacted by WhatsApp with only a phone number), so it never fails on a
// missing email.
func InvoicePDFByID(ctx context.Context, id int64) ([]byte, string, error) {
	var number, partnerType, billName, billHolding, billReg, billVat, email, status string
	var partnerID int64
	var start, due time.Time
	var totalCents int
	if err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT invoice_number, partner_type, partner_id,
		       COALESCE(bill_name,''), COALESCE(bill_holding_company,''),
		       COALESCE(bill_reg_number,''), COALESCE(bill_vat_number,''),
		       COALESCE(bill_email,''), period_start, due_at, total_cents,
		       COALESCE(status,'')
		FROM invoice WHERE id = $1`, id,
	).Scan(&number, &partnerType, &partnerID, &billName, &billHolding, &billReg, &billVat, &email, &start, &due, &totalCents, &status); err != nil {
		return nil, "", err
	}

	var lines []invoiceLine
	if lrows, err := appdb.SQLDB.QueryContext(ctx,
		`SELECT COALESCE(description,''), COALESCE(unit_cents,0) FROM invoice_line_item WHERE invoice_id = $1 ORDER BY id`,
		id); err == nil {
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

	var contactName, contactNumber string
	if tbl := partnerTable(partnerType); tbl != "" {
		_ = appdb.SQLDB.QueryRowContext(ctx,
			`SELECT COALESCE(official_contact_name,''), COALESCE(official_contact_number,'') FROM `+tbl+` WHERE id = $1`,
			partnerID).Scan(&contactName, &contactNumber)
	}

	settings, _ := LoadInvoiceSettings(ctx)
	view := invoiceView{
		Number: number, Date: start, Due: due,
		Lines:    lines,
		Paid:     status == "Paid",
		BillName: firstNonEmpty(billHolding, billName), BillBusinessName: billName, BillReg: billReg, BillVat: billVat,
		BillContactName: contactName, BillContactNumber: contactNumber, BillEmail: email,
	}
	return buildInvoicePDF(settings, view), invoicePDFName(number), nil
}
