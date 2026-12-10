// Package appdb holds the shared data models and storage for the Around You
// backend. Persistence here is an in-memory map guarded by a mutex — there is
// no real database wiring yet (the original migrations.go was an empty
// placeholder and no schema/DB instance existed). This keeps every service
// compiling and testable end-to-end; swapping in real Postgres via
// encore.dev/storage/sqldb is the natural next step and shouldn't require
// changing any handler signatures, since all DB access is behind the Store
// methods below.
package appdb

import (
	"database/sql/driver"
	"encoding/json"
	"fmt"
	"sync"
	"time"
)

// EmergencyContact is a repeatable (role, name, number) triple used by
// Accommodation. Confirmed shape from AccommodationList.tsx's
// accommodation.emergencyContacts.map((ec) => ec.role / ec.name / ec.number).
type EmergencyContact struct {
	Role   string `json:"role"`
	Name   string `json:"name"`
	Number string `json:"number"`
}

// OfficialUse fields are shared across all four partner entity types
// (mirrors OfficialUseSection.tsx's OfficialUseData).
type OfficialUse struct {
	OfficialHoldingCompany string `json:"officialHoldingCompany,omitempty"`
	OfficialContactName    string `json:"officialContactName,omitempty"` // labeled "Person Responsible" in the UI — the CLIENT's contact person, not the rep
	OfficialContactNumber  string `json:"officialContactNumber,omitempty"`
	OfficialEmail          string `json:"officialEmail,omitempty"`
	OfficialRepCode        string `json:"officialRepCode,omitempty"`
	OfficialRepName        string `json:"officialRepName,omitempty"` // the REP's own name, distinct from OfficialContactName above
	CompanyRegNumber       string `json:"companyRegNumber,omitempty"`
	CompanyVatNumber       string `json:"companyVatNumber,omitempty"`
	GuestType              string `json:"guestType,omitempty"`
	AccessLevel            string `json:"accessLevel,omitempty"`
	// SupportOrgName is a PUBLIC display field (deliberately NOT stripped): the
	// Team Leader organisation shown in a partner's "We support …" badge,
	// resolved from the onboarding rep. Filled in by publicize/Get, never stored.
	SupportOrgName string `json:"supportOrgName,omitempty"`
}

// PaymentMethods are shared across Restaurant, ServiceData, and AttractionData.
type PaymentMethods struct {
	PaymentCard       bool `json:"paymentCard"`
	PaymentCash       bool `json:"paymentCash"`
	PaymentMobile     bool `json:"paymentMobile"` // labeled "Mobile Tap" in the UI
	PaymentGaap       bool `json:"paymentGaap"`
	PaymentSnapScan   bool `json:"paymentSnapScan"`
	PaymentYoco       bool `json:"paymentYoco"`
	PaymentZapper     bool `json:"paymentZapper"`
	PaymentEft        bool `json:"paymentEft"` // shows "Please contact for more info" to guests/locals
	PaymentIkhokha    bool `json:"paymentIkhokha"`
	PaymentGpay       bool `json:"paymentGpay"`
	PaymentSamsungpay bool `json:"paymentSamsungpay"`
	PaymentSassa      bool `json:"paymentSassa"`
	PaymentApplepay   bool `json:"paymentApplepay"`
}

// Socials is shared by Restaurant, Service, and Attraction — each entity's
// own social media links, distinct from ProfileSettings' platform-wide
// versions (BookingsSocialsDropdowns.tsx).
type Socials struct {
	SocialsWebsite   string `json:"socialsWebsite,omitempty"`
	SocialsFacebook  string `json:"socialsFacebook,omitempty"`
	SocialsInstagram string `json:"socialsInstagram,omitempty"`
	SocialsTiktok    string `json:"socialsTiktok,omitempty"`
	SocialsTwitter   string `json:"socialsTwitter,omitempty"`
}

