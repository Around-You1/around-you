package restaurant

import (
	"context"
	"encoding/csv"
	"errors"
	"log"
	"strconv"
	"strings"

	"backend_encore/app/auth"
	"backend_encore/internal/appdb"
	"backend_encore/internal/billing"
	"backend_encore/internal/dedupe"
	"backend_encore/internal/demovis"
	"backend_encore/internal/errs"
	"backend_encore/internal/moderation"
	"backend_encore/store"
)

var restaurants = store.NewRestaurantStore()

// publicize strips sensitive fields (see appdb.Restaurant.StripSensitive) unless
// the caller is an internal role. Applied to every guest-reachable read so a
// scraped guest token only ever receives display fields.
func publicize(ctx context.Context, items []appdb.Restaurant) []appdb.Restaurant {
	// Demo guests (Test Guesthouse) are limited to the fixed demo partners.
	if demovis.IsRestrictedGuest(ctx) {
		kept := make([]appdb.Restaurant, 0, len(items))
		for _, it := range items {
			if appdb.DemoGuestAllowsPartner(it.ProfileReferenceCode) {
				kept = append(kept, it)
			}
		}
		items = kept
	}
	// "We support <org>" badge: resolve each partner's Team Leader organisation
	// from its onboarding rep (public display field, survives StripSensitive).
	{
		codes := make([]string, 0, len(items))
		for i := range items {
			codes = append(codes, items[i].OfficialRepCode)
		}
		orgs := appdb.SupportOrgNamesForReps(ctx, codes)
		for i := range items {
			items[i].SupportOrgName = orgs[strings.ToLower(strings.TrimSpace(items[i].OfficialRepCode))]
		}
	}
	if auth.IsPrivileged(ctx) {
		return items
	}
	ids := make([]int64, len(items))
	for i := range items {
		ids[i] = items[i].ID
	}
	susp := appdb.SuspendedIDs(ctx, "restaurants", ids)
	for i := range items {
		items[i].StripSensitive()
		if susp[items[i].ID] {
			items[i].ContactNumber = ""
			items[i].Address = ""
			items[i].Latitude = nil
			items[i].Longitude = nil
		}
	}
	return items
}

//encore:api auth method=GET path=/restaurant
func List(ctx context.Context, req *ListRequest) (*ListResponse, error) {
	items, err := restaurants.List(ctx, req.SortBy, req.SortOrder)
	if err != nil {
		return nil, err
	}
	return &ListResponse{Restaurants: publicize(ctx, items)}, nil
}

//encore:api auth method=GET path=/restaurant/by-municipality
func ListByMunicipality(ctx context.Context, req *ListByMunicipalityRequest) (*ListResponse, error) {
	// A demo (Test Guesthouse) guest sees only the demo partners, ignoring area.
	if demovis.IsRestrictedGuest(ctx) {
		return List(ctx, &ListRequest{})
	}
	items, err := restaurants.ListByMunicipality(ctx, req.Area)
	if err != nil {
		return nil, err
	}
	return &ListResponse{Restaurants: publicize(ctx, items)}, nil
}

//encore:api auth method=GET path=/restaurant/nearby
func ListNearby(ctx context.Context, req *ListNearbyRequest) (*ListResponse, error) {
	// A demo (Test Guesthouse) guest sees only the demo partners, ignoring distance.
	if demovis.IsRestrictedGuest(ctx) {
		return List(ctx, &ListRequest{})
	}
	all, err := restaurants.ListNearby(ctx)
	if err != nil {
		return nil, err
	}
	// Resolve the point to search FROM: real GPS when supplied, else the centre
	// of the searcher's postal code (a Local Guest gives only a postal code).
	searchLat, searchLng, haveSearch := appdb.SearcherCoords(req.Latitude, req.Longitude, req.PostalCode)
	wantPostal := strings.ToLower(strings.TrimSpace(req.PostalCode))
	radius := req.RadiusKm
	if radius <= 0 {
		radius = 50
	}
	out := make([]appdb.Restaurant, 0, len(all))
	for _, r := range all {
		// Every partner is matched by real distance. A fixed partner uses its own
		// coordinates; a mobile or un-geocoded partner is placed at the centre of
		// its postal code. Exact postal code is kept as a safety net for codes not
		// yet in the centroid table.
		if appdb.WithinRadius(searchLat, searchLng, haveSearch, r.Latitude, r.Longitude, r.PostalCode, wantPostal, radius) {
			out = append(out, r)
		}
	}
	return &ListResponse{Restaurants: publicize(ctx, out)}, nil
}

