// Command server is the pure-Go entrypoint that replaces `encore run`.
//
// It opens the database, applies SQL migrations, wires every endpoint onto a
// standard net/http mux with the same method + path shapes the Encore version
// exposed, and serves. Routes that previously carried Encore's `auth` tag are
// wrapped in bearer-token middleware; `public` routes are registered directly.
package main

import (
	"context"
	"encoding/json"
	"log"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"backend_encore/app/accommodation"
	"backend_encore/app/admin"
	"backend_encore/app/analytics"
	"backend_encore/app/publicview"
	"backend_encore/app/attraction"
	"backend_encore/app/auth"
	"backend_encore/app/billing"
	"backend_encore/app/booking"
	"backend_encore/app/charity"
	"backend_encore/app/editcode"
	"backend_encore/app/emergency"
	"backend_encore/app/estate"
	"backend_encore/app/events"
	"backend_encore/app/health"
	"backend_encore/app/loyalty"
	"backend_encore/app/moderation"
	"backend_encore/app/nonprofit"
	"backend_encore/app/marketsevents"
	"backend_encore/app/onboardingextract"
	"backend_encore/app/partnerapp"
	"backend_encore/app/preorder"
	"backend_encore/app/rating"
	"backend_encore/app/push"
	"backend_encore/app/seo"
	"backend_encore/app/redemption"
	"backend_encore/app/repinvoice"
	"backend_encore/app/repnearby"
	"backend_encore/app/restaurant"
	"backend_encore/app/retail"
	"backend_encore/app/service"
	"backend_encore/app/stats"
	"backend_encore/app/storage"
	"backend_encore/app/suggestions"
	"backend_encore/internal/appdb"
	"backend_encore/internal/errs"
	"backend_encore/internal/httpx"
	"backend_encore/internal/ratelimit"
)