// ExperienceInfo is shared by Service and Attraction — practical details a
// guest would want before visiting. Restaurant doesn't use this (it has its
// own Bookings fields instead).
type ExperienceInfo struct {
	SafetyInfo      string `json:"safetyInfo,omitempty"`
	AgeRestrictions string `json:"ageRestrictions,omitempty"`
	FitnessLevel    string `json:"fitnessLevel,omitempty"`
	BestTimeOfDay   string `json:"bestTimeOfDay,omitempty"`
	WhatToBring     string `json:"whatToBring,omitempty"`
}

// BookingItem is a single bookable product/service a partner offers, with a
// price and a duration in minutes. Used by Booking partners (accessLevel
// "Booking") — a guest can select one or more when requesting a booking.
type BookingItem struct {
	Name     string  `json:"name"`
	Price    float64 `json:"price"`
	Duration int     `json:"duration"` // minutes
}

// BookingItems is a list of BookingItem stored as a single jsonb column. It
// implements sql/driver Valuer + Scanner so the store can read/write it as
// JSON without a separate table.
type BookingItems []BookingItem

func (b BookingItems) Value() (driver.Value, error) {
	if b == nil {
		return "[]", nil
	}
	data, err := json.Marshal([]BookingItem(b))
	if err != nil {
		return nil, err
	}
	return string(data), nil
}

func (b *BookingItems) Scan(src interface{}) error {
	if src == nil {
		*b = BookingItems{}
		return nil
	}
	switch v := src.(type) {
	case []byte:
		if len(v) == 0 {
			*b = BookingItems{}
			return nil
		}
		return json.Unmarshal(v, b)
	case string:
		if v == "" {
			*b = BookingItems{}
			return nil
		}
		return json.Unmarshal([]byte(v), b)
	default:
		return fmt.Errorf("appdb: cannot scan %T into BookingItems", src)
	}
}

// PreOrderItem is one restaurant pre-order (takeaway/delivery) menu item. The
// restaurant sets name, description, price and a lead time (prep/ready minutes,
// editable per item since it varies by dish/kitchen).
type PreOrderItem struct {
	Name            string  `json:"name"`
	Description     string  `json:"description,omitempty"`
	Price           float64 `json:"price"`
	LeadTimeMinutes int     `json:"leadTimeMinutes"`
}

// PreOrderItems is a list of PreOrderItem stored as a single jsonb column
// (same pattern as BookingItems).
type PreOrderItems []PreOrderItem

func (p PreOrderItems) Value() (driver.Value, error) {
	if p == nil {
		return "[]", nil
	}
	data, err := json.Marshal([]PreOrderItem(p))
	if err != nil {
		return nil, err
	}
	return string(data), nil
}

func (p *PreOrderItems) Scan(src interface{}) error {
	if src == nil {
		*p = PreOrderItems{}
		return nil
	}
	switch v := src.(type) {
	case []byte:
		if len(v) == 0 {
			*p = PreOrderItems{}
			return nil
		}
		return json.Unmarshal(v, p)
	case string:
		if v == "" {
			*p = PreOrderItems{}
			return nil
		}
		return json.Unmarshal([]byte(v), p)
	default:
		return fmt.Errorf("appdb: cannot scan %T into PreOrderItems", src)
	}
}

// RetailSpecial is one Retail "Discount / Special" entry. Type is "discount" or
// "stampcard"; Audience is "guest", "local" or "both" (controls which of the
// Guest/Local pages it shows on); Enabled is the publish checkbox. Line1 is the
// offer / earn rule; Line2 is the stamp-card reward (blank for a plain
// discount). Stored as a single jsonb column on the retail table.
type RetailSpecial struct {
	ID        string `json:"id,omitempty"`
	Type      string `json:"type"`
	Audience  string `json:"audience"`
	Enabled   bool   `json:"enabled"`
	Line1     string `json:"line1"`
	Line2     string `json:"line2,omitempty"`
	ImageUrl  string `json:"imageUrl,omitempty"`
	Threshold int    `json:"threshold,omitempty"` // stamps needed for the reward (My Stamp Card)
}

// RetailSpecials is a list of RetailSpecial stored as a single jsonb column
// (same Valuer/Scanner pattern as BookingItems).
type RetailSpecials []RetailSpecial