//encore:api auth method=GET path=/restaurant/get
func Get(ctx context.Context, req *GetRequest) (*appdb.Restaurant, error) {
	r, err := restaurants.Get(ctx, req.ID)
	if err != nil {
		if errors.Is(err, store.ErrRestaurantNotFound) {
			return nil, &errs.Error{Code: errs.NotFound, Message: "restaurant not found"}
		}
		return nil, err
	}
	r.SupportOrgName = appdb.SupportOrgNameForRep(ctx, r.OfficialRepCode)
	if !auth.IsPrivileged(ctx) {
		r.StripSensitive()
	}
	return r, nil
}

//encore:api auth method=POST path=/restaurant
// effectiveBillingType resolves a restaurant's billing tier. An explicit admin
// choice ("Restaurant" = R300 or "Takeaway" = R150) wins; when none was sent we
// fall back to the legacy rule (the "Restaurant" offering tag means R300) so
// rep-onboarded and imported restaurants keep correct pricing.
func effectiveBillingType(choice string, restaurantType []string) string {
	switch strings.TrimSpace(choice) {
	case "Restaurant":
		return "Restaurant"
	case "Takeaway":
		return "Takeaway"
	}
	for _, t := range restaurantType {
		if t == "Restaurant" {
			return "Restaurant"
		}
	}
	return "Takeaway"
}