func main() {
	ctx := context.Background()

	if err := appdb.Init(ctx); err != nil {
		log.Fatalf("database init failed: %v", err)
	}
	defer appdb.Close()

	migrationsDir := os.Getenv("MIGRATIONS_DIR")
	if migrationsDir == "" {
		migrationsDir = "./migrations"
	}
	if err := appdb.Migrate(ctx, migrationsDir); err != nil {
		log.Fatalf("migrations failed: %v", err)
	}

	// Reminder scheduler: deliver any due alert/market reminders (notifications
	// with a remind_at that has arrived) once a minute. Durable + idempotent:
	// each reminder is claimed atomically so it fires exactly once.
	go func() {
		t := time.NewTicker(1 * time.Minute)
		defer t.Stop()
		for {
			_, _ = push.ProcessDueReminders(context.Background())
			<-t.C
		}
	}()

	mux := http.NewServeMux()
	r := router{
		mux:      mux,
		lim:      ratelimit.New(rateLimitPerMin()),
		loginLim: ratelimit.New(loginRateLimitPerMin()),
	}

	// ---- Health (public) ---------------------------------------------------
	r.public("GET /ping", httpx.Empty(health.Ping))

	// ---- Behavioural events (public, best-effort analytics writes) ---------
	r.public("POST /events", httpx.Body(events.Record))

	// ---- Auth (public login — per-IP rate limited to slow brute force) ------
	r.login("POST /auth/access-code-login", httpx.Body(auth.AccessCodeLogin))
	r.login("POST /auth/secondary-login", httpx.Body(auth.SecondaryLogin))
	r.login("POST /auth/local-guest-login", httpx.Body(auth.LocalGuestLogin))
	r.login("POST /auth/login", httpx.Body(auth.Login))
	r.login("POST /auth/rep-login", httpx.Body(auth.RepLogin))
	r.login("POST /auth/rep-application", httpx.Body(auth.SubmitRepApplication))
	r.login("GET /auth/rep-code-info", httpx.Query(auth.RepCodeInfo))
	r.auth("GET /auth/rep/id-document", httpx.Query(auth.RepIDDocument))
	r.auth("POST /auth/rep/id-document", httpx.Body(auth.SetRepIDDocument))
	// Public self-service partner application (per-IP rate limited like other public posts)
	r.login("POST /partner-application", httpx.Body(partnerapp.SubmitPartnerApplication))
	r.auth("GET /partner-applications", httpx.Query(partnerapp.ListPartnerApplications))
	r.auth("POST /partner-application/status", httpx.Body(partnerapp.SetApplicationStatus))
	r.login("POST /auth/acc-login", httpx.Body(auth.AccLogin))
	r.auth("POST /auth/create-rep", httpx.Body(auth.CreateRep))
	r.auth("GET /auth/reps", httpx.Empty(auth.ListReps))
	r.auth("POST /auth/rep/update", httpx.Body(auth.UpdateRep))
	r.auth("POST /auth/rep/set-code", httpx.Body(auth.SetRepCode))
	r.auth("POST /auth/rep/delete", httpx.Body(auth.DeleteRep))
	r.auth("POST /auth/rep/resend-welcome", httpx.Body(auth.ResendRepWelcome))
	r.auth("GET /rep/partners-near", httpx.Query(repnearby.PartnersNear))
	r.auth("GET /rep-invoice/preview", httpx.Empty(repinvoice.Preview))
	r.auth("POST /rep-invoice/submit", httpx.Body(repinvoice.Submit))
	r.auth("POST /auth/acc-code/set", httpx.Body(auth.SetAccCode))
	r.auth("GET /auth/acc-code/status", httpx.Empty(auth.AccCodeStatus))
	r.auth("POST /auth/create-accountant", httpx.Body(auth.CreateAccountant))
	r.auth("GET /auth/accountants", httpx.Empty(auth.ListAccountants))
	r.auth("POST /auth/accountant/update", httpx.Body(auth.UpdateAccountant))
	r.auth("GET /moderation/flags", httpx.Empty(moderation.ListFlags))
	r.auth("POST /moderation/flag-status", httpx.Body(moderation.SetFlagStatus))
	r.staff("POST /admin/bulk-set-active", httpx.Body(admin.BulkSetActive))
	r.staff("POST /admin/accept-partners", httpx.Body(admin.AcceptPartners))
	r.staff("POST /admin/set-monthly-price", httpx.Body(admin.SetMonthlyPrice))
	r.auth("GET /admin/monthly-price", httpx.Query(admin.GetMonthlyPrice))
	r.staff("POST /admin/promo-half", httpx.Body(admin.SetPromoHalf))
	r.auth("GET /admin/invoiced-ids", httpx.Query(admin.InvoicedPartnerIDs))
	r.staff("POST /admin/set-suspended", httpx.Body(admin.SetSuspended))
	r.auth("GET /admin/suspended-ids", httpx.Query(admin.SuspendedPartnerIDs))
	r.staff("POST /admin/bulk-delete", httpx.Body(admin.BulkDelete))
	r.auth("GET /admin/archived", httpx.Empty(admin.ListArchived))
	r.staff("POST /admin/reinstate", httpx.Body(admin.Reinstate))
	r.staff("POST /admin/purge", httpx.Body(admin.PurgeArchived))

	// Real Estate & Rentals (isolated category)
	r.auth("POST /estate/agency", httpx.Body(estate.CreateAgency))
	r.auth("PUT /estate/agency", httpx.Body(estate.UpdateAgency))
	r.auth("GET /estate/agencies", httpx.Empty(estate.ListAgencies))
	r.auth("GET /estate/agency/get", httpx.Query(estate.GetAgency))
	r.auth("POST /estate/agency/active", httpx.Body(estate.SetAgencyActive))
	r.auth("DELETE /estate/agency", httpx.Body(estate.DeleteAgency))
	r.auth("POST /estate/agent", httpx.Body(estate.CreateAgent))
	r.auth("PUT /estate/agent", httpx.Body(estate.UpdateAgent))
	r.auth("GET /estate/agents", httpx.Query(estate.ListAgents))
	r.auth("GET /estate/agents/all", httpx.Empty(estate.ListAllAgents))
	r.auth("POST /charity/set", httpx.Body(charity.Set))
	r.auth("GET /charity/get", httpx.Query(charity.Get))
	r.auth("GET /charity/by-province", httpx.Query(charity.ByProvince))
	r.auth("POST /estate/agent/active", httpx.Body(estate.SetAgentActive))
	r.auth("DELETE /estate/agent", httpx.Body(estate.DeleteAgent))
	r.auth("GET /estate/owner/profile", httpx.Empty(estate.OwnerProfile))
	r.auth("PUT /estate/owner/agency", httpx.Body(estate.OwnerUpdateAgency))
	r.auth("PUT /estate/owner/agent", httpx.Body(estate.OwnerUpdateAgent))
	r.auth("GET /estate/owner/properties", httpx.Empty(estate.OwnerListProperties))
	r.auth("POST /estate/owner/property", httpx.Body(estate.OwnerCreateProperty))
	r.auth("PUT /estate/owner/property", httpx.Body(estate.OwnerUpdateProperty))
	r.auth("DELETE /estate/owner/property", httpx.Body(estate.OwnerDeleteProperty))
	r.auth("POST /estate/property", httpx.Body(estate.CreateProperty))
	r.auth("PUT /estate/property", httpx.Body(estate.UpdateProperty))
	r.auth("GET /estate/properties", httpx.Query(estate.ListProperties))
	r.auth("POST /estate/property/active", httpx.Body(estate.SetPropertyActive))
	r.auth("DELETE /estate/property", httpx.Body(estate.DeleteProperty))
	// Estate CSV import/export (agencies, agents, properties)
	r.auth("GET /estate/agency/template", httpx.Empty(estate.AgencyTemplate))
	r.auth("GET /estate/agency/export", httpx.Empty(estate.ExportAgencies))
	r.auth("POST /estate/agency/import", httpx.Body(estate.ImportAgencies))
	r.auth("GET /estate/agent/template", httpx.Empty(estate.AgentTemplate))
	r.auth("GET /estate/agent/export", httpx.Empty(estate.ExportAgents))
	r.auth("POST /estate/agent/import", httpx.Body(estate.ImportAgents))
	r.auth("GET /estate/property/template", httpx.Empty(estate.PropertyTemplate))
	r.auth("GET /estate/property/export", httpx.Empty(estate.ExportProperties))
	r.auth("POST /estate/property/import", httpx.Body(estate.ImportProperties))
	r.public("GET /estate/public/agencies", httpx.Empty(estate.PublicAgencies))
	r.public("GET /estate/public/agents", httpx.Empty(estate.PublicAgents))
	r.public("GET /estate/public/properties", httpx.Empty(estate.PublicProperties))
	r.public("GET /estate/public/agency", httpx.Query(estate.PublicAgency))
	r.public("GET /estate/public/agent", httpx.Query(estate.PublicAgent))
	r.public("GET /estate/public/property", httpx.Query(estate.PublicProperty))

	// Public partner view (poster QR → /view, no sign-in). Resolve a scanned
	// profile code to its partner, then fetch that partner's public profile.
	r.public("GET /public/resolve", httpx.Query(publicview.Resolve))
	r.public("GET /public/restaurant", httpx.Query(restaurant.Get))
	r.public("GET /public/service", httpx.Query(service.Get))
	r.public("GET /public/attraction", httpx.Query(attraction.Get))
	r.public("GET /public/retail", httpx.Query(retail.Get))
	r.public("GET /public/nonprofit", httpx.Query(nonprofit.Get))
	r.public("GET /public/marketsevents", httpx.Query(marketsevents.Get))
	r.public("GET /public/accommodation", httpx.Query(accommodation.Get))
	r.auth("GET /analytics/rep-activity", httpx.Empty(analytics.RepActivityReport))
	r.auth("GET /analytics/reps", httpx.Empty(analytics.RepsAnalytics))
	r.auth("GET /analytics/business", httpx.Empty(analytics.BusinessMetrics))
	r.auth("GET /analytics/loyalty", httpx.Empty(analytics.LoyaltyStamps))
	r.auth("GET /analytics/events", httpx.Empty(analytics.EventsSummary))
	r.auth("GET /analytics/category-clicks", httpx.Empty(analytics.CategoryClicks))
	r.auth("GET /analytics/listing-views", httpx.Query(analytics.ListingViews))
	r.auth("GET /analytics/locals", httpx.Empty(analytics.LocalsList))
	r.auth("GET /analytics/locals/logins", httpx.Query(analytics.LocalLoginTotals))
	r.auth("GET /analytics/locals/signins", httpx.Query(analytics.LocalSignins))
	r.auth("GET /analytics/holiday-guests", httpx.Empty(analytics.HolidayGuestsList))
	r.auth("GET /analytics/holiday-guests/logins", httpx.Query(analytics.HolidayGuestLoginTotals))
	r.auth("GET /analytics/holiday-guests/signins", httpx.Query(analytics.HolidayGuestSignins))
	r.auth("GET /analytics/partners", httpx.Empty(analytics.PartnersList))
	r.auth("GET /analytics/partners/logins", httpx.Query(analytics.PartnerLoginTotals))
	r.auth("GET /analytics/partners/signins", httpx.Query(analytics.PartnerSignins))
	r.auth("GET /analytics/overall", httpx.Empty(analytics.OverallSummary))
	r.auth("GET /analytics/overall/logins", httpx.Query(analytics.OverallLoginTotals))
	r.auth("GET /analytics/overall/signins", httpx.Query(analytics.OverallSignins))
	r.auth("GET /analytics/alerts", httpx.Empty(analytics.AlertsReport))
	r.auth("GET /analytics/superadmins", httpx.Empty(analytics.SuperAdminsList))
	r.auth("GET /analytics/superadmins/logins", httpx.Query(analytics.SuperAdminLoginTotals))
	r.auth("GET /analytics/superadmins/signins", httpx.Query(analytics.SuperAdminSignins))

	// ---- Web Push notifications -------------------------------------------
	r.public("GET /push/vapid-public", httpx.Empty(push.VapidPublicKey))
	r.auth("POST /push/subscribe", httpx.Body(push.Subscribe))
	r.auth("POST /push/send", httpx.Body(push.Send))
	r.public("GET /notifications/recent", httpx.Query(push.RecentNotifications))
	r.public("GET /public/seo/listings", httpx.Empty(seo.Listings))
	r.public("POST /councillor/register", httpx.Body(push.CouncillorRegister))
	r.public("POST /councillor/me", httpx.Body(push.CouncillorMe))
	r.public("POST /councillor/alert", httpx.Body(push.CouncillorAlert))
	r.auth("GET /admin/councillors", httpx.Empty(push.ListCouncillors))
	r.auth("POST /admin/councillors/approve", httpx.Body(push.ApproveCouncillor))
	r.auth("POST /admin/councillors/status", httpx.Body(push.SetCouncillorStatus))
	r.auth("POST /admin/councillors/delete", httpx.Body(push.DeleteCouncillor))
	r.auth("POST /notifications/opened", httpx.Empty(push.NotificationOpened))
	r.auth("POST /notifications/seen", httpx.Body(push.NotificationSeen))
	r.auth("POST /admin/notifications/delete", httpx.Body(push.DeleteNotification))

	// ---- Accommodation (auth) ----------------------------------------------
	r.auth("GET /accommodation", httpx.Query(accommodation.List))
	r.auth("GET /accommodation/nearby-locals", httpx.Query(accommodation.ListNearbyForLocals))
	r.auth("GET /accommodation/get", httpx.Query(accommodation.Get))
	r.auth("POST /accommodation", httpx.Body(accommodation.Create))
	r.auth("PUT /accommodation", httpx.Body(accommodation.Update))
	r.auth("POST /accommodation/access-code/regenerate", httpx.Body(accommodation.RegenerateAccessCode))
	r.auth("POST /onboarding/extract", httpx.Body(onboardingextract.Extract))
	r.auth("GET /suggestions/nearby", httpx.Query(suggestions.Nearby))
	r.auth("GET /suggestions", httpx.Query(suggestions.Get))
	r.auth("POST /suggestions/save", httpx.Body(suggestions.Save))
	r.auth("GET /emergency/contacts", httpx.Query(emergency.Contacts))
	r.auth("DELETE /accommodation", httpx.Body(accommodation.DeleteAccommodation))
	r.auth("GET /accommodation/template", httpx.Empty(accommodation.Template))
	r.auth("GET /accommodation/export", httpx.Empty(accommodation.ExportAccommodations))
	r.auth("POST /accommodation/import", httpx.Body(accommodation.ImportAccommodations))

	// ---- Restaurant (auth) -------------------------------------------------
	r.auth("GET /restaurant", httpx.Query(restaurant.List))
	r.auth("GET /restaurant/by-municipality", httpx.Query(restaurant.ListByMunicipality))
	r.auth("GET /restaurant/nearby", httpx.Query(restaurant.ListNearby))
	r.auth("GET /restaurant/get", httpx.Query(restaurant.Get))
	r.staff("POST /restaurant", httpx.Body(restaurant.Create))
	r.auth("PUT /restaurant", httpx.Body(restaurant.Update))
	r.staff("DELETE /restaurant", httpx.Body(restaurant.DeleteRestaurant))
	r.auth("GET /restaurant/partner-code", httpx.Query(restaurant.GetPartnerCode))
	r.staff("POST /restaurant/partner-code/regenerate", httpx.Body(restaurant.RegeneratePartnerCode))
	r.staff("POST /restaurant/partner-code/toggle", httpx.Body(restaurant.TogglePartnerCode))
	r.auth("GET /restaurant/template", httpx.Empty(restaurant.Template))
	r.auth("GET /restaurant/export", httpx.Empty(restaurant.ExportRestaurants))
	r.staff("POST /restaurant/import", httpx.Body(restaurant.ImportRestaurants))

	// ---- Service (auth) ----------------------------------------------------
	r.auth("GET /service", httpx.Query(service.List))
	r.auth("GET /service/by-municipality", httpx.Query(service.ListByMunicipality))
	r.auth("GET /service/nearby", httpx.Query(service.ListNearby))
	r.auth("GET /service/get", httpx.Query(service.Get))
	r.staff("POST /service", httpx.Body(service.Create))
	r.auth("PUT /service", httpx.Body(service.Update))
	r.staff("DELETE /service", httpx.Body(service.DeleteService))
	r.auth("GET /service/partner-code", httpx.Query(service.GetPartnerCode))
	r.staff("POST /service/partner-code/regenerate", httpx.Body(service.RegeneratePartnerCode))
	r.staff("POST /service/partner-code/toggle", httpx.Body(service.TogglePartnerCode))
	r.auth("GET /service/template", httpx.Empty(service.Template))
	r.auth("GET /service/export", httpx.Empty(service.ExportServices))
	r.staff("POST /service/import", httpx.Body(service.ImportServices))

	// Retail (independent category)
	r.auth("GET /retail", httpx.Query(retail.List))
	r.auth("GET /retail/by-municipality", httpx.Query(retail.ListByMunicipality))
	r.auth("GET /retail/nearby", httpx.Query(retail.ListNearby))
	r.auth("GET /retail/get", httpx.Query(retail.Get))
	r.staff("POST /retail", httpx.Body(retail.Create))
	r.auth("PUT /retail", httpx.Body(retail.Update))
	r.staff("DELETE /retail", httpx.Body(retail.DeleteService))
	r.auth("GET /retail/partner-code", httpx.Query(retail.GetPartnerCode))
	r.staff("POST /retail/partner-code/regenerate", httpx.Body(retail.RegeneratePartnerCode))
	r.staff("POST /retail/partner-code/toggle", httpx.Body(retail.TogglePartnerCode))
	r.auth("GET /retail/template", httpx.Empty(retail.Template))
	r.auth("GET /retail/export", httpx.Empty(retail.ExportServices))
	r.staff("POST /retail/import", httpx.Body(retail.ImportServices))

	// NPO / PBO (independent category)
	r.auth("GET /nonprofit", httpx.Query(nonprofit.List))
	r.auth("GET /nonprofit/by-municipality", httpx.Query(nonprofit.ListByMunicipality))
	r.auth("GET /nonprofit/nearby", httpx.Query(nonprofit.ListNearby))
	r.auth("GET /nonprofit/get", httpx.Query(nonprofit.Get))
	r.staff("POST /nonprofit", httpx.Body(nonprofit.Create))
	r.auth("PUT /nonprofit", httpx.Body(nonprofit.Update))
	r.staff("DELETE /nonprofit", httpx.Body(nonprofit.DeleteService))
	r.auth("GET /nonprofit/partner-code", httpx.Query(nonprofit.GetPartnerCode))
	r.staff("POST /nonprofit/partner-code/regenerate", httpx.Body(nonprofit.RegeneratePartnerCode))
	r.staff("POST /nonprofit/partner-code/toggle", httpx.Body(nonprofit.TogglePartnerCode))
	r.auth("GET /nonprofit/template", httpx.Empty(nonprofit.Template))
	r.auth("GET /nonprofit/export", httpx.Empty(nonprofit.ExportServices))
	r.staff("POST /nonprofit/import", httpx.Body(nonprofit.ImportServices))
	r.auth("GET /marketsevents", httpx.Query(marketsevents.List))
	r.auth("GET /marketsevents/by-municipality", httpx.Query(marketsevents.ListByMunicipality))
	r.auth("GET /marketsevents/nearby", httpx.Query(marketsevents.ListNearby))
	r.auth("GET /marketsevents/get", httpx.Query(marketsevents.Get))
	r.staff("POST /marketsevents", httpx.Body(marketsevents.Create))
	r.auth("PUT /marketsevents", httpx.Body(marketsevents.Update))
	r.staff("DELETE /marketsevents", httpx.Body(marketsevents.DeleteService))
	r.auth("GET /marketsevents/partner-code", httpx.Query(marketsevents.GetPartnerCode))
	r.staff("POST /marketsevents/partner-code/regenerate", httpx.Body(marketsevents.RegeneratePartnerCode))
	r.staff("POST /marketsevents/partner-code/toggle", httpx.Body(marketsevents.TogglePartnerCode))
	r.auth("GET /marketsevents/template", httpx.Empty(marketsevents.Template))
	r.auth("GET /marketsevents/export", httpx.Empty(marketsevents.ExportServices))
	r.staff("POST /marketsevents/import", httpx.Body(marketsevents.ImportServices))

	// ---- Attraction (auth) -------------------------------------------------
	r.auth("GET /attraction", httpx.Query(attraction.List))
	r.auth("GET /attraction/by-municipality", httpx.Query(attraction.ListByMunicipality))
	r.auth("GET /attraction/nearby", httpx.Query(attraction.ListNearby))
	r.auth("GET /attraction/get", httpx.Query(attraction.Get))
	r.staff("POST /attraction", httpx.Body(attraction.Create))
	r.auth("PUT /attraction", httpx.Body(attraction.Update))
	r.staff("DELETE /attraction", httpx.Body(attraction.DeleteAttraction))
	r.auth("GET /attraction/partner-code", httpx.Query(attraction.GetPartnerCode))
	r.staff("POST /attraction/partner-code/regenerate", httpx.Body(attraction.RegeneratePartnerCode))
	r.staff("POST /attraction/partner-code/toggle", httpx.Body(attraction.TogglePartnerCode))
	r.auth("GET /attraction/template", httpx.Empty(attraction.Template))
	r.auth("GET /attraction/export", httpx.Empty(attraction.ExportAttractions))
	r.staff("POST /attraction/import", httpx.Body(attraction.ImportAttractions))

	// ---- Booking (auth) ----------------------------------------------------
	r.auth("POST /booking", httpx.Body(booking.Create))
	r.auth("GET /booking/mine", httpx.Query(booking.Mine))
	r.auth("GET /booking/for-partner", httpx.Query(booking.ForPartner))
	r.auth("POST /booking/cancel", httpx.Body(booking.Cancel))
	r.auth("POST /preorder", httpx.Body(preorder.Submit))

	// ---- Billing / subscriptions (auth; SuperAdmin-gated in-handler) --------
	r.auth("POST /partner/resend-welcome", httpx.Body(billing.ResendWelcome))
	r.auth("GET /billing/subscriptions", httpx.Empty(billing.ListSubscriptions))
	r.auth("GET /billing/invoices", httpx.Empty(billing.ListInvoices))
	r.auth("GET /billing/commissions", httpx.Empty(billing.ListCommissions))
	r.auth("GET /billing/statement", httpx.Query(billing.MonthlyStatements))
	r.auth("POST /billing/statement/mark-paid", httpx.Body(billing.MarkPeriodPaid))
	r.auth("POST /billing/commission/set-paid", httpx.Body(billing.SetCommissionPaid))
	r.auth("POST /billing/statement/email", httpx.Body(billing.EmailStatements))
	r.auth("POST /billing/subscription/status", httpx.Body(billing.SetSubscriptionStatus))
	r.auth("GET /billing/invoice-settings", httpx.Empty(billing.GetInvoiceSettings))
	r.auth("POST /billing/invoice-settings", httpx.Body(billing.SetInvoiceSettings))
	r.auth("GET /billing/invoice-preview", httpx.Empty(billing.InvoicePreview))
	r.auth("GET /billing/email-log", httpx.Empty(billing.EmailLog))
	r.auth("POST /billing/invoice/resend", httpx.Body(billing.ResendInvoice))
	r.auth("POST /billing/invoice/reissue", httpx.Body(billing.ReissueInvoice))
	r.auth("POST /billing/invoice/copy", httpx.Body(billing.SendInvoiceCopy))
	r.auth("POST /billing/invoice/test-send", httpx.Body(billing.SendTestInvoice))
	r.auth("GET /billing/reminders", httpx.Empty(billing.ListPaymentReminders))
	r.auth("POST /billing/reminders/send", httpx.Body(billing.SendPaymentReminders))
	r.auth("GET /billing/next-run-paid", httpx.Empty(billing.NextRunPaid))
	r.auth("POST /billing/next-run/set-paid", httpx.Body(billing.SetNextRunPaid))

	// ---- Accountant portal (Accountant or SuperAdmin) ----------------------
	r.auth("GET /accounts/invoices", httpx.Empty(billing.AccountsInvoices))
	r.auth("GET /accounts/summary", httpx.Empty(billing.AccountsSummaryReport))
	r.auth("POST /accounts/invoice-status", httpx.Body(billing.SetInvoiceStatus))
	r.auth("GET /accounts/commissions", httpx.Empty(billing.AccountsCommissions))
	r.auth("GET /accounts/bookings", httpx.Empty(billing.AccountsBookings))
	// Public, token-signed invoice PDF link (opened from WhatsApp) — no session.
	r.public("GET /billing/invoice/pdf", invoicePDFPublicHandler())
	// Scheduler-triggered monthly billing run — token-protected, not user auth.
	mux.Handle("POST /billing/run", billingRunHandler())
	// Scheduler-triggered monthly rep-invoice run (the 5th) — same shared token.
	mux.Handle("POST /rep-invoice/run", repInvoiceRunHandler())

	// ---- Edit code (partner self-service profile editing) ------------------
	r.auth("GET /edit-code", httpx.Query(editcode.Get))
	r.auth("POST /edit-code/regenerate", httpx.Body(editcode.Regenerate))
	r.auth("POST /edit-code/verify", httpx.Body(editcode.Verify))

	// ---- Storage (mixed) ---------------------------------------------------
	r.auth("POST /storage/upload", httpx.Body(storage.Upload))
	r.public("GET /storage/logo", httpx.Empty(storage.GetLogo))
	r.auth("POST /storage/logo", httpx.Body(storage.SetLogo))
	r.public("GET /storage/profile-settings", httpx.Empty(storage.GetProfileSettings))
	r.auth("PUT /storage/profile-settings", httpx.Body(storage.SetProfileSettings))

	// ---- Stats (auth) ------------------------------------------------------
	r.auth("GET /stats", httpx.Empty(stats.Get))

	// ---- Rating (auth) ------------------------------------------------------
	r.auth("POST /rating/submit", httpx.Body(rating.SubmitRating))
	r.auth("POST /rating/summaries", httpx.Body(rating.ListSummaries))

	// ---- Discount redemptions (guest starts, restaurant scans to redeem) ---
	r.auth("POST /redemption/start", httpx.Body(redemption.Start))
	r.auth("POST /redemption/redeem", httpx.Body(redemption.Redeem))

	// ---- Loyalty stamp cards ------------------------------------------------
	// Partner configures + stamps + redeems (ownership enforced in-handler);
	// customers read their own cards by mobile number.
	r.auth("POST /loyalty/program/get", httpx.Body(loyalty.GetProgram))
	r.auth("POST /loyalty/program/set", httpx.Body(loyalty.SetProgram))
	r.auth("POST /loyalty/lookup", httpx.Body(loyalty.LookupCard))
	r.auth("POST /loyalty/stamp", httpx.Body(loyalty.AddStamp))
	r.auth("POST /loyalty/redeem", httpx.Body(loyalty.RedeemReward))
	r.auth("POST /loyalty/my-cards", httpx.Body(loyalty.MyCards))
	r.auth("POST /loyalty/brand-color/set", httpx.Body(loyalty.SetBrandColor))

	// ---- Not found -----------------------------------------------------------
	// Go's default 404 for an unmatched pattern is plain text, not the
	// {"code","message"} JSON shape every other endpoint returns. Registering
	// "/" as a catch-all doesn't shadow the specific routes above — Go 1.22's
	// ServeMux always prefers the most specific matching pattern.
	mux.HandleFunc("/", func(w http.ResponseWriter, req *http.Request) {
		writeErr(w, &errs.Error{Code: errs.NotFound, Message: "no such route: " + req.Method + " " + req.URL.Path})
	})

	addr := ":" + port()
	handler := withCORS(mux)

	srv := &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
	}

	log.Printf("listening on %s", addr)
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("server error: %v", err)
	}
}

