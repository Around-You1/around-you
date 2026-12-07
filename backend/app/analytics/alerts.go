package analytics

import (
	"context"
	"time"

	"backend_encore/app/auth"
	"backend_encore/internal/appdb"
	"backend_encore/internal/errs"
)

// AlertRow is one broadcast alert in the Alert Delivery report.
type AlertRow struct {
	ID        int64  `json:"id"`
	Title     string `json:"title"`
	Body      string `json:"body"`
	Audience  string `json:"audience"`
	CreatedAt string `json:"createdAt"`
	ExpiresAt string `json:"expiresAt"`
	Opens     int    `json:"opens"` // distinct recipients who have opened it in their inbox
}

type AlertsReportResponse struct {
	TotalLocals    int        `json:"totalLocals"`    // all registered Locals (in-app reach ceiling)
	TotalGuests    int        `json:"totalGuests"`    // all registered Holiday Guests
	AlertsOnLocals int        `json:"alertsOnLocals"` // Locals with push on (get a phone alert)
	AlertsOnAll    int        `json:"alertsOnAll"`    // Locals + Holiday Guests with push on
	Alerts         []AlertRow `json:"alerts"`
}

// AlertsReport powers the Admin "Alert Delivery" report. SuperAdmin only.
//
//encore:api auth method=GET path=/analytics/alerts
func AlertsReport(ctx context.Context) (*AlertsReportResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view analytics"}
	}
	resp := &AlertsReportResponse{Alerts: []AlertRow{}}
	_ = appdb.SQLDB.QueryRowContext(ctx, `SELECT count(*) FROM users WHERE role = 'LocalGuest'`).Scan(&resp.TotalLocals)
	_ = appdb.SQLDB.QueryRowContext(ctx, `SELECT count(*) FROM users WHERE role = 'Guest'`).Scan(&resp.TotalGuests)
	_ = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT count(DISTINCT ps.user_id) FROM push_subscriptions ps
		JOIN users u ON u.id = ps.user_id WHERE u.role = 'LocalGuest'`).Scan(&resp.AlertsOnLocals)
	_ = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT count(DISTINCT ps.user_id) FROM push_subscriptions ps
		JOIN users u ON u.id = ps.user_id WHERE u.role IN ('LocalGuest','Guest')`).Scan(&resp.AlertsOnAll)

	rows, err := appdb.SQLDB.QueryContext(ctx, `
		SELECT n.id, n.title, n.body, COALESCE(n.audience,'local'),
		       n.created_at, n.expires_at,
		       (SELECT count(*) FROM notification_opens o WHERE o.notification_id = n.id)
		FROM notifications n
		ORDER BY n.created_at DESC, n.id DESC
		LIMIT 50`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var a AlertRow
		var created time.Time
		var expires *time.Time
		if err := rows.Scan(&a.ID, &a.Title, &a.Body, &a.Audience, &created, &expires, &a.Opens); err != nil {
			return nil, err
		}
		a.CreatedAt = created.UTC().Format(time.RFC3339)
		if expires != nil {
			a.ExpiresAt = expires.UTC().Format(time.RFC3339)
		}
		resp.Alerts = append(resp.Alerts, a)
	}
	return resp, rows.Err()
}