func Create(ctx context.Context, req *CreateRequest) (*appdb.Restaurant, error) {
	if strings.TrimSpace(req.Name) == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "name is required"}
	}
	if err := moderation.BlockError(
		moderation.NamedField{Name: "name", Value: req.Name},
		moderation.NamedField{Name: "description", Value: req.Description},
		moderation.NamedField{Name: "discountOffered", Value: req.DiscountOffered},
	); err != nil {
		return nil, err
	}
	// Enabling table bookings OR pre-orders auto-registers the restaurant as a
	// Booking partner: Tier 2, shown to Both, R300/month base. The accounting
	// differs (R10/cover for table bookings, 1% for pre-orders) but the plan is
	// the same single Booking subscription.
	if req.OffersBookings {
		// Table-booking partner: shown to Both, R300 Booking plan.
		req.AccessLevel = "Booking"
		req.GuestType = "Both"
	} else if len(req.PreOrderItems) > 0 {
		// Pre-orders bill on the R300 Booking plan too, but the restaurant stays
		// a normal display listing: shown to its chosen audience (NOT forced to
		// Both) and with no table-booking button (it has no bookingItems).
		req.AccessLevel = "Booking"
	}
	in := &appdb.Restaurant{
		Name:                   req.Name,
		Address:                req.Address,
		AccountingAddress:      req.AccountingAddress,
		Latitude:               req.Latitude,
		Longitude:              req.Longitude,
		Country:                req.Country,
		Province:               req.Province,
		Area:                   req.Area,
		PostalCode:             req.PostalCode,
		ContactNumber:          req.ContactNumber,
		Description:            req.Description,
		TradingHours:           req.TradingHours,
		PublicHolidays:         req.PublicHolidays,
		ProfileReferenceCode:   appdb.RandomCode(12),
		CuisineTypes:           req.CuisineTypes,
		RestaurantType:         req.RestaurantType,
		BillingType:            effectiveBillingType(req.BillingType, req.RestaurantType),
		Atmosphere:             req.Atmosphere,
		Features:               req.Features,
		DietaryOptions:         req.DietaryOptions,
		ChefRecommendation:     req.ChefRecommendation,
		OffersBookings:         req.OffersBookings,
		MenuLink:               req.MenuLink,
		ServiceDineIn:          req.ServiceDineIn,
		ServiceTakeaway:        req.ServiceTakeaway,
		ServiceDelivery:        req.ServiceDelivery,
		DeliveryPrice:          req.DeliveryPrice,
		LittleExplorerApproved: req.LittleExplorerApproved,
		PaymentMethods: appdb.PaymentMethods{
			PaymentCard:       req.PaymentCard,
			PaymentCash:       req.PaymentCash,
			PaymentMobile:     req.PaymentMobile,
			PaymentGaap:       req.PaymentGaap,
			PaymentSnapScan:   req.PaymentSnapScan,
			PaymentYoco:       req.PaymentYoco,
			PaymentZapper:     req.PaymentZapper,
			PaymentEft:        req.PaymentEft,
			PaymentIkhokha:    req.PaymentIkhokha,
			PaymentGpay:       req.PaymentGpay,
			PaymentSamsungpay: req.PaymentSamsungpay,
			PaymentSassa:      req.PaymentSassa,
			PaymentApplepay:   req.PaymentApplepay,
		},
		WheelchairAccess:       req.WheelchairAccess,
		ParkingAvailability:    req.ParkingAvailability,
		WifiNetwork:            req.WifiNetwork,
		WifiPassword:           req.WifiPassword,
		DiscountOffered:        req.DiscountOffered,
		DiscountCode:           req.DiscountCode,
		LocalDiscountOffered:   req.LocalDiscountOffered,
		LocalDiscountCode:      req.LocalDiscountCode,
		DiscountEnabled:        req.DiscountEnabled,
		LocalDiscountEnabled:   req.LocalDiscountEnabled,
		WorksFromClientAddress: req.WorksFromClientAddress,
		BookingsEmail:          req.BookingsEmail,
		BookingsContactNumber:  req.BookingsContactNumber,
		Socials: appdb.Socials{
			SocialsWebsite:   req.SocialsWebsite,
			SocialsFacebook:  req.SocialsFacebook,
			SocialsInstagram: req.SocialsInstagram,
			SocialsTiktok:    req.SocialsTiktok,
			SocialsTwitter:   req.SocialsTwitter,
		},
		ImageUrl:      req.ImageUrl,
		ImageUrls:     req.ImageUrls,
		IsActive:      req.IsActive,
		BookingItems:  req.BookingItems,
		PreOrderItems: req.PreOrderItems,
		OfficialUse: appdb.OfficialUse{
			OfficialHoldingCompany: req.OfficialHoldingCompany,
			OfficialContactName:    req.OfficialContactName,
			OfficialContactNumber:  req.OfficialContactNumber,
			OfficialEmail:          req.OfficialEmail,
			OfficialRepCode:        req.OfficialRepCode,
			OfficialRepName:        req.OfficialRepName,
			CompanyRegNumber:       req.CompanyRegNumber,
			CompanyVatNumber:       req.CompanyVatNumber,
			GuestType:              req.GuestType,
			AccessLevel:            req.AccessLevel,
		},
		PartnerCode: appdb.PartnerCode{Code: appdb.RandomCode(12), Active: true},
	}
	created, err := restaurants.Create(ctx, in)
	if err != nil {
		return nil, err
	}
	// Create the billing subscription from the partner's tier/audience. Failure
	// here must not block onboarding — it is idempotent, so a later edit/re-save
	// will reconcile it; we log and continue.
	if subErr := billing.OnPartnerOnboarded(ctx, "restaurant", created.ID, created.AccessLevel, created.GuestType, created.OfficialRepCode); subErr != nil {
		log.Printf("restaurant %d created but subscription upsert failed: %v", created.ID, subErr)
	}
	moderation.ScanAndFlag(ctx, "partner_profile", "restaurant", created.ID, created.Name, auth.ActorLabel(ctx),
		moderation.NamedField{Name: "name", Value: created.Name},
		moderation.NamedField{Name: "description", Value: created.Description},
		moderation.NamedField{Name: "discountOffered", Value: created.DiscountOffered},
	)
	dedupe.CheckOnCreate(ctx, "restaurants", "contact_number", "restaurant", created.ID,
		created.Name, created.ContactNumber, created.Address, created.OfficialRepCode, auth.ActorLabel(ctx))
	return created, nil
}