// router registers handlers, optionally behind the bearer-token check.
type router struct {
	mux      *http.ServeMux
	lim      *ratelimit.Limiter // per-token limit for authenticated routes
	loginLim *ratelimit.Limiter // per-IP limit for public login routes
}

func (r router) public(pattern string, h http.HandlerFunc) {
	r.mux.Handle(pattern, h)
}

func (r router) auth(pattern string, h http.HandlerFunc) {
	r.mux.Handle(pattern, requireAuth(r.lim, h))
}

// staff registers an authenticated route that additionally requires an internal
// role (SuperAdmin / Admin / Rep). A Guest or Partner session — including one
// obtained by scanning a partner QR — is rejected, so create/delete/bulk
// endpoints can never be driven from a public login.
func (r router) staff(pattern string, h http.HandlerFunc) {
	r.mux.Handle(pattern, requireAuth(r.lim, requireStaff(h)))
}

// login registers a PUBLIC auth endpoint behind a per-IP rate limit. These are
// the login routes themselves, so there is no bearer token to key on — the
// limit is keyed on the caller's IP to slow brute-forcing of access/edit codes.
func (r router) login(pattern string, h http.HandlerFunc) {
	r.mux.Handle(pattern, limitByIP(r.loginLim, h))
}

// limitByIP rejects a request with HTTP 429 once the caller's IP exceeds the
// limiter's rate. Applied to the public login routes.
func limitByIP(lim *ratelimit.Limiter, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		if lim != nil && !lim.Allow(clientIP(req)) {
			w.Header().Set("Retry-After", "60")
			writeErr(w, &errs.Error{Code: errs.ResourceExhausted, Message: "too many attempts, please wait and try again"})
			return
		}
		next(w, req)
	}
}