func (r RetailSpecials) Value() (driver.Value, error) {
	if r == nil {
		return "[]", nil
	}
	data, err := json.Marshal([]RetailSpecial(r))
	if err != nil {
		return nil, err
	}
	return string(data), nil
}

func (r *RetailSpecials) Scan(src interface{}) error {
	if src == nil {
		*r = RetailSpecials{}
		return nil
	}
	switch v := src.(type) {
	case []byte:
		if len(v) == 0 {
			*r = RetailSpecials{}
			return nil
		}
		return json.Unmarshal(v, r)
	case string:
		if v == "" {
			*r = RetailSpecials{}
			return nil
		}
		return json.Unmarshal([]byte(v), r)
	default:
		return fmt.Errorf("appdb: cannot scan %T into RetailSpecials", src)
	}
}

// EmergencyEntry is one doctor / vet entry: an optional name, a phone number,
// and an optional address (so guests can get directions).
type EmergencyEntry struct {
	Name    string `json:"name,omitempty"`
	Number  string `json:"number"`
	Address string `json:"address,omitempty"`
}

// EmergencyEntryList is a list stored as a single jsonb column (like BookingItems).
type EmergencyEntryList []EmergencyEntry

func (b EmergencyEntryList) Value() (driver.Value, error) {
	if b == nil {
		return "[]", nil
	}
	data, err := json.Marshal([]EmergencyEntry(b))
	if err != nil {
		return nil, err
	}
	return string(data), nil
}

func (b *EmergencyEntryList) Scan(src interface{}) error {
	if src == nil {
		*b = EmergencyEntryList{}
		return nil
	}
	switch v := src.(type) {
	case []byte:
		if len(v) == 0 {
			*b = EmergencyEntryList{}
			return nil
		}
		return json.Unmarshal(v, b)
	case string:
		if v == "" {
			*b = EmergencyEntryList{}
			return nil
		}
		return json.Unmarshal([]byte(v), b)
	default:
		return fmt.Errorf("appdb: cannot scan %T into EmergencyEntryList", src)
	}
}

// Accommodation matches the field set read/written across
// AccommodationForm.tsx, AccommodationList.tsx, and AccommodationTab.tsx.
type Accommodation struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Address string `json:"address"`

	Latitude  *float64 `json:"latitude"`
	Longitude *float64 `json:"longitude"`

	Country    string `json:"country"`
	Province   string `json:"province"`
	Area       string `json:"area,omitempty"`
	PostalCode string `json:"postalCode"`

	Contact     string `json:"contact,omitempty"`
	Description string `json:"description,omitempty"`

	ProfileReferenceCode string `json:"profileReferenceCode,omitempty"`
	IsDuplicate          bool   `json:"isDuplicate,omitempty"`
	DuplicateReason      string `json:"duplicateReason,omitempty"`

	WheelchairAccess    bool     `json:"wheelchairAccess"`
	ParkingAvailability bool     `json:"parkingAvailability"`
	Facilities          []string `json:"facilities"`

	WifiName        string `json:"wifiName,omitempty"`
	WifiPassword    string `json:"wifiPassword,omitempty"`
	WifiCredentials string `json:"wifiCredentials,omitempty"`

	CheckInInstructions  string `json:"checkInInstructions,omitempty"`
	CheckOutInstructions string `json:"checkOutInstructions,omitempty"`
	Amenities            string `json:"amenities,omitempty"`
	Guidelines           string `json:"guidelines,omitempty"`

	PrimaryContact          string `json:"primaryContact,omitempty"`
	PoliceContact           string `json:"policeContact,omitempty"`
	DoctorContact           string `json:"doctorContact,omitempty"`
	AmbulanceContact        string `json:"ambulanceContact,omitempty"`
	PrivateAmbulanceContact string `json:"privateAmbulanceContact,omitempty"`
	HospitalContact         string `json:"hospitalContact,omitempty"`
	FireDepartmentContact   string `json:"fireDepartmentContact,omitempty"`
	SnakeCatchersContact    string `json:"snakeCatchersContact,omitempty"`
	NsriContact             string `json:"nsriContact,omitempty"`
	VetContact              string `json:"vetContact,omitempty"`
	CommunityWatchContact   string `json:"communityWatchContact,omitempty"`
	LocalSecurityContact    string `json:"localSecurityContact,omitempty"`

	// Multi-entry emergency contacts (name/number/address) for doctors & vets,
	// plus an address for the (single) hospital number above.
	Doctors         EmergencyEntryList `json:"doctors,omitempty"`
	Vets            EmergencyEntryList `json:"vets,omitempty"`
	HospitalAddress string             `json:"hospitalAddress,omitempty"`

	EmergencyContacts []EmergencyContact `json:"emergencyContacts,omitempty"`

	ImageUrl  string   `json:"imageUrl,omitempty"`
	ImageUrls []string `json:"imageUrls,omitempty"`

	IsActive bool `json:"isActive"`
	ShowToLocals bool `json:"showToLocals"` // opt-in: also show this accommodation to Locals

	Units int `json:"units,omitempty"` // number of units/rooms — drives Option A banded pricing

	OfficialUse

	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// PartnerCode holds the regeneratable partner login code + active flag that