//encore:api auth method=PUT path=/restaurant
func Update(ctx context.Context, req *UpdateRequest) (*appdb.Restaurant, error) {
	if err := moderation.BlockError(
		moderation.PtrField("name", req.Name),
		moderation.PtrField("description", req.Description),
		moderation.PtrField("discountOffered", req.DiscountOffered),
	); err != nil {
		return nil, err
	}

	// Authorisation: staff (SuperAdmin/Admin/Rep) may edit any profile. A
	// Partner — including a session obtained by scanning this profile's QR —
	// may edit ONLY their own profile, and ONLY with a valid Edit Code. This
	// is the server-side gate; the dashboard's edit-code prompt is just the UI.
	if !auth.IsPrivileged(ctx) {
		d := auth.FromContext(ctx)
		if d == nil || d.User == nil || d.User.Role != "Partner" || d.User.EntityType != "restaurant" || d.User.EntityID != req.ID {
			return nil, &errs.Error{Code: errs.PermissionDenied, Message: "you can only edit your own profile"}
		}
		storedEditCode, ecErr := restaurants.GetEditCode(ctx, req.ID)
		if ecErr != nil {
			return nil, &errs.Error{Code: errs.NotFound, Message: "partner not found"}
		}
		if strings.TrimSpace(req.EditCode) == "" || !strings.EqualFold(strings.TrimSpace(req.EditCode), strings.TrimSpace(storedEditCode)) {
			return nil, &errs.Error{Code: errs.PermissionDenied, Message: "a valid edit code is required to edit this profile"}
		}
	}
	// Same rule on edit: switching table bookings or pre-orders on forces the
	// Booking plan (Tier 2 / Both / R300 base). We only force it on — turning
	// the flags off does not auto-downgrade an existing plan.
	if req.OffersBookings != nil && *req.OffersBookings {
		// Table-booking partner: shown to Both on the R300 Booking plan.
		booking := "Booking"
		both := "Both"
		req.AccessLevel = &booking
		req.GuestType = &both
	} else if len(req.PreOrderItems) > 0 {
		// Pre-orders bill on the R300 Booking plan but keep the chosen audience
		// (not forced to Both) — a normal display listing with no table-booking.
		booking := "Booking"
		req.AccessLevel = &booking
	}
	patch := store.RestaurantPatch{
		Name:                   req.Name,
		Address:                req.Address,
		AccountingAddress:      req.AccountingAddress,
		Latitude:               req.Latitude,
		Longitude:              req.Longitude,
		Country:                req.Country,
		Province:               req.Province,
		Area:                   req.Area,
		PostalCode:             req.PostalCode,
		ContactNumber:          req.ContactNumber,
		Description:            req.Description,
		TradingHours:           req.TradingHours,
		PublicHolidays:         req.PublicHolidays,
		CuisineTypes:           req.CuisineTypes,
		RestaurantType:         req.RestaurantType,
		BillingType:            req.BillingType,
		Atmosphere:             req.Atmosphere,
		Features:               req.Features,
		DietaryOptions:         req.DietaryOptions,
		ChefRecommendation:     req.ChefRecommendation,
		OffersBookings:         req.OffersBookings,
		MenuLink:               req.MenuLink,
		ServiceDineIn:          req.ServiceDineIn,
		ServiceTakeaway:        req.ServiceTakeaway,
		ServiceDelivery:        req.ServiceDelivery,
		DeliveryPrice:          req.DeliveryPrice,
		LittleExplorerApproved: req.LittleExplorerApproved,
		PaymentCard:            req.PaymentCard,
		PaymentCash:            req.PaymentCash,
		PaymentMobile:          req.PaymentMobile,
		PaymentGaap:            req.PaymentGaap,
		PaymentSnapScan:        req.PaymentSnapScan,
		PaymentYoco:            req.PaymentYoco,
		PaymentZapper:          req.PaymentZapper,
		PaymentEft:             req.PaymentEft,
		PaymentIkhokha:         req.PaymentIkhokha,
		PaymentGpay:            req.PaymentGpay,
		PaymentSamsungpay:      req.PaymentSamsungpay,
		PaymentSassa:           req.PaymentSassa,
		PaymentApplepay:        req.PaymentApplepay,
		WheelchairAccess:       req.WheelchairAccess,
		ParkingAvailability:    req.ParkingAvailability,
		WifiNetwork:            req.WifiNetwork,
		WifiPassword:           req.WifiPassword,
		DiscountOffered:        req.DiscountOffered,
		DiscountCode:           req.DiscountCode,
		LocalDiscountOffered:   req.LocalDiscountOffered,
		LocalDiscountCode:      req.LocalDiscountCode,
		DiscountEnabled:        req.DiscountEnabled,
		LocalDiscountEnabled:   req.LocalDiscountEnabled,
		WorksFromClientAddress: req.WorksFromClientAddress,
		BookingsEmail:          req.BookingsEmail,
		BookingsContactNumber:  req.BookingsContactNumber,
		SocialsWebsite:         req.SocialsWebsite,
		SocialsFacebook:        req.SocialsFacebook,
		SocialsInstagram:       req.SocialsInstagram,
		SocialsTiktok:          req.SocialsTiktok,
		SocialsTwitter:         req.SocialsTwitter,
		ImageUrl:               req.ImageUrl,
		ImageUrls:              req.ImageUrls,
		MenuPdfUrls:            req.MenuPdfUrls,
		IsActive:               req.IsActive,
		OfficialHoldingCompany: req.OfficialHoldingCompany,
		OfficialContactName:    req.OfficialContactName,
		OfficialContactNumber:  req.OfficialContactNumber,
		OfficialEmail:          req.OfficialEmail,
		OfficialRepCode:        req.OfficialRepCode,
		OfficialRepName:        req.OfficialRepName,
		CompanyRegNumber:       req.CompanyRegNumber,
		CompanyVatNumber:       req.CompanyVatNumber,
		GuestType:              req.GuestType,
		AccessLevel:            req.AccessLevel,
		BookingItems:           req.BookingItems,
		PreOrderItems:          req.PreOrderItems,
	}
	r, err := restaurants.Update(ctx, req.ID, patch)
	if err != nil {
		if errors.Is(err, store.ErrRestaurantNotFound) {
			return nil, &errs.Error{Code: errs.NotFound, Message: "restaurant not found"}
		}
		return nil, err
	}
	moderation.ScanAndFlag(ctx, "partner_profile", "restaurant", r.ID, r.Name, auth.ActorLabel(ctx),
		moderation.NamedField{Name: "name", Value: r.Name},
		moderation.NamedField{Name: "description", Value: r.Description},
		moderation.NamedField{Name: "discountOffered", Value: r.DiscountOffered},
	)
	// Keep the billing subscription in sync with the edited profile. In
	// particular this propagates a changed official rep code to the
	// subscription's rep_code so activation bills (or complimentary-exempts)
	// against the CURRENT rep, not the one captured at onboarding. Idempotent
	// and must not block the edit — it never touches next_bill_date or status,
	// so a paused/unactivated subscription stays paused.
	if subErr := billing.EnsureSubscription(ctx, "restaurant", r.ID, r.AccessLevel, r.GuestType, r.OfficialRepCode); subErr != nil {
		log.Printf("restaurant %d updated but subscription sync failed: %v", r.ID, subErr)
	}
	return r, nil
}