// clientIP extracts the caller's real IP, honouring Fly.io's proxy. Fly sets
// Fly-Client-IP to the true client address; X-Forwarded-For (first entry) is
// the fallback; RemoteAddr is the last resort for direct/local requests.
func clientIP(req *http.Request) string {
	if ip := req.Header.Get("Fly-Client-IP"); ip != "" {
		return ip
	}
	if xff := req.Header.Get("X-Forwarded-For"); xff != "" {
		if i := strings.IndexByte(xff, ','); i >= 0 {
			return strings.TrimSpace(xff[:i])
		}
		return strings.TrimSpace(xff)
	}
	if host, _, err := net.SplitHostPort(req.RemoteAddr); err == nil {
		return host
	}
	return req.RemoteAddr
}

// requireAuth rejects requests without a valid bearer token, matching the
// gate Encore's `auth` tag used to apply. It also applies a per-token rate
// limit: a normal guest/admin session never approaches the threshold, but an
// automated client trying to iterate many areas/coordinates to bulk-pull the
// directory hits it and receives HTTP 429. Keyed on the bearer token so the
// limit scopes to a single login session.
func requireAuth(lim *ratelimit.Limiter, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		token := req.Header.Get("Authorization")
		data, err := auth.Validate(req.Context(), token)
		if err != nil {
			writeErr(w, err)
			return
		}
		if lim != nil && !lim.Allow(token) {
			w.Header().Set("Retry-After", "60")
			writeErr(w, &errs.Error{Code: errs.ResourceExhausted, Message: "rate limit exceeded, please slow down"})
			return
		}
		next(w, req.WithContext(auth.WithData(req.Context(), data)))
	}
}

