package analytics

import (
	"context"
	"time"

	"backend_encore/app/auth"
	"backend_encore/internal/appdb"
	"backend_encore/internal/errs"
)

type MonthCount struct {
	Month string `json:"month"`
	Count int    `json:"count"`
}

type SearchCount struct {
	Term  string `json:"term"`
	Count int    `json:"count"`
}

type EventsSummaryResponse struct {
	ByTypeThisMonth map[string]int `json:"byTypeThisMonth"`
	QrScanMonths    []MonthCount   `json:"qrScanMonths"`  // last 12 months, oldest first
	TopSearches     []SearchCount  `json:"topSearches"`   // this month, by term
	CategoryViews   map[string]int `json:"categoryViews"` // this month, per category tab opened
}

// EventsSummary is SuperAdmin-only — behavioural-event counts. Right now that's
// QR scans (this month, by type, and a 12-month trend); as more event types are
// instrumented (logins, searches, listing views) they appear here automatically.
//
//encore:api auth method=GET path=/analytics/events
func EventsSummary(ctx context.Context) (*EventsSummaryResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view analytics"}
	}

	resp := &EventsSummaryResponse{ByTypeThisMonth: map[string]int{}, CategoryViews: map[string]int{}}

	// Counts by type, this month.
	rows, err := appdb.SQLDB.QueryContext(ctx, `
		SELECT event_type, COUNT(*)
		FROM events
		WHERE date_trunc('month', created_at) = date_trunc('month', now())
		  AND (entity_id IS NULL OR (entity_type, entity_id) NOT IN `+appdb.TestRepEntitiesSubquery()+`)
		GROUP BY 1`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var t string
		var c int
		if err := rows.Scan(&t, &c); err != nil {
			rows.Close()
			return nil, err
		}
		resp.ByTypeThisMonth[t] = c
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Category selections this month, per category tab opened (event_type
	// 'category_view', entity_type = the category). Shows how often each
	// category — e.g. Restaurants — is browsed/searched.
	cvRows, err := appdb.SQLDB.QueryContext(ctx, `
		SELECT entity_type, COUNT(*)
		FROM events
		WHERE event_type = 'category_view' AND entity_type IS NOT NULL AND entity_type <> ''
		  AND date_trunc('month', created_at) = date_trunc('month', now())
		GROUP BY 1`)
	if err != nil {
		return nil, err
	}
	for cvRows.Next() {
		var t string
		var c int
		if err := cvRows.Scan(&t, &c); err != nil {
			cvRows.Close()
			return nil, err
		}
		resp.CategoryViews[t] = c
	}
	cvRows.Close()
	if err := cvRows.Err(); err != nil {
		return nil, err
	}

	// QR-scan 12-month trend (reuses the helper from business.go).
	scanByMonth := map[string]int{}
	if err := scanMonthCount(ctx,
		`SELECT to_char(created_at, 'YYYY-MM'), COUNT(*) FROM events WHERE event_type = 'qr_scan'
		   AND (entity_id IS NULL OR (entity_type, entity_id) NOT IN `+appdb.TestRepEntitiesSubquery()+`) GROUP BY 1`,
		scanByMonth); err != nil {
		return nil, err
	}
	now := time.Now()
	for i := 11; i >= 0; i-- {
		key := now.AddDate(0, -i, 0).Format("2006-01")
		resp.QrScanMonths = append(resp.QrScanMonths, MonthCount{Month: key, Count: scanByMonth[key]})
	}

	// Top searches this month (by term).
	sr, err := appdb.SQLDB.QueryContext(ctx, `
		SELECT lower(search_term), COUNT(*)
		FROM events
		WHERE event_type IN ('search', 'search_zero_result')
		  AND search_term IS NOT NULL AND search_term <> ''
		  AND date_trunc('month', created_at) = date_trunc('month', now())
		GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 15`)
	if err != nil {
		return nil, err
	}
	for sr.Next() {
		var sc SearchCount
		if err := sr.Scan(&sc.Term, &sc.Count); err != nil {
			sr.Close()
			return nil, err
		}
		resp.TopSearches = append(resp.TopSearches, sc)
	}
	sr.Close()
	if err := sr.Err(); err != nil {
		return nil, err
	}

	return resp, nil
}

type ListingViewsRequest struct {
	EntityType string `query:"entityType"`
	EntityID   int64  `query:"entityId"`
}

type ListingViewsResponse struct {
	ThisMonth int `json:"thisMonth"`
	AllTime   int `json:"allTime"`
}

// ListingViews returns how many times a partner's listing has been viewed (this
// month and all-time). Any signed-in caller may read it — a partner sees their
// own ROI number; counts are not sensitive.
//
//encore:api auth method=GET path=/analytics/listing-views
func ListingViews(ctx context.Context, req *ListingViewsRequest) (*ListingViewsResponse, error) {
	if data := auth.FromContext(ctx); data == nil || data.User == nil {
		return nil, &errs.Error{Code: errs.Unauthenticated, Message: "sign in required"}
	}
	if req.EntityType == "" || req.EntityID == 0 {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "entityType and entityId are required"}
	}
	resp := &ListingViewsResponse{}
	if err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT
		  COALESCE(COUNT(*) FILTER (WHERE date_trunc('month', created_at) = date_trunc('month', now())), 0),
		  COUNT(*)
		FROM events
		WHERE event_type = 'listing_view' AND entity_type = $1 AND entity_id = $2`,
		req.EntityType, req.EntityID,
	).Scan(&resp.ThisMonth, &resp.AllTime); err != nil {
		return nil, err
	}
	return resp, nil
}

// --- Category clicks ---------------------------------------------------------

type CategoryClick struct {
	Category string  `json:"category"` // tab key: restaurants, services, attractions, ...
	Count    int     `json:"count"`
	Pct      float64 `json:"pct"` // share of total category clicks, 0..100
}

type CategoryClicksResponse struct {
	Categories      []CategoryClick `json:"categories"`      // highest first
	Total           int             `json:"total"`
	EmergencyClicks int             `json:"emergencyClicks"` // landing-page Emergency opens (event_type 'emergency_open')
}

// CategoryClicks returns, across ALL users and since launch, category
// engagement per category — every time a category tab was opened
// (event_type 'category_view', recorded from when tab-tracking went live) AND
// every time a listing inside that category was opened (event_type
// 'listing_view', recorded since the start) — plus each category's percentage
// of the total. listing_view entity types (restaurant/service/attraction) are
// normalised to the category keys so both signals land in one bucket.
// SuperAdmin only.
//
//encore:api auth method=GET path=/analytics/category-clicks
func CategoryClicks(ctx context.Context) (*CategoryClicksResponse, error) {
	data := auth.FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view analytics"}
	}

	rows, err := appdb.SQLDB.QueryContext(ctx, `
		SELECT
			CASE entity_type
				WHEN 'restaurant' THEN 'restaurants'
				WHEN 'service'    THEN 'services'
				WHEN 'attraction' THEN 'attractions'
				ELSE entity_type
			END AS cat,
			COUNT(*)
		FROM events
		WHERE event_type IN ('category_view', 'listing_view')
		  AND entity_type IS NOT NULL AND entity_type <> ''
		GROUP BY 1
		ORDER BY COUNT(*) DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	type row struct {
		cat string
		n   int
	}
	var list []row
	resp := &CategoryClicksResponse{Categories: []CategoryClick{}}
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.cat, &r.n); err != nil {
			return nil, err
		}
		list = append(list, r)
		resp.Total += r.n
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, r := range list {
		pct := 0.0
		if resp.Total > 0 {
			pct = float64(r.n) * 100 / float64(resp.Total)
		}
		resp.Categories = append(resp.Categories, CategoryClick{Category: r.cat, Count: r.n, Pct: pct})
	}
	// Emergency-button opens from the landing page (its own metric, kept out of
	// the category-click buckets above).
	_ = appdb.SQLDB.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM events WHERE event_type = 'emergency_open'`).Scan(&resp.EmergencyClicks)
	return resp, nil
}