//encore:api auth method=DELETE path=/restaurant
func DeleteRestaurant(ctx context.Context, req *DeleteRequest) (*DeleteRestaurantResponse, error) {
	if err := restaurants.Delete(ctx, req.ID); err != nil {
		if errors.Is(err, store.ErrRestaurantNotFound) {
			return nil, &errs.Error{Code: errs.NotFound, Message: "restaurant not found"}
		}
		return nil, err
	}
	return &DeleteRestaurantResponse{Success: true}, nil
}

//encore:api auth method=GET path=/restaurant/partner-code
func GetPartnerCode(ctx context.Context, req *PartnerCodeRequest) (*PartnerCodeResponse, error) {
	code, active, err := restaurants.GetPartnerCode(ctx, req.ID)
	if err != nil {
		if errors.Is(err, store.ErrRestaurantNotFound) {
			return nil, &errs.Error{Code: errs.NotFound, Message: "restaurant not found"}
		}
		return nil, err
	}
	return &PartnerCodeResponse{PartnerCode: code, CodeActive: active}, nil
}

//encore:api auth method=POST path=/restaurant/partner-code/regenerate
func RegeneratePartnerCode(ctx context.Context, req *RegeneratePartnerCodeRequest) (*PartnerCodeResponse, error) {
	code, active, err := restaurants.RegeneratePartnerCode(ctx, req.ID, appdb.RandomCode(12))
	if err != nil {
		if errors.Is(err, store.ErrRestaurantNotFound) {
			return nil, &errs.Error{Code: errs.NotFound, Message: "restaurant not found"}
		}
		return nil, err
	}
	return &PartnerCodeResponse{PartnerCode: code, CodeActive: active}, nil
}