// requireStaff wraps an already-authenticated handler and rejects any caller
// that is not an internal role (SuperAdmin / Admin / Rep). Runs after
// requireAuth, so the auth data is already on the context.
func requireStaff(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		if !auth.IsPrivileged(req.Context()) {
			writeErr(w, &errs.Error{Code: errs.PermissionDenied, Message: "staff access required"})
			return
		}
		next(w, req)
	}
}

// allowedOrigins is the fixed list of websites permitted to call this API
// from a browser. Add a new one here (and redeploy) whenever a new domain
// needs access — e.g. a staging site, or a different local dev port.
var allowedOrigins = map[string]bool{
	"https://aroundyou.co.za":     true,
	"https://www.aroundyou.co.za": true,
	"http://localhost:3000":       true, // local frontend dev server

	// No *.vercel.app origin is listed on purpose. The site is only ever used
	// via the aroundyou.co.za custom domain, so Vercel's per-deployment
	// preview URLs (which carry a random ID that changes on every redeploy)
	// would be dead weight here. If a preview URL is ever needed, add the
	// project's STABLE domain from Vercel → Settings → Domains — the plain
	// <project-name>.vercel.app one, not a URL containing a random suffix.
}

// withCORS allows the separately-hosted frontend to call the API from the
// browser, including preflight OPTIONS requests. Encore applied CORS
// automatically; here it is explicit. Only origins in allowedOrigins get a
// yes — any other website's browser JS calling this API will be blocked by
// the browser itself, since no Access-Control-Allow-Origin header is sent
// back for it.
func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		origin := req.Header.Get("Origin")
		h := w.Header()
		h.Set("Vary", "Origin")

		if allowedOrigins[origin] {
			h.Set("Access-Control-Allow-Origin", origin)
			h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
			h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Supabase-Token")
			h.Set("Access-Control-Allow-Credentials", "true")
		}

		if req.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, req)
	})
}