// Restaurant, ServiceData, and AttractionData all expose via getPartnerCode /
// regeneratePartnerCode / togglePartnerCode (see PartnerAccessCodeDisplay.tsx).
// Exported so the restaurant/service/attraction and auth packages can read
// and mutate it directly.
type PartnerCode struct {
	Code   string `json:"partnerCode"`
	Active bool   `json:"codeActive"`
}

// Restaurant matches RestaurantForm.tsx / RestaurantList.tsx / RestaurantTab.tsx.
type Restaurant struct {
	ID                int64  `json:"id"`
	Name              string `json:"name"`
	Address           string `json:"address"`
	AccountingAddress string `json:"accountingAddress,omitempty"`

	Latitude  *float64 `json:"latitude"`
	Longitude *float64 `json:"longitude"`

	Country        string `json:"country"`
	Province       string `json:"province"`
	Area           string `json:"area,omitempty"`
	PostalCode     string `json:"postalCode"`
	ContactNumber  string `json:"contactNumber,omitempty"`
	Description    string `json:"description,omitempty"`
	TradingHours   string `json:"tradingHours,omitempty"`
	PublicHolidays string `json:"publicHolidays,omitempty"`

	ProfileReferenceCode string `json:"profileReferenceCode,omitempty"`
	IsDuplicate          bool   `json:"isDuplicate,omitempty"`
	DuplicateReason      string `json:"duplicateReason,omitempty"`

	CuisineTypes           []string      `json:"cuisineTypes"`
	RestaurantType         []string      `json:"restaurantType"`
	BillingType            string        `json:"billingType"`
	Atmosphere             []string      `json:"atmosphere,omitempty"`
	Features               []string      `json:"features,omitempty"`
	DietaryOptions         []string      `json:"dietaryOptions,omitempty"`
	ChefRecommendation     string        `json:"chefRecommendation,omitempty"`
	OffersBookings         bool          `json:"offersBookings"`
	PreOrderItems          PreOrderItems `json:"preOrderItems,omitempty"`
	MenuLink               string        `json:"menuLink,omitempty"`
	ServiceDineIn          bool          `json:"serviceDineIn"`
	ServiceTakeaway        bool          `json:"serviceTakeaway"`
	ServiceDelivery        bool          `json:"serviceDelivery"`
	DeliveryPrice          string        `json:"deliveryPrice,omitempty"`
	LittleExplorerApproved bool          `json:"littleExplorerApproved"`

	PaymentMethods

	WheelchairAccess    bool `json:"wheelchairAccess"`
	ParkingAvailability bool `json:"parkingAvailability"`

	WifiNetwork     string `json:"wifiNetwork,omitempty"`
	WifiPassword    string `json:"wifiPassword,omitempty"`
	WifiCredentials string `json:"wifiCredentials,omitempty"`

	DiscountOffered string `json:"discountOffered,omitempty"`
	DiscountCode    string `json:"discountCode,omitempty"`

	// Separate discount shown to Locals (Guest sees Discount*, Local sees
	// LocalDiscount*). Only surfaced when the partner is visible to Locals.
	LocalDiscountOffered string `json:"localDiscountOffered,omitempty"`
	LocalDiscountCode    string `json:"localDiscountCode,omitempty"`

	// Per-audience discount toggles. When false, that audience (Guest =
	// Discount*, Local = LocalDiscount*) sees NO discount on their page even if
	// the text fields hold leftover values. Backfilled true for pre-existing
	// non-empty discounts by migration 000063.
	DiscountEnabled      bool `json:"discountEnabled"`
	LocalDiscountEnabled bool `json:"localDiscountEnabled"`

	// Set when the partner travels to the client (mobile service) and has no
	// fixed address/coordinates. Such partners are ALWAYS included in radius/
	// nearby searches, never filtered out for missing coordinates.
	WorksFromClientAddress bool `json:"worksFromClientAddress"`

	BookingsEmail         string `json:"bookingsEmail,omitempty"`
	BookingsContactNumber string `json:"bookingsContactNumber,omitempty"`

	BookingItems BookingItems `json:"bookingItems,omitempty"`

	Socials

	ImageUrl    string   `json:"imageUrl,omitempty"`
	ImageUrls   []string `json:"imageUrls,omitempty"`
	MenuPdfUrls []string `json:"menuPdfUrls,omitempty"`
	IsActive    bool     `json:"isActive"`

	OfficialUse

	PartnerCode `json:"-"`

	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// ServiceData matches ServiceForm.tsx / ServiceList.tsx / ServiceTab.tsx.
// Note the dual identifier: the frontend uses a string ServiceID for all CRUD
// routes (get/update/delete/toggle) but a numeric ID for getPartnerCode/
// regeneratePartnerCode/togglePartnerCode (see PartnerAccessCodeDisplay.tsx
// and PartnerDashboard.tsx's `services.find(s => s.id === user.entityId)`).
// Both are kept in sync — ServiceID is just the string form of ID.
type ServiceData struct {
	ID                int64  `json:"id"`
	ServiceID         string `json:"serviceId"`
	Name              string `json:"name"`
	Address           string `json:"address"`
	AccountingAddress string `json:"accountingAddress,omitempty"`
	IsNonProfit       bool   `json:"isNonProfit"`
	IsShop            bool   `json:"isShop"`
	NpoNumber         string `json:"npoNumber,omitempty"`
	PboNumber         string `json:"pboNumber,omitempty"`
	BrandColor        string `json:"brandColor,omitempty"`

	// Markets/Events only: event end + reminder times, and the organizer contact.
	EventEndAt             *time.Time `json:"eventEndAt,omitempty"`
	RemindAt               *time.Time `json:"remindAt,omitempty"`
	ContactOrganizerName   string     `json:"contactOrganizerName,omitempty"`
	ContactOrganizerNumber string     `json:"contactOrganizerNumber,omitempty"`

	Latitude  *float64 `json:"latitude"`
	Longitude *float64 `json:"longitude"`

	Country        string `json:"country"`
	Province       string `json:"province"`
	Area           string `json:"area,omitempty"`
	PostalCode     string `json:"postalCode"`
	ContactNumber  string `json:"contactNumber,omitempty"`
	Description    string `json:"description,omitempty"`
	TradingHours   string `json:"tradingHours,omitempty"`
	PublicHolidays string `json:"publicHolidays,omitempty"`

	ProfileReferenceCode string `json:"profileReferenceCode,omitempty"`
	IsDuplicate          bool   `json:"isDuplicate,omitempty"`
	DuplicateReason      string `json:"duplicateReason,omitempty"`

	ServiceCategories []string      `json:"serviceCategories"`
	OffersBookings    bool          `json:"offersBookings"`
	BookingItems      BookingItems  `json:"bookingItems,omitempty"`
	PreOrderItems     PreOrderItems `json:"preOrderItems,omitempty"`
	// Specials is the Retail "Discount / Special" list (Discount + My Stamp Card
	// entries). Only populated for retail partners; empty for other entities.
	Specials               RetailSpecials `json:"specials,omitempty"`
	LittleExplorerApproved bool           `json:"littleExplorerApproved"`

	PaymentMethods

	WheelchairAccess    bool `json:"wheelchairAccess"`
	ParkingAvailability bool `json:"parkingAvailability"`

	DiscountOffered string `json:"discountOffered,omitempty"`
	DiscountCode    string `json:"discountCode,omitempty"`

	// Separate discount shown to Locals (see Restaurant note).
	LocalDiscountOffered string `json:"localDiscountOffered,omitempty"`
	LocalDiscountCode    string `json:"localDiscountCode,omitempty"`

	// Per-audience discount toggles. When false, that audience (Guest =
	// Discount*, Local = LocalDiscount*) sees NO discount on their page even if
	// the text fields hold leftover values. Backfilled true for pre-existing
	// non-empty discounts by migration 000063.
	DiscountEnabled      bool `json:"discountEnabled"`
	LocalDiscountEnabled bool `json:"localDiscountEnabled"`

	// Set when the partner travels to the client (mobile service) and has no
	// fixed address/coordinates. Such partners are ALWAYS included in radius/
	// nearby searches, never filtered out for missing coordinates.
	WorksFromClientAddress bool `json:"worksFromClientAddress"`

	ExperienceInfo
	Socials

	ImageUrl  string   `json:"imageUrl,omitempty"`
	ImageUrls []string `json:"imageUrls,omitempty"`
	IsActive  bool     `json:"isActive"`

	OfficialUse

	PartnerCode `json:"-"`

	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// AttractionData matches AttractionForm.tsx / AttractionList.tsx / AttractionTab.tsx.
// Same dual-identifier note as ServiceData applies to AttractionID.
type AttractionData struct {
	ID                int64  `json:"id"`
	AttractionID      string `json:"attractionId"`
	Name              string `json:"name"`
	Address           string `json:"address"`
	AccountingAddress string `json:"accountingAddress,omitempty"`

	Latitude  *float64 `json:"latitude"`
	Longitude *float64 `json:"longitude"`

	Country        string `json:"country"`
	Province       string `json:"province"`
	Area           string `json:"area,omitempty"`
	PostalCode     string `json:"postalCode"`
	ContactNumber  string `json:"contactNumber,omitempty"`
	Description    string `json:"description,omitempty"`
	TradingHours   string `json:"tradingHours,omitempty"`
	PublicHolidays string `json:"publicHolidays,omitempty"`

	ProfileReferenceCode string `json:"profileReferenceCode,omitempty"`
	IsDuplicate          bool   `json:"isDuplicate,omitempty"`
	DuplicateReason      string `json:"duplicateReason,omitempty"`

	AttractionType         []string      `json:"attractionType"`
	OffersBookings         bool          `json:"offersBookings"`
	BookingItems           BookingItems  `json:"bookingItems,omitempty"`
	PreOrderItems          PreOrderItems `json:"preOrderItems,omitempty"`
	LittleExplorerApproved bool          `json:"littleExplorerApproved"`

	PaymentMethods

	WheelchairAccess    bool `json:"wheelchairAccess"`
	ParkingAvailability bool `json:"parkingAvailability"`

	DiscountOffered string `json:"discountOffered,omitempty"`
	DiscountCode    string `json:"discountCode,omitempty"`

	// Separate discount shown to Locals (see Restaurant note).
	LocalDiscountOffered string `json:"localDiscountOffered,omitempty"`
	LocalDiscountCode    string `json:"localDiscountCode,omitempty"`

	// Per-audience discount toggles. When false, that audience (Guest =
	// Discount*, Local = LocalDiscount*) sees NO discount on their page even if
	// the text fields hold leftover values. Backfilled true for pre-existing
	// non-empty discounts by migration 000063.
	DiscountEnabled      bool `json:"discountEnabled"`
	LocalDiscountEnabled bool `json:"localDiscountEnabled"`

	// Set when the partner travels to the client (mobile service) and has no
	// fixed address/coordinates. Such partners are ALWAYS included in radius/
	// nearby searches, never filtered out for missing coordinates.
	WorksFromClientAddress bool `json:"worksFromClientAddress"`

	ExperienceInfo
	Socials

	TrailDifficulty  string `json:"trailDifficulty,omitempty"`
	WildlifeCautions string `json:"wildlifeCautions,omitempty"`
	TideWarnings     string `json:"tideWarnings,omitempty"`
	ParkingNotes     string `json:"parkingNotes,omitempty"`
	PhotographySpots string `json:"photographySpots,omitempty"`

	ImageUrl  string   `json:"imageUrl,omitempty"`
	ImageUrls []string `json:"imageUrls,omitempty"`
	IsActive  bool     `json:"isActive"`

	OfficialUse

	PartnerCode `json:"-"`

	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// StripSensitive blanks the fields that must never reach a guest/partner client
// (and therefore a scraper): the profile reference code (a login credential),
// the internal Official Use business details, and duplicate bookkeeping. It
// deliberately KEEPS GuestType and AccessLevel — the guest UI needs accessLevel
// ("Booking") and page routing needs guestType, and neither is sensitive.
// Called by the read handlers for any non-internal caller.
func (r *Restaurant) StripSensitive() {
	r.ProfileReferenceCode = ""
	r.IsDuplicate = false
	r.DuplicateReason = ""
	r.BookingsEmail = ""
	r.BookingsContactNumber = ""
	r.OfficialHoldingCompany = ""
	r.OfficialContactName = ""
	r.OfficialContactNumber = ""
	r.OfficialEmail = ""
	r.OfficialRepCode = ""
	r.OfficialRepName = ""
	r.CompanyRegNumber = ""
	r.CompanyVatNumber = ""
	r.AccountingAddress = ""
}

func (s *ServiceData) StripSensitive() {
	s.ProfileReferenceCode = ""
	s.IsDuplicate = false
	s.DuplicateReason = ""
	s.OfficialHoldingCompany = ""
	s.OfficialContactName = ""
	s.OfficialContactNumber = ""
	s.OfficialEmail = ""
	s.OfficialRepCode = ""
	s.OfficialRepName = ""
	s.CompanyRegNumber = ""
	s.CompanyVatNumber = ""
	s.AccountingAddress = ""
}

func (a *AttractionData) StripSensitive() {
	a.ProfileReferenceCode = ""
	a.IsDuplicate = false
	a.DuplicateReason = ""
	a.OfficialHoldingCompany = ""
	a.OfficialContactName = ""
	a.OfficialContactNumber = ""
	a.OfficialEmail = ""
	a.OfficialRepCode = ""
	a.OfficialRepName = ""
	a.CompanyRegNumber = ""
	a.CompanyVatNumber = ""
	a.AccountingAddress = ""
}

// StripSensitive blanks the internal Official-Use / duplicate fields on an
// accommodation for non-internal callers. Guest-facing fields (wifi, check-in,
// emergency contacts, etc.) are deliberately kept — guests need them.
func (ac *Accommodation) StripSensitive() {
	ac.ProfileReferenceCode = ""
	ac.IsDuplicate = false
	ac.DuplicateReason = ""
	ac.OfficialHoldingCompany = ""
	ac.OfficialContactName = ""
	ac.OfficialContactNumber = ""
	ac.OfficialEmail = ""
	ac.OfficialRepCode = ""
	ac.OfficialRepName = ""
	ac.CompanyRegNumber = ""
	ac.CompanyVatNumber = ""
}

// User matches the `user` object LoginPage.tsx / AccessCodeResolver.tsx store
// in localStorage and that GuestDashboard.tsx / PartnerDashboard.tsx read back
// (role, profileType, email, accommodationId, area/municipality, entityType,
// entityId).
type User struct {
	ID              int64  `json:"id"`
	Email           string `json:"email"`
	Role            string `json:"role"`                  // "Guest" | "LocalGuest" | "Partner" | "SuperAdmin"
	ProfileType     string `json:"profileType,omitempty"` // "accommodation" | "restaurant" | "service" | "attraction"
	AccommodationID int64  `json:"accommodationId,omitempty"`
	EntityType      string `json:"entityType,omitempty"` // "restaurant" | "service" | "attraction"
	EntityID        int64  `json:"entityId,omitempty"`
	Area            string `json:"area,omitempty"`
	Municipality    string `json:"municipality,omitempty"`
	PostalCode      string `json:"postalCode,omitempty"` // LocalGuest sign-in field
	Phone           string `json:"phone,omitempty"`      // LocalGuest sign-in identity (cell); also Rep contact
	FullName        string `json:"fullName,omitempty"`   // Rep sign-in field
	RepCode         string `json:"repCode,omitempty"`    // Rep sign-in field, e.g. "Rep00000001"
	// PasswordHash is a bcrypt hash, SuperAdmin accounts only. json:"-" means
	// this can never be serialized into an API response, even by a future
	// mistake elsewhere in the code — it simply isn't an option.
	PasswordHash string `json:"-"`
}

// ProfileSettings matches BookingsSocialsDropdowns.tsx / RestaurantTab.tsx's
// get/setProfileSettings. It's a single settings record per authenticated
// partner (keyed by the user's entity in the in-memory store below).
type ProfileSettings struct {
	BookingsEmail         string `json:"bookingsEmail,omitempty"`
	BookingsContactNumber string `json:"bookingsContactNumber,omitempty"`
	SocialsWebsite        string `json:"socialsWebsite,omitempty"`
	SocialsInstagram      string `json:"socialsInstagram,omitempty"`
	SocialsTwitter        string `json:"socialsTwitter,omitempty"`
	SocialsYoutube        string `json:"socialsYoutube,omitempty"`
	SocialsTiktok         string `json:"socialsTiktok,omitempty"`
}

// CategoryStats matches AdminDashboard.tsx's accommodationStats/restaurantStats/
// serviceStats/attractionStats shape.
type CategoryStats struct {
	TotalCount     int `json:"totalCount"`
	ActiveCount    int `json:"activeCount"`
	InactiveCount  int `json:"inactiveCount"`
	SuspendedCount int `json:"suspendedCount"`
}

// Store is a single in-memory, mutex-guarded store shared by every service
// still awaiting its Postgres migration (Phase 5 moves these over one at a
// time — Accommodation, then Users/Sessions, have already moved to
// appdb.SQLDB; restaurant/service/attraction are still here).
type Store struct {
	mu sync.Mutex

	nextID int64

	Restaurants map[int64]*Restaurant
	Services    map[int64]*ServiceData
	Attractions map[int64]*AttractionData

	// ProfileSettings and LogoURL are single, platform-wide records —
	// confirmed by both call sites (RestaurantTab.tsx admin editing and
	// BookingsSocialsDropdowns.tsx partner-facing display) calling
	// getProfileSettings()/setProfileSettings() with no entity ID.
	ProfileSettings ProfileSettings
	LogoURL         string
}

// DB is the process-wide store instance. Encore services import this
// directly rather than each other's packages, since Encore doesn't allow
// services to import one another's internal state.
var DB = &Store{
	nextID:      1,
	Restaurants: map[int64]*Restaurant{},
	Services:    map[int64]*ServiceData{},
	Attractions: map[int64]*AttractionData{},
}

// NextID returns a fresh, process-wide unique ID.
func (s *Store) NextID() int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	id := s.nextID
	s.nextID++
	return id
}

// NextIDLocked is identical to NextID but does NOT lock — callers must
// already hold the store's lock (via Store.Lock()) before calling this.
// Needed because sync.Mutex isn't reentrant: any handler that locks once up
// front (e.g. the bulk ImportX handlers) and then wants a fresh ID per row
// must use this instead of NextID, or it deadlocks on the first row.
func (s *Store) NextIDLocked() int64 {
	id := s.nextID
	s.nextID++
	return id
}

func (s *Store) Lock()   { s.mu.Lock() }
func (s *Store) Unlock() { s.mu.Unlock() }