//encore:api auth method=POST path=/restaurant/partner-code/toggle
func TogglePartnerCode(ctx context.Context, req *TogglePartnerCodeRequest) (*TogglePartnerCodeResponse, error) {
	if err := restaurants.TogglePartnerCode(ctx, req.ID, req.Active); err != nil {
		if errors.Is(err, store.ErrRestaurantNotFound) {
			return nil, &errs.Error{Code: errs.NotFound, Message: "restaurant not found"}
		}
		return nil, err
	}
	return &TogglePartnerCodeResponse{Success: true}, nil
}

var csvHeaders = []string{
	"name", "address", "latitude", "longitude", "country", "province", "area", "postalCode",
	"contactNumber", "cuisineTypes", "menuLink", "imageUrl", "discountOffered", "discountCode",
	"description", "paymentCard", "paymentCash", "paymentMobile", "wheelchairAccess",
	"parkingAvailability", "serviceDineIn", "serviceTakeaway", "serviceDelivery", "wifiNetwork",
	"wifiPassword", "littleExplorerApproved", "isActive",
	// Extended fields (append-only; existing columns above are unchanged).
	"guestType", "accessLevel",
	"officialRepCode", "officialRepName", "officialHoldingCompany", "officialContactName",
	"officialContactNumber", "officialEmail", "companyRegNumber", "companyVatNumber",
	"localDiscountOffered", "localDiscountCode",
	"paymentGaap", "paymentSnapScan", "paymentYoco", "paymentZapper",
	"socialsWebsite", "socialsFacebook", "socialsInstagram", "socialsTiktok", "socialsTwitter",
	"restaurantType", "atmosphere", "features", "imageUrls", "menuPdfUrls",
	"bookingsEmail", "bookingsContactNumber",
	"dietaryOptions", "offersBookings",
}

//encore:api auth method=GET path=/restaurant/template
func Template(ctx context.Context) (*CSVResponse, error) {
	var sb strings.Builder
	w := csv.NewWriter(&sb)
	_ = w.Write(csvHeaders)
	_ = w.Write([]string{
		"Sample Bistro", "1 Main Rd", "-33.9", "18.4", "South Africa", "Western Cape", "Cape Town", "8001",
		"+27 21 000 0000", "Italian,Seafood", "https://example.com/menu.pdf", "https://example.com/image.jpg",
		"10% off mains", "SAVE10", "A cozy bistro by the sea.", "true", "true", "true", "true", "true",
		"true", "true", "false", "GuestWifi", "password123", "false", "true",
		// Extended fields
		"Guest Only", "Tier 2",
		"Rep00000002", "Jane Rep", "Holding Co (Pty) Ltd", "Contact Person",
		"+27 21 000 0003", "owner@example.com", "2020/123456/07", "4001234567",
		"10% off for locals", "LOCAL10",
		"false", "true", "false", "false",
		"https://example.com", "https://facebook.com/example", "https://instagram.com/example", "", "",
		"Fine Dining,Casual", "Romantic,Family Friendly", "Outdoor Seating,Live Music", "https://example.com/1.jpg,https://example.com/2.jpg", "https://example.com/menu2.pdf",
		"bookings@example.com", "+27 21 000 0004",
		"Halaal,Gluten Free", "true",
	})
	w.Flush()
	return &CSVResponse{CSV: sb.String()}, nil
}