func writeErr(w http.ResponseWriter, err error) {
	e, ok := err.(*errs.Error)
	if !ok {
		e = &errs.Error{Code: errs.Internal, Message: err.Error()}
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(errs.HTTPStatus(e.Code))
	_ = json.NewEncoder(w).Encode(map[string]string{
		"code":    errs.CodeString(e.Code),
		"message": e.Message,
	})
}

// invoicePDFPublicHandler serves a single invoice as a PDF over a public,
// token-signed link (no user session). The token ties the link to one invoice
// id, so links cannot be enumerated. Opened by the partner from the WhatsApp
// message the billing team sends.
func invoicePDFPublicHandler() http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		id, err := strconv.ParseInt(req.URL.Query().Get("id"), 10, 64)
		if err != nil || id <= 0 || !billing.VerifyInvoicePDFToken(id, req.URL.Query().Get("token")) {
			http.Error(w, "invalid or expired invoice link", http.StatusForbidden)
			return
		}
		pdf, name, err := billing.InvoicePDFByID(req.Context(), id)
		if err != nil {
			http.Error(w, "invoice not found", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "application/pdf")
		w.Header().Set("Content-Disposition", "inline; filename=\""+name+"\"")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(pdf)
	}
}

// billingRunHandler triggers the monthly billing run. A scheduler (e.g. a
// GitHub Actions cron) calls it, so there is no user session — instead it
// requires a shared secret in the X-Billing-Token header matched against the
// BILLING_RUN_TOKEN env var. If that var is unset the endpoint is closed.
func billingRunHandler() http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		token := os.Getenv("BILLING_RUN_TOKEN")
		if token == "" || req.Header.Get("X-Billing-Token") != token {
			writeErr(w, &errs.Error{Code: errs.Unauthenticated, Message: "invalid or missing billing token"})
			return
		}
		n, err := billing.RunMonthlyBilling(req.Context())
		if err != nil {
			writeErr(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(map[string]int{"invoicesIssued": n})
	}
}

// repInvoiceRunHandler triggers the monthly rep-invoice run (auto-sends each
// active rep's commission invoice to Accounts). A scheduler calls it on the
// 5th; it shares the BILLING_RUN_TOKEN secret via the X-Billing-Token header.
func repInvoiceRunHandler() http.HandlerFunc {
	return func(w http.ResponseWriter, req *http.Request) {
		token := os.Getenv("BILLING_RUN_TOKEN")
		if token == "" || req.Header.Get("X-Billing-Token") != token {
			writeErr(w, &errs.Error{Code: errs.Unauthenticated, Message: "invalid or missing billing token"})
			return
		}
		n, err := repinvoice.RunMonthlyRepInvoices(req.Context())
		if err != nil {
			writeErr(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(map[string]int{"repInvoicesSent": n})
	}
}

func port() string {
	if p := os.Getenv("PORT"); p != "" {
		return p
	}
	return "4000"
}

// rateLimitPerMin is the per-token request ceiling per minute, overridable via
// the RATE_LIMIT_PER_MIN env var. The default (180 = 3/sec sustained, with a
// matching burst) sits far above real usage — a dashboard load fires only a
// handful of parallel calls — so legitimate users never hit it.
func rateLimitPerMin() int {
	if v := os.Getenv("RATE_LIMIT_PER_MIN"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return n
		}
	}
	return 180
}

// loginRateLimitPerMin is the per-IP login-attempt ceiling per minute,
// overridable via LOGIN_RATE_LIMIT_PER_MIN. The default (30) is generous for
// real users — including several guests sharing one accommodation's Wi-Fi/NAT
// IP — while still capping the volume any single IP can throw at the login
// routes. Combined with the high entropy of a 12-char code, this makes
// brute-forcing infeasible.
func loginRateLimitPerMin() int {
	if v := os.Getenv("LOGIN_RATE_LIMIT_PER_MIN"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return n
		}
	}
	return 30
}