//encore:api auth method=GET path=/restaurant/export
func ExportRestaurants(ctx context.Context) (*CSVResponse, error) {
	items, err := restaurants.List(ctx, "", "")
	if err != nil {
		return nil, err
	}
	var sb strings.Builder
	w := csv.NewWriter(&sb)
	_ = w.Write(csvHeaders)
	for _, r := range items {
		_ = w.Write([]string{
			r.Name, r.Address, floatStr(r.Latitude), floatStr(r.Longitude), r.Country, r.Province, r.Area, r.PostalCode,
			r.ContactNumber, strings.Join(r.CuisineTypes, ","), r.MenuLink, r.ImageUrl, r.DiscountOffered, r.DiscountCode,
			r.Description, strconv.FormatBool(r.PaymentCard), strconv.FormatBool(r.PaymentCash), strconv.FormatBool(r.PaymentMobile),
			strconv.FormatBool(r.WheelchairAccess), strconv.FormatBool(r.ParkingAvailability), strconv.FormatBool(r.ServiceDineIn),
			strconv.FormatBool(r.ServiceTakeaway), strconv.FormatBool(r.ServiceDelivery), r.WifiNetwork, r.WifiPassword,
			strconv.FormatBool(r.LittleExplorerApproved), strconv.FormatBool(r.IsActive),
			// Extended fields
			r.GuestType, r.AccessLevel,
			r.OfficialRepCode, r.OfficialRepName, r.OfficialHoldingCompany, r.OfficialContactName,
			r.OfficialContactNumber, r.OfficialEmail, r.CompanyRegNumber, r.CompanyVatNumber,
			r.LocalDiscountOffered, r.LocalDiscountCode,
			strconv.FormatBool(r.PaymentGaap), strconv.FormatBool(r.PaymentSnapScan), strconv.FormatBool(r.PaymentYoco), strconv.FormatBool(r.PaymentZapper),
			r.SocialsWebsite, r.SocialsFacebook, r.SocialsInstagram, r.SocialsTiktok, r.SocialsTwitter,
			strings.Join(r.RestaurantType, ","), strings.Join(r.Atmosphere, ","), strings.Join(r.Features, ","), strings.Join(r.ImageUrls, ","), strings.Join(r.MenuPdfUrls, ","),
			r.BookingsEmail, r.BookingsContactNumber,
			strings.Join(r.DietaryOptions, ","), strconv.FormatBool(r.OffersBookings),
		})
	}
	w.Flush()
	return &CSVResponse{CSV: sb.String()}, nil
}

func floatStr(f *float64) string {
	if f == nil {
		return ""
	}
	return strconv.FormatFloat(*f, 'f', -1, 64)
}

//encore:api auth method=POST path=/restaurant/import
func ImportRestaurants(ctx context.Context, req *ImportRequest) (*ImportResponse, error) {
	resp := &ImportResponse{Errors: []string{}}

	for i, row := range req.Rows {
		if strings.TrimSpace(row.Name) == "" {
			resp.Failed++
			resp.Errors = append(resp.Errors, rowError(i, row.Name, "name is required"))
			continue
		}
		lat, lng := row.Latitude, row.Longitude
		in := &appdb.Restaurant{
			Name:                 row.Name,
			Address:              row.Address,
			Latitude:             &lat,
			Longitude:            &lng,
			Country:              row.Country,
			Province:             row.Province,
			Area:                 row.Area,
			PostalCode:           row.PostalCode,
			ContactNumber:        row.ContactNumber,
			ProfileReferenceCode: appdb.RandomCode(12),
			CuisineTypes:         splitCSVList(row.CuisineTypes),
			MenuLink:             row.MenuLink,
			ImageUrl:             row.ImageUrl,
			DiscountOffered:      row.DiscountOffered,
			DiscountCode:         row.DiscountCode,
			Description:          row.Description,
			PaymentMethods: appdb.PaymentMethods{
				PaymentCard:     parseBool(row.PaymentCard),
				PaymentCash:     parseBool(row.PaymentCash),
				PaymentMobile:   parseBool(row.PaymentMobile),
				PaymentGaap:     parseBool(row.PaymentGaap),
				PaymentSnapScan: parseBool(row.PaymentSnapScan),
				PaymentYoco:     parseBool(row.PaymentYoco),
				PaymentZapper:   parseBool(row.PaymentZapper),
			},
			WheelchairAccess:       parseBool(row.WheelchairAccess),
			ParkingAvailability:    parseBool(row.ParkingAvailability),
			ServiceDineIn:          parseBool(row.ServiceDineIn),
			ServiceTakeaway:        parseBool(row.ServiceTakeaway),
			ServiceDelivery:        parseBool(row.ServiceDelivery),
			WifiNetwork:            row.WifiNetwork,
			WifiPassword:           row.WifiPassword,
			LittleExplorerApproved: parseBool(row.LittleExplorerApproved),
			IsActive:               parseBool(row.IsActive),
			RestaurantType:         splitCSVList(row.RestaurantType),
			Atmosphere:             splitCSVList(row.Atmosphere),
			Features:               splitCSVList(row.Features),
			DietaryOptions:         splitCSVList(row.DietaryOptions),
			OffersBookings:         parseBool(row.OffersBookings),
			ImageUrls:              splitCSVList(row.ImageUrls),
			MenuPdfUrls:            splitCSVList(row.MenuPdfUrls),
			LocalDiscountOffered:   row.LocalDiscountOffered,
			LocalDiscountCode:      row.LocalDiscountCode,
			DiscountEnabled:        row.DiscountOffered != "",
			LocalDiscountEnabled:   row.LocalDiscountOffered != "",
			WorksFromClientAddress: false,
			BookingsEmail:          row.BookingsEmail,
			BookingsContactNumber:  row.BookingsContactNumber,
			Socials: appdb.Socials{
				SocialsWebsite:   row.SocialsWebsite,
				SocialsFacebook:  row.SocialsFacebook,
				SocialsInstagram: row.SocialsInstagram,
				SocialsTiktok:    row.SocialsTiktok,
				SocialsTwitter:   row.SocialsTwitter,
			},
			OfficialUse: appdb.OfficialUse{
				OfficialHoldingCompany: row.OfficialHoldingCompany,
				OfficialContactName:    row.OfficialContactName,
				OfficialContactNumber:  row.OfficialContactNumber,
				OfficialEmail:          row.OfficialEmail,
				OfficialRepCode:        row.OfficialRepCode,
				OfficialRepName:        row.OfficialRepName,
				CompanyRegNumber:       row.CompanyRegNumber,
				CompanyVatNumber:       row.CompanyVatNumber,
				GuestType:              appdb.NormalizeGuestType(row.GuestType),
				AccessLevel:            appdb.NormalizeAccessLevel(row.AccessLevel),
			},
			PartnerCode: appdb.PartnerCode{Code: appdb.RandomCode(12), Active: true},
		}
		created, err := restaurants.Create(ctx, in)
		if err != nil {
			resp.Failed++
			resp.Errors = append(resp.Errors, rowError(i, row.Name, err.Error()))
			continue
		}
		// Set up billing like the normal onboarding path (paused until a
		// SuperAdmin activates the profile). Non-fatal — a later save reconciles.
		if subErr := billing.OnPartnerOnboarded(ctx, "restaurant", created.ID, created.AccessLevel, created.GuestType, created.OfficialRepCode); subErr != nil {
			log.Printf("restaurant import %d: subscription setup failed: %v", created.ID, subErr)
		}
		resp.Imported++
	}

	resp.Success = resp.Failed == 0
	return resp, nil
}

func splitCSVList(s string) []string {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	parts := strings.Split(s, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if t := strings.TrimSpace(p); t != "" {
			out = append(out, t)
		}
	}
	return out
}

func parseBool(s string) bool {
	v, _ := strconv.ParseBool(strings.TrimSpace(s))
	return v
}

func rowError(index int, name, msg string) string {
	if name == "" {
		name = "unnamed"
	}
	return "Row " + strconv.Itoa(index+2) + " (" + name + "): " + msg
}
