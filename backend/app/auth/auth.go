// Package auth implements login (access code / secondary / local guest) and
// Validate, which resolves the Bearer token that the HTTP middleware
// (cmd/server/main.go) requires on every authenticated endpoint.
//
// Sessions and users are persisted in Postgres (see
// migrations/000002_create_users_sessions.sql) — a successful login mints a
// random token, inserts a row into sessions, and Validate resolves it back
// via a join. This used to be a plain in-memory map, which meant every
// server restart silently invalidated every session; that's fixed now.
package auth

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"errors"
	"fmt"
	htmlpkg "html"
	"log"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"

	"backend_encore/app/storage"
	"backend_encore/internal/appdb"
	"backend_encore/internal/cache"
	"backend_encore/internal/errs"
	"backend_encore/internal/mailer"
	"backend_encore/internal/moderation"
)

// isNoRows reports whether err is the "no matching row" sentinel from a
// QueryRow call — the expected, non-error outcome when a code/name/address
// simply doesn't match any accommodation, as opposed to a real DB failure.
func isNoRows(err error) bool {
	return errors.Is(err, sql.ErrNoRows)
}

// ---- Authentication --------------------------------------------------------

// Data identifies the caller behind a valid bearer token. It replaces the
// value Encore's auth handler used to expose via auth.Data().
type Data struct {
	UserID int64
	User   *appdb.User
}

// dataContextKey is unexported so only this package can set/read it —
// callers outside app/auth get access only through WithData/FromContext.
type dataContextKey struct{}

// WithData stores the authenticated user's Data on the context. Called by
// cmd/server/main.go's requireAuth middleware right after a successful
// Validate, so downstream handlers (like CreateRep, which needs to confirm
// the caller is actually a SuperAdmin) can retrieve it.
func WithData(ctx context.Context, d *Data) context.Context {
	return context.WithValue(ctx, dataContextKey{}, d)
}

// FromContext retrieves the Data stored by WithData, or nil if none is
// present (e.g. called from a public, non-authenticated endpoint).
func FromContext(ctx context.Context) *Data {
	d, _ := ctx.Value(dataContextKey{}).(*Data)
	return d
}

// IsPrivileged reports whether the caller is an internal role (SuperAdmin /
// Admin / Rep) allowed to see full records. Guests and partners are NOT
// privileged — the read handlers hand them sanitized data (see StripSensitive)
// so a scraped guest token yields only what the UI displays.
func IsPrivileged(ctx context.Context) bool {
	d := FromContext(ctx)
	if d == nil || d.User == nil {
		return false
	}
	switch d.User.Role {
	case "SuperAdmin", "Admin", "Rep":
		return true
	}
	return false
}

// ActorLabel returns a short "email (Role)" label for the authenticated caller,
// or "" if none. Used to record who submitted flagged content, without other
// packages needing to reach into the auth context internals.
func ActorLabel(ctx context.Context) string {
	d := FromContext(ctx)
	if d == nil || d.User == nil {
		return ""
	}
	label := d.User.Email
	if d.User.Role != "" {
		if label != "" {
			label += " "
		}
		label += "(" + d.User.Role + ")"
	}
	return label
}

// Validate resolves a bearer token to the signed-in user, or returns an
// *errs.Error with code Unauthenticated. The HTTP middleware (see
// cmd/server/main.go) calls this for every route that previously carried the
// Encore `auth` tag.
//
// Every text/nullable-bigint column below is COALESCE'd — the exact bug class
// already hit once for accommodations (a NULL column crashing row.Scan) would
// otherwise resurface here immediately, since profile_type/entity_type/area/
// municipality/accommodation_id/entity_id are all nullable and unset for most
// logins (e.g. a LocalGuest row has no accommodation_id or entity_id at all).
// sessionCache keeps the token -> user lookup out of Postgres on repeated
// requests. Every authenticated call validates its token, so under load this is
// the single busiest query; a short TTL bounds how long a signed-out or changed
// session stays accepted (seconds), which is fine for this app.
var sessionCache = cache.NewTTL[string, appdb.User](30 * time.Second)

func Validate(ctx context.Context, authorization string) (*Data, error) {
	token := strings.TrimPrefix(authorization, "Bearer ")
	if token == "" {
		return nil, &errs.Error{Code: errs.Unauthenticated, Message: "missing bearer token"}
	}

	u, err := sessionCache.Get(token, func() (appdb.User, error) {
		var u appdb.User
		err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT u.id, u.email, u.role,
		       COALESCE(u.profile_type, '') as profile_type,
		       COALESCE(u.accommodation_id, 0) as accommodation_id,
		       COALESCE(u.entity_type, '') as entity_type,
		       COALESCE(u.entity_id, 0) as entity_id,
		       COALESCE(u.area, '') as area,
		       COALESCE(u.municipality, '') as municipality,
		       COALESCE(u.postal_code, '') as postal_code
		FROM sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.token = $1`, token,
		).Scan(&u.ID, &u.Email, &u.Role, &u.ProfileType, &u.AccommodationID, &u.EntityType, &u.EntityID, &u.Area, &u.Municipality, &u.PostalCode)
		return u, err
	})
	if err != nil {
		if isNoRows(err) {
			return nil, &errs.Error{Code: errs.Unauthenticated, Message: "invalid or expired token"}
		}
		return nil, err
	}

	user := u
	return &Data{UserID: user.ID, User: &user}, nil
}

// ---- Login endpoints --------------------------------------------------------

type LoginResponse struct {
	Token string      `json:"token"`
	User  *appdb.User `json:"user"`
}

type AccessCodeLoginRequest struct {
	AccessCode string `json:"accessCode"`
	// AsPartner is set when the code is entered on the Business/Service Partner
	// panel. An accommodation code then resolves to a Partner session (so the
	// owner lands on the Partner profile page) instead of a Guest session.
	AsPartner bool `json:"asPartner"`
}

// AccessCodeLogin resolves a QR/profile-reference code (guest login at an
// accommodation, restaurant, service, or attraction) or a partner access code
// (see PartnerAccessCodeDisplay.tsx) into a session.
//
//encore:api public method=POST path=/auth/access-code-login
func AccessCodeLogin(ctx context.Context, req *AccessCodeLoginRequest) (*LoginResponse, error) {
	code := strings.ToUpper(strings.TrimSpace(req.AccessCode))
	if code == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "access code is required"}
	}

	match, err := findByAccessCode(ctx, code)
	if err != nil {
		return nil, err
	}
	if match == nil {
		return nil, &errs.Error{Code: errs.NotFound, Message: "invalid or expired access code"}
	}
	// On the Partner panel, an accommodation signs in as a Partner so it reaches
	// the Partner profile page (where it edits with its Edit Code), exactly like
	// restaurants / services / attractions.
	if req.AsPartner && match.ProfileType == "accommodation" {
		match.Role = "Partner"
		match.EntityType = "accommodation"
		match.EntityID = match.AccommodationID
	}
	return issueSession(ctx, match)
}

// findByAccessCode searches every entity type for a matching profile
// reference code or (for partners) active partner code. Accommodations now
// live in Postgres (Phase 5) so that lookup is a real query; restaurants/
// services/attractions are still the in-memory appdb.DB store until they
// migrate too. Returns a *new*, not-yet-persisted appdb.User — the caller
// (issueSession) is responsible for assigning it an ID and saving it.
func findByAccessCode(ctx context.Context, code string) (*appdb.User, error) {
	var accID int64
	var accName string
	err := appdb.SQLDB.QueryRowContext(ctx,
		`SELECT id, name FROM accommodations WHERE upper(profile_reference_code) = upper($1)`, code,
	).Scan(&accID, &accName)
	if err == nil {
		return &appdb.User{Email: "guest@" + accName, Role: "Guest", ProfileType: "accommodation", AccommodationID: accID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	var restID int64
	var restName string
	err = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, name FROM restaurants
		WHERE upper(profile_reference_code) = upper($1)
		   OR (partner_code_active AND upper(partner_code) = upper($1))`, code,
	).Scan(&restID, &restName)
	if err == nil {
		return &appdb.User{Email: "partner@" + restName, Role: "Partner", ProfileType: "restaurant", EntityType: "restaurant", EntityID: restID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	var svcID int64
	var svcName string
	err = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, name FROM services
		WHERE upper(profile_reference_code) = upper($1)
		   OR (partner_code_active AND upper(partner_code) = upper($1))`, code,
	).Scan(&svcID, &svcName)
	if err == nil {
		return &appdb.User{Email: "partner@" + svcName, Role: "Partner", ProfileType: "service", EntityType: "service", EntityID: svcID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	var retID int64
	var retName string
	err = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, name FROM retail
		WHERE upper(profile_reference_code) = upper($1)
		   OR (partner_code_active AND upper(partner_code) = upper($1))`, code,
	).Scan(&retID, &retName)
	if err == nil {
		return &appdb.User{Email: "partner@" + retName, Role: "Partner", ProfileType: "retail", EntityType: "retail", EntityID: retID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	var npID int64
	var npName string
	err = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, name FROM nonprofits
		WHERE upper(profile_reference_code) = upper($1)
		   OR (partner_code_active AND upper(partner_code) = upper($1))`, code,
	).Scan(&npID, &npName)
	if err == nil {
		return &appdb.User{Email: "partner@" + npName, Role: "Partner", ProfileType: "nonprofit", EntityType: "nonprofit", EntityID: npID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	var attID int64
	var attName string
	err = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, name FROM attractions
		WHERE upper(profile_reference_code) = upper($1)
		   OR (partner_code_active AND upper(partner_code) = upper($1))`, code,
	).Scan(&attID, &attName)
	if err == nil {
		return &appdb.User{Email: "partner@" + attName, Role: "Partner", ProfileType: "attraction", EntityType: "attraction", EntityID: attID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	// Estate agencies / agents sign in with their profile_reference_code too, so
	// the owner reaches their Partner portal (editing gated by the Edit Code).
	var eagID int64
	var eagName string
	err = appdb.SQLDB.QueryRowContext(ctx,
		`SELECT id, name FROM estate_agencies WHERE upper(profile_reference_code) = upper($1)`, code,
	).Scan(&eagID, &eagName)
	if err == nil {
		return &appdb.User{Email: "partner@" + eagName, Role: "Partner", ProfileType: "estate_agency", EntityType: "estate_agency", EntityID: eagID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	var eatID int64
	var eatName string
	err = appdb.SQLDB.QueryRowContext(ctx,
		`SELECT id, name FROM estate_agents WHERE upper(profile_reference_code) = upper($1)`, code,
	).Scan(&eatID, &eatName)
	if err == nil {
		return &appdb.User{Email: "partner@" + eatName, Role: "Partner", ProfileType: "estate_agent", EntityType: "estate_agent", EntityID: eatID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	return nil, nil
}

type SecondaryLoginRequest struct {
	PartnerName string `json:"partnerName"`
	Address     string `json:"address"`
	Province    string `json:"province"`
	Area        string `json:"area"`
}

// SecondaryLogin matches a holiday guest to their accommodation, or a partner
// to their business, by name + address + province (the "secondary" method
// shown on LoginPage.tsx when the user doesn't have their code handy).
//
//encore:api public method=POST path=/auth/secondary-login
func SecondaryLogin(ctx context.Context, req *SecondaryLoginRequest) (*LoginResponse, error) {
	name := strings.TrimSpace(req.PartnerName)
	if name == "" || strings.TrimSpace(req.Address) == "" || req.Province == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "name, address, and province are required"}
	}

	match, err := findByNameAddressProvince(ctx, name, req.Address, req.Province)
	if err != nil {
		return nil, err
	}
	if match == nil {
		return nil, &errs.Error{Code: errs.NotFound, Message: "no matching partner or accommodation found"}
	}
	return issueSession(ctx, match)
}

func findByNameAddressProvince(ctx context.Context, name, address, province string) (*appdb.User, error) {
	var accID int64
	var accName string
	err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, name FROM accommodations
		WHERE lower(trim(name)) = lower($1) AND lower(trim(address)) = lower($2) AND lower(province) = lower($3)`,
		name, strings.TrimSpace(address), province,
	).Scan(&accID, &accName)
	if err == nil {
		return &appdb.User{Email: "guest@" + accName, Role: "Guest", ProfileType: "accommodation", AccommodationID: accID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	var restID int64
	var restName string
	err = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, name FROM restaurants
		WHERE lower(trim(name)) = lower($1) AND lower(trim(address)) = lower($2) AND lower(province) = lower($3)`,
		name, strings.TrimSpace(address), province,
	).Scan(&restID, &restName)
	if err == nil {
		return &appdb.User{Email: "partner@" + restName, Role: "Partner", ProfileType: "restaurant", EntityType: "restaurant", EntityID: restID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	var svcID int64
	var svcName string
	err = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, name FROM services
		WHERE lower(trim(name)) = lower($1) AND lower(trim(address)) = lower($2) AND lower(province) = lower($3)`,
		name, strings.TrimSpace(address), province,
	).Scan(&svcID, &svcName)
	if err == nil {
		return &appdb.User{Email: "partner@" + svcName, Role: "Partner", ProfileType: "service", EntityType: "service", EntityID: svcID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	var retID int64
	var retName string
	err = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, name FROM retail
		WHERE lower(trim(name)) = lower($1) AND lower(trim(address)) = lower($2) AND lower(province) = lower($3)`,
		name, strings.TrimSpace(address), province,
	).Scan(&retID, &retName)
	if err == nil {
		return &appdb.User{Email: "partner@" + retName, Role: "Partner", ProfileType: "retail", EntityType: "retail", EntityID: retID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	var npID int64
	var npName string
	err = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, name FROM nonprofits
		WHERE lower(trim(name)) = lower($1) AND lower(trim(address)) = lower($2) AND lower(province) = lower($3)`,
		name, strings.TrimSpace(address), province,
	).Scan(&npID, &npName)
	if err == nil {
		return &appdb.User{Email: "partner@" + npName, Role: "Partner", ProfileType: "nonprofit", EntityType: "nonprofit", EntityID: npID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	var attID int64
	var attName string
	err = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, name FROM attractions
		WHERE lower(trim(name)) = lower($1) AND lower(trim(address)) = lower($2) AND lower(province) = lower($3)`,
		name, strings.TrimSpace(address), province,
	).Scan(&attID, &attName)
	if err == nil {
		return &appdb.User{Email: "partner@" + attName, Role: "Partner", ProfileType: "attraction", EntityType: "attraction", EntityID: attID}, nil
	}
	if !isNoRows(err) {
		return nil, err
	}

	return nil, nil
}

type LocalGuestLoginRequest struct {
	// Cell is the local's mobile number and their sign-in identity (the same
	// key the stamp-card system uses). Email is legacy/optional and only used
	// as a fallback for older clients or pre-existing email-only locals.
	Cell       string `json:"cell,omitempty"`
	Email      string `json:"email,omitempty"`
	Province   string `json:"province"`
	Area       string `json:"area,omitempty"`
	PostalCode string `json:"postalCode"`
}

// LocalGuestLogin signs in a local (non-touring) guest by their mobile number,
// used by the "I live here" panel on LoginPage.tsx. Province and postal code are
// optional aids for finding nearby places. Reuses the existing user record if
// this number (or, for legacy clients, email) has signed in before.
//
//encore:api public method=POST path=/auth/local-guest-login
func LocalGuestLogin(ctx context.Context, req *LocalGuestLoginRequest) (*LoginResponse, error) {
	cell := normalizePhone(req.Cell)
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if cell == "" && email == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "a mobile number is required"}
	}

	// Locals are identified by their cell number. The email branch is kept so an
	// older client that still sends an email — or a pre-existing email-only local
	// — continues to sign in to the same account.
	var existing *appdb.User
	var err error
	if cell != "" {
		existing, err = findLocalGuestByPhone(ctx, cell)
	} else {
		existing, err = findLocalGuestByEmail(ctx, email)
	}
	if err != nil {
		return nil, err
	}
	if existing != nil {
		if strings.TrimSpace(req.PostalCode) != "" {
			existing.PostalCode = req.PostalCode
		}
		if cell != "" {
			existing.Phone = cell
		}
		return issueSession(ctx, existing)
	}

	return issueSession(ctx, &appdb.User{Email: email, Phone: cell, Role: "LocalGuest", Area: req.Area, PostalCode: req.PostalCode})
}

// normalizePhone reduces a cell number to the canonical 0XXXXXXXXX digit form so
// the same local matches however the number was typed (+27 and 0-prefixed forms
// collapse). Mirrors app/loyalty's normalizer so a local's sign-in key lines up
// with their stamp-card key.
func normalizePhone(s string) string {
	var b strings.Builder
	for _, r := range s {
		if r >= '0' && r <= '9' {
			b.WriteRune(r)
		}
	}
	d := b.String()
	if strings.HasPrefix(d, "27") && len(d) == 11 {
		d = "0" + d[2:]
	}
	return d
}

func findLocalGuestByPhone(ctx context.Context, phone string) (*appdb.User, error) {
	var u appdb.User
	err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, COALESCE(email, '') as email, role,
		       COALESCE(profile_type, '') as profile_type,
		       COALESCE(accommodation_id, 0) as accommodation_id,
		       COALESCE(entity_type, '') as entity_type,
		       COALESCE(entity_id, 0) as entity_id,
		       COALESCE(area, '') as area,
		       COALESCE(municipality, '') as municipality,
		       COALESCE(postal_code, '') as postal_code,
		       COALESCE(phone, '') as phone
		FROM users WHERE role = 'LocalGuest' AND phone = $1`, phone,
	).Scan(&u.ID, &u.Email, &u.Role, &u.ProfileType, &u.AccommodationID, &u.EntityType, &u.EntityID, &u.Area, &u.Municipality, &u.PostalCode, &u.Phone)
	if err != nil {
		if isNoRows(err) {
			return nil, nil
		}
		return nil, err
	}
	return &u, nil
}

func findLocalGuestByEmail(ctx context.Context, email string) (*appdb.User, error) {
	var u appdb.User
	err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, email, role,
		       COALESCE(profile_type, '') as profile_type,
		       COALESCE(accommodation_id, 0) as accommodation_id,
		       COALESCE(entity_type, '') as entity_type,
		       COALESCE(entity_id, 0) as entity_id,
		       COALESCE(area, '') as area,
		       COALESCE(municipality, '') as municipality,
		       COALESCE(postal_code, '') as postal_code,
		       COALESCE(phone, '') as phone
		FROM users WHERE role = 'LocalGuest' AND lower(email) = lower($1)`, email,
	).Scan(&u.ID, &u.Email, &u.Role, &u.ProfileType, &u.AccommodationID, &u.EntityType, &u.EntityID, &u.Area, &u.Municipality, &u.PostalCode, &u.Phone)
	if err != nil {
		if isNoRows(err) {
			return nil, nil
		}
		return nil, err
	}
	return &u, nil
}

// issueSession assigns the user an ID (if new), persists it, mints a session
// token, and returns the login response. Both users and sessions now live in
// Postgres (see 000002_create_users_sessions.sql) instead of the in-memory
// maps that were wiped on every restart.
func issueSession(ctx context.Context, u *appdb.User) (*LoginResponse, error) {
	if u.ID == 0 {
		var accID, entID sql.NullInt64
		if u.AccommodationID != 0 {
			accID = sql.NullInt64{Int64: u.AccommodationID, Valid: true}
		}
		if u.EntityID != 0 {
			entID = sql.NullInt64{Int64: u.EntityID, Valid: true}
		}

		err := appdb.SQLDB.QueryRowContext(ctx, `
			INSERT INTO users (email, role, profile_type, accommodation_id, entity_type, entity_id, area, municipality, postal_code, phone)
			VALUES ($1, $2, NULLIF($3, ''), $4, NULLIF($5, ''), $6, NULLIF($7, ''), NULLIF($8, ''), NULLIF($9, ''), $10)
			RETURNING id`,
			u.Email, u.Role, u.ProfileType, accID, u.EntityType, entID, u.Area, u.Municipality, u.PostalCode, u.Phone,
		).Scan(&u.ID)
		if err != nil {
			return nil, err
		}
	}

	token := appdb.RandomCode(32)
	if _, err := appdb.SQLDB.ExecContext(ctx,
		`INSERT INTO sessions (token, user_id) VALUES ($1, $2)`, token, u.ID,
	); err != nil {
		return nil, err
	}

	// Best-effort login-event analytics for guests/locals — never blocks login.
	// user_id is recorded (migration 000072) so the Admin Dashboard's "Locals"
	// analytics can show a per-local breakdown, not just the aggregate area.
	if u.Role == "Guest" || u.Role == "LocalGuest" {
		actorType := "holiday_guest"
		if u.Role == "LocalGuest" {
			actorType = "local_guest"
		}
		_, _ = appdb.SQLDB.ExecContext(ctx, `
			INSERT INTO events (event_type, actor_type, area, user_id)
			VALUES ('login', $1, NULLIF($2, ''), $3)`, actorType, u.Area, u.ID)
	}

	return &LoginResponse{Token: token, User: u}, nil
}

// LoginRequest matches AdminLoginPage.tsx's `backend.auth.login({role, email,
// password})` call. Role is accepted but not itself the security check —
// what actually matters is whether the account found by email has
// role == "SuperAdmin" AND the password matches its stored hash.
type LoginRequest struct {
	Role       string `json:"role"`
	Email      string `json:"email"`
	Password   string `json:"password"`
	AccessCode string `json:"accessCode"`
}

// Login is password-based sign-in for SuperAdmin accounts only — the only
// role that uses a password at all. Every other role (Guest, LocalGuest,
// Partner) signs in via access code or one-time email code; see
// AccessCodeLogin, SecondaryLogin, and LocalGuestLogin above.
//
// There is deliberately no self-service registration for this endpoint —
// SuperAdmin accounts are created directly via a migration (with a bcrypt
// hash generated locally by cmd/hashpassword, never a plaintext password),
// not through any API call.
//
//encore:api public method=POST path=/auth/login
func Login(ctx context.Context, req *LoginRequest) (*LoginResponse, error) {
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if email == "" || req.Password == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "email and password are required"}
	}

	var u appdb.User
	err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, email, role, password_hash
		FROM users WHERE role = 'SuperAdmin' AND lower(email) = lower($1)`, email,
	).Scan(&u.ID, &u.Email, &u.Role, &u.PasswordHash)
	if err != nil {
		if isNoRows(err) {
			// Deliberately the same generic message as a wrong password
			// below — don't reveal whether an email exists at all.
			return nil, &errs.Error{Code: errs.Unauthenticated, Message: "invalid email or password"}
		}
		return nil, err
	}

	if u.PasswordHash == "" {
		return nil, &errs.Error{Code: errs.Unauthenticated, Message: "invalid email or password"}
	}
	if err := bcrypt.CompareHashAndPassword([]byte(u.PasswordHash), []byte(req.Password)); err != nil {
		return nil, &errs.Error{Code: errs.Unauthenticated, Message: "invalid email or password"}
	}

	// Second-factor access code. Enforced only when the ADMIN_LOGIN_CODE Fly
	// secret is set — so it can never lock the admin out (it's off until you set
	// it, and you choose the value). Constant-time compare avoids timing leaks.
	if code := strings.TrimSpace(os.Getenv("ADMIN_LOGIN_CODE")); code != "" {
		if subtle.ConstantTimeCompare([]byte(strings.TrimSpace(req.AccessCode)), []byte(code)) != 1 {
			return nil, &errs.Error{Code: errs.Unauthenticated, Message: "invalid access code"}
		}
	}

	return issueSession(ctx, &u)
}

// RepLoginRequest matches the Rep sign-in panel: full name + a rep code
// (e.g. "Rep00000001") instead of a password. Rep accounts are created only
// by a SuperAdmin via CreateRep below — there is no self-service signup.
type RepLoginRequest struct {
	FullName   string `json:"fullName"`
	RepCode    string `json:"repCode"`
	AccessCode string `json:"accessCode"`
}

//encore:api public method=POST path=/auth/rep-login
func RepLogin(ctx context.Context, req *RepLoginRequest) (*LoginResponse, error) {
	fullName := strings.TrimSpace(req.FullName)
	repCode := strings.TrimSpace(req.RepCode)
	if fullName == "" || repCode == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "full name and rep code are required"}
	}

	var u appdb.User
	var repStatus, loginCode string
	err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, email, role, full_name, rep_code, COALESCE(NULLIF(rep_status,''),'Active'), COALESCE(login_code,'')
		FROM users
		WHERE role = 'Rep' AND lower(full_name) = lower($1) AND lower(rep_code) = lower($2)`,
		fullName, repCode,
	).Scan(&u.ID, &u.Email, &u.Role, &u.FullName, &u.RepCode, &repStatus, &loginCode)
	if err != nil {
		if isNoRows(err) {
			// Same generic message either way — don't reveal which part
			// (name vs. code) was wrong.
			return nil, &errs.Error{Code: errs.Unauthenticated, Message: "invalid full name or rep code"}
		}
		return nil, err
	}

	// Approval gate: applications land as "Inactive" (pending) and cannot sign
	// in until a SuperAdmin activates them on the Reps tab.
	if !strings.EqualFold(repStatus, "Active") {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "Your rep application is pending approval. You'll be able to sign in once it's activated."}
	}

	// Access-code second factor. Enforced only when a code has been issued to
	// this rep (login_code non-empty) — so existing reps without one yet are not
	// locked out. New reps get theirs in the activation welcome email.
	if strings.TrimSpace(loginCode) != "" {
		if subtle.ConstantTimeCompare([]byte(strings.TrimSpace(req.AccessCode)), []byte(loginCode)) != 1 {
			return nil, &errs.Error{Code: errs.Unauthenticated, Message: "invalid access code"}
		}
	}

	return issueSession(ctx, &u)
}

// AccLoginRequest is the accountant sign-in: a 12-char access code. It first
// matches per-accountant accounts (registered + activated by a SuperAdmin on
// the Admin Dashboard, each with their own login_code). If no per-person code
// matches, it falls back to the shared code — the bcrypt hash a SuperAdmin
// sets in the Admin Billing tab (accountant_access table), or the
// ACC_ACCESS_CODE env var — so the portal keeps working during the transition.
type AccLoginRequest struct {
	AccessCode string `json:"accessCode"`
}

//encore:api public method=POST path=/auth/acc-login
func AccLogin(ctx context.Context, req *AccLoginRequest) (*LoginResponse, error) {
	code := strings.TrimSpace(req.AccessCode)
	if code == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "access code is required"}
	}

	// Per-accountant accounts first: a SuperAdmin registers accountants on the
	// Admin Dashboard, each gets their own 12-char login_code, and is activated
	// (rep_status='Active') before they can sign in. If the entered code matches
	// an active accountant, sign that specific person in.
	{
		var u appdb.User
		err := appdb.SQLDB.QueryRowContext(ctx, `
			SELECT id, email, role, COALESCE(full_name,'')
			FROM users
			WHERE role = 'Accountant'
			  AND COALESCE(login_code,'') <> ''
			  AND login_code = $1
			  AND COALESCE(rep_status,'Active') = 'Active'
			LIMIT 1`, code,
		).Scan(&u.ID, &u.Email, &u.Role, &u.FullName)
		if err == nil {
			return issueSession(ctx, &u)
		}
		if err != nil && !isNoRows(err) {
			return nil, err
		}
		// If the code matches an accountant who exists but is NOT active, block
		// with a clear message rather than silently falling through to the
		// shared code (which would never match anyway).
		var pendingCount int
		if err := appdb.SQLDB.QueryRowContext(ctx, `
			SELECT count(*) FROM users
			WHERE role = 'Accountant' AND COALESCE(login_code,'') <> ''
			  AND login_code = $1 AND COALESCE(rep_status,'Active') <> 'Active'`, code,
		).Scan(&pendingCount); err == nil && pendingCount > 0 {
			return nil, &errs.Error{Code: errs.Unauthenticated, Message: "this accountant account is not active yet — please contact the administrator"}
		}
	}

	// Prefer the in-app code (bcrypt hash in accountant_access). A blank/absent
	// hash means no admin has set one yet, so we fall back to the env secret.
	var hash string
	err := appdb.SQLDB.QueryRowContext(ctx,
		`SELECT code_hash FROM accountant_access WHERE id = 1`,
	).Scan(&hash)
	if err != nil && !isNoRows(err) {
		return nil, err
	}
	if strings.TrimSpace(hash) != "" {
		if bcrypt.CompareHashAndPassword([]byte(hash), []byte(code)) != nil {
			return nil, &errs.Error{Code: errs.Unauthenticated, Message: "invalid access code"}
		}
	} else {
		expected := strings.TrimSpace(os.Getenv("ACC_ACCESS_CODE"))
		if expected == "" {
			return nil, &errs.Error{Code: errs.Unauthenticated, Message: "accountant access is not configured"}
		}
		if !strings.EqualFold(code, expected) {
			return nil, &errs.Error{Code: errs.Unauthenticated, Message: "invalid access code"}
		}
	}

	// Reuse a single accountant user row across logins rather than creating a
	// new one every time (same idea as the LocalGuest dedupe).
	const accEmail = "accountant@aroundyou.co.za"
	var u appdb.User
	err = appdb.SQLDB.QueryRowContext(ctx,
		`SELECT id, email, role FROM users WHERE role = 'Accountant' AND lower(email) = lower($1)`, accEmail,
	).Scan(&u.ID, &u.Email, &u.Role)
	if err != nil {
		if isNoRows(err) {
			return issueSession(ctx, &appdb.User{Email: accEmail, Role: "Accountant"})
		}
		return nil, err
	}
	return issueSession(ctx, &u)
}

// SetAccCodeRequest carries a new accountant sign-in code from the Admin
// Billing tab. The plaintext code is hashed here and never stored as-is.
type SetAccCodeRequest struct {
	Code string `json:"code"`
}

type SetAccCodeResponse struct {
	OK bool `json:"ok"`
}

// SetAccCode lets a SuperAdmin set/rotate the accountant access code. Stores a
// bcrypt hash in accountant_access (single row). SuperAdmin only.
//
//encore:api auth method=POST path=/auth/acc-code/set
func SetAccCode(ctx context.Context, req *SetAccCodeRequest) (*SetAccCodeResponse, error) {
	data := FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can set the accountant code"}
	}
	code := strings.TrimSpace(req.Code)
	if len(code) < 12 {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "the access code must be at least 12 characters"}
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(code), bcrypt.DefaultCost)
	if err != nil {
		return nil, err
	}
	if _, err := appdb.SQLDB.ExecContext(ctx, `
		INSERT INTO accountant_access (id, code_hash, updated_at, updated_by)
		VALUES (1, $1, now(), $2)
		ON CONFLICT (id) DO UPDATE
		SET code_hash = excluded.code_hash, updated_at = now(), updated_by = excluded.updated_by`,
		string(hash), data.User.Email,
	); err != nil {
		return nil, err
	}
	return &SetAccCodeResponse{OK: true}, nil
}

// AccCodeStatusResponse describes whether an accountant code is configured,
// without ever revealing the code. "source" is "in-app" when a SuperAdmin has
// set one here, "fly-secret" when only the ACC_ACCESS_CODE env var is set, or
// "none" when neither is configured.
type AccCodeStatusResponse struct {
	IsSet     bool   `json:"isSet"`
	Source    string `json:"source"`
	UpdatedAt string `json:"updatedAt"`
	UpdatedBy string `json:"updatedBy"`
}

// AccCodeStatus reports whether the accountant code is configured. SuperAdmin only.
//
//encore:api auth method=GET path=/auth/acc-code/status
func AccCodeStatus(ctx context.Context) (*AccCodeStatusResponse, error) {
	data := FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view the accountant code status"}
	}
	var hash, updatedBy string
	var updatedAt string
	err := appdb.SQLDB.QueryRowContext(ctx,
		`SELECT code_hash, COALESCE(to_char(updated_at, 'YYYY-MM-DD'), ''), updated_by FROM accountant_access WHERE id = 1`,
	).Scan(&hash, &updatedAt, &updatedBy)
	if err != nil && !isNoRows(err) {
		return nil, err
	}
	if strings.TrimSpace(hash) != "" {
		return &AccCodeStatusResponse{IsSet: true, Source: "in-app", UpdatedAt: updatedAt, UpdatedBy: updatedBy}, nil
	}
	if strings.TrimSpace(os.Getenv("ACC_ACCESS_CODE")) != "" {
		return &AccCodeStatusResponse{IsSet: true, Source: "fly-secret"}, nil
	}
	return &AccCodeStatusResponse{IsSet: false, Source: "none"}, nil
}

// ---- Per-accountant accounts (SuperAdmin-managed, mirror the Rep flow) ------
//
// An accountant is a users row with role='Accountant' and a non-empty
// login_code (the 12-char access code they sign in with). They are created
// Inactive; a SuperAdmin activates them, which emails a welcome with the code.
// rep_status doubles as the accountant's Active/Inactive status and rep_email
// as their contact email — reusing the existing columns, no new schema.

type Accountant struct {
	ID         int64  `json:"id"`
	FullName   string `json:"fullName"`
	Email      string `json:"email"`
	Status     string `json:"status"`
	AccessCode string `json:"accessCode"` // 12-char login code (SuperAdmin view)
}

type CreateAccountantRequest struct {
	FullName string `json:"fullName"`
	Email    string `json:"email"`
}

type CreateAccountantResponse struct {
	FullName   string `json:"fullName"`
	AccessCode string `json:"accessCode"`
}

// CreateAccountant is SuperAdmin-only. It creates an Inactive accountant with a
// 12-char access code; the code is emailed to them when the SuperAdmin
// activates the account (see UpdateAccountant).
//
//encore:api auth method=POST path=/auth/create-accountant
func CreateAccountant(ctx context.Context, req *CreateAccountantRequest) (*CreateAccountantResponse, error) {
	data := FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can create accountant accounts"}
	}

	fullName := strings.TrimSpace(req.FullName)
	if fullName == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "full name is required"}
	}
	if err := moderation.BlockError(
		moderation.NamedField{Name: "fullName", Value: fullName},
		moderation.NamedField{Name: "email", Value: req.Email},
	); err != nil {
		return nil, err
	}

	loginCode := appdb.RandomCode(12)
	// Accountants sign in with just their access code — no email login — so this
	// synthetic address only satisfies the users table's NOT NULL email
	// constraint (same pattern as reps). The real contact email goes in rep_email.
	syntheticEmail := "acc-" + strings.ToLower(appdb.RandomCode(10)) + "@accts.aroundyou.internal"

	if _, err := appdb.SQLDB.ExecContext(ctx, `
		INSERT INTO users (email, role, full_name, rep_email, rep_status, login_code)
		VALUES ($1, 'Accountant', $2, NULLIF($3, ''), 'Inactive', $4)`,
		syntheticEmail, fullName, strings.TrimSpace(req.Email), loginCode,
	); err != nil {
		return nil, err
	}

	moderation.ScanAndFlag(ctx, "accountant_onboarding", "accountant", 0, fullName, ActorLabel(ctx),
		moderation.NamedField{Name: "fullName", Value: fullName},
		moderation.NamedField{Name: "email", Value: strings.TrimSpace(req.Email)},
	)

	return &CreateAccountantResponse{FullName: fullName, AccessCode: loginCode}, nil
}

type ListAccountantsResponse struct {
	Accountants []Accountant `json:"accountants"`
}

// ListAccountants is SuperAdmin-only. Only per-person accounts (those with a
// login_code) are returned — the legacy shared-login row, if any, is excluded.
//
//encore:api auth method=GET path=/auth/accountants
func ListAccountants(ctx context.Context) (*ListAccountantsResponse, error) {
	data := FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view accountants"}
	}

	rows, err := appdb.SQLDB.QueryContext(ctx, `
		SELECT id, COALESCE(full_name,''), COALESCE(rep_email,''),
		       COALESCE(rep_status,'Inactive'), COALESCE(login_code,'')
		FROM users
		WHERE role = 'Accountant' AND COALESCE(login_code,'') <> ''
		ORDER BY full_name ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	accountants := []Accountant{}
	for rows.Next() {
		var a Accountant
		if err := rows.Scan(&a.ID, &a.FullName, &a.Email, &a.Status, &a.AccessCode); err != nil {
			return nil, err
		}
		accountants = append(accountants, a)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	return &ListAccountantsResponse{Accountants: accountants}, nil
}

type UpdateAccountantRequest struct {
	ID       int64  `json:"id"`
	FullName string `json:"fullName"`
	Email    string `json:"email"`
	Status   string `json:"status"` // "Active" | "Inactive"
}

// UpdateAccountant is SuperAdmin-only. It edits name/email/status of a
// per-person accountant. Activating (Inactive→Active) emails the welcome with
// their access code. Only rows that are already per-person accounts (login_code
// set) can be updated, so the legacy shared-login row is never touched.
//
//encore:api auth method=POST path=/auth/accountant/update
func UpdateAccountant(ctx context.Context, req *UpdateAccountantRequest) (*Accountant, error) {
	data := FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can update accountants"}
	}
	if req.ID <= 0 {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "id is required"}
	}

	status := strings.TrimSpace(req.Status)
	if status == "" {
		status = "Active"
	}
	if status != "Active" && status != "Inactive" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "status must be 'Active' or 'Inactive'"}
	}

	fullName := strings.TrimSpace(req.FullName)
	if fullName == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "full name is required"}
	}
	if err := moderation.BlockError(
		moderation.NamedField{Name: "fullName", Value: fullName},
		moderation.NamedField{Name: "email", Value: req.Email},
	); err != nil {
		return nil, err
	}

	// Snapshot current state to (a) ensure a login code exists and (b) detect an
	// Inactive→Active transition for the welcome email.
	var curStatus, curLoginCode, curEmail string
	err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT COALESCE(rep_status,''), COALESCE(login_code,''), COALESCE(rep_email,'')
		FROM users WHERE id = $1 AND role = 'Accountant' AND COALESCE(login_code,'') <> ''`, req.ID,
	).Scan(&curStatus, &curLoginCode, &curEmail)
	if isNoRows(err) {
		return nil, &errs.Error{Code: errs.NotFound, Message: "accountant not found"}
	}
	if err != nil {
		return nil, err
	}
	loginCode := strings.TrimSpace(curLoginCode)
	if loginCode == "" {
		loginCode = appdb.RandomCode(12)
	}

	if _, err := appdb.SQLDB.ExecContext(ctx, `
		UPDATE users
		SET full_name  = $2,
		    rep_email  = NULLIF($3, ''),
		    rep_status = $4,
		    login_code = $5
		WHERE id = $1 AND role = 'Accountant'`,
		req.ID, fullName, strings.TrimSpace(req.Email), status, loginCode,
	); err != nil {
		return nil, err
	}

	// On activation, email the welcome with the access code. Best-effort.
	if strings.EqualFold(status, "Active") && !strings.EqualFold(curStatus, "Active") {
		to := strings.TrimSpace(req.Email)
		if to == "" {
			to = curEmail
		}
		if to != "" {
			go func(addr, name, lc string) {
				_ = mailer.Send(addr, "Welcome to Around You — your Accountant access", renderAccountantWelcomeHTML(name, lc))
			}(to, fullName, loginCode)
		}
	}

	return &Accountant{ID: req.ID, FullName: fullName, Email: strings.TrimSpace(req.Email), Status: status, AccessCode: loginCode}, nil
}

// renderAccountantWelcomeHTML is the email an accountant receives when a
// SuperAdmin activates their account — it carries their sign-in access code.
func renderAccountantWelcomeHTML(fullName, loginCode string) string {
	esc := htmlpkg.EscapeString
	name := strings.TrimSpace(fullName)
	if name == "" {
		name = "there"
	}
	return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;color:#1a1f2e;">` +
		`<h2 style="color:#159a53;margin:0 0 10px;">Welcome to Around You!</h2>` +
		`<p>Hi ` + esc(name) + `, your accountant account has been activated. Here is your sign-in code — please keep it safe and don't share it.</p>` +
		`<table style="border-collapse:collapse;font-size:15px;margin:12px 0;">` +
		`<tr><td style="padding:6px 12px;color:#555;">Full Name</td><td style="padding:6px 12px;"><b>` + esc(name) + `</b></td></tr>` +
		`<tr><td style="padding:6px 12px;color:#555;">Access Code</td><td style="padding:6px 12px;"><b style="font-size:18px;color:#159a53;letter-spacing:1px;">` + esc(loginCode) + `</b></td></tr>` +
		`</table>` +
		`<p>To sign in: open Around You, tap <b>Accountant</b>, then enter your access code.</p>` +
		`<p style="color:#888;font-size:13px;">If you weren't expecting this, please ignore this email.</p>` +
		`</div>`
}

type CreateRepRequest struct {
	FullName string `json:"fullName"`
	Email    string `json:"email"`
}

type CreateRepResponse struct {
	FullName string `json:"fullName"`
	RepCode  string `json:"repCode"`
}

// CreateRep is SuperAdmin-only — checked via FromContext, not just "is this
// caller authenticated at all" (which is all the router's generic auth
// middleware confirms on its own). Generates the next sequential rep code
// (Rep00000001, Rep00000002, ...).
//
//encore:api auth method=POST path=/auth/create-rep
func CreateRep(ctx context.Context, req *CreateRepRequest) (*CreateRepResponse, error) {
	data := FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can create rep accounts"}
	}

	fullName := strings.TrimSpace(req.FullName)
	if fullName == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "full name is required"}
	}
	if err := moderation.BlockError(
		moderation.NamedField{Name: "fullName", Value: fullName},
		moderation.NamedField{Name: "email", Value: req.Email},
	); err != nil {
		return nil, err
	}

	repCode, err := nextRepCode(ctx)
	if err != nil {
		return nil, err
	}

	// Reps don't have a real email (the sign-in form never asks for one) —
	// this synthetic address only exists to satisfy the users table's
	// existing NOT NULL constraint on email, the same pattern already used
	// for Guest/Partner rows created via access-code login.
	email := strings.ToLower(repCode) + "@reps.aroundyou.internal"

	if _, err := appdb.SQLDB.ExecContext(ctx, `
		INSERT INTO users (email, role, full_name, rep_code, rep_email, login_code)
		VALUES ($1, 'Rep', $2, $3, NULLIF($4, ''), $5)`,
		email, fullName, repCode, strings.TrimSpace(req.Email), appdb.RandomCode(12),
	); err != nil {
		return nil, err
	}

	// Screen the rep-onboarding text for profanity/abuse/discrimination. Never
	// blocks — hits become alerts on the Admin Dashboard. entityID 0: reps have
	// no stable numeric entity here, so we key the flag by rep code in subject.
	moderation.ScanAndFlag(ctx, "rep_onboarding", "rep", 0, fullName+" ("+repCode+")", ActorLabel(ctx),
		moderation.NamedField{Name: "fullName", Value: fullName},
		moderation.NamedField{Name: "email", Value: strings.TrimSpace(req.Email)},
	)

	return &CreateRepResponse{FullName: fullName, RepCode: repCode}, nil
}

// nextRepCode finds the highest existing rep code and returns the next one,
// zero-padded to 8 digits (Rep00000001, Rep00000002, ...). Fixed-width
// padding means ORDER BY rep_code DESC sorts correctly as plain text, since
// every code is always the same length.
func nextRepCode(ctx context.Context) (string, error) {
	var lastCode sql.NullString
	err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT rep_code FROM users
		WHERE role = 'Rep' AND rep_code ~ '^Rep[0-9]+$'
		ORDER BY rep_code DESC LIMIT 1`,
	).Scan(&lastCode)
	if err != nil && !isNoRows(err) {
		return "", err
	}

	n := 0
	if lastCode.Valid {
		if parsed, convErr := strconv.Atoi(strings.TrimPrefix(lastCode.String, "Rep")); convErr == nil {
			n = parsed
		}
	}
	n++
	return "Rep" + fmt.Sprintf("%08d", n), nil
}

// validTeamLeaderCode checks a self-chosen Team Leader organization code: 2-24
// letters or digits, and never the reserved auto-generated "Rep<digits>"
// namespace.
func validTeamLeaderCode(code string) bool {
	code = strings.TrimSpace(code)
	if len(code) < 2 || len(code) > 24 {
		return false
	}
	if strings.HasPrefix(code, "Rep") {
		rest := code[3:]
		if rest != "" {
			allDigits := true
			for _, r := range rest {
				if r < '0' || r > '9' {
					allDigits = false
					break
				}
			}
			if allDigits {
				return false
			}
		}
	}
	for _, r := range code {
		if !((r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9')) {
			return false
		}
	}
	return true
}

type RepCodeInfoRequest struct {
	Code string `query:"code"`
}

type RepCodeInfoResponse struct {
	Exists       bool   `json:"exists"`
	IsTeamLeader bool   `json:"isTeamLeader"`
	Name         string `json:"name"`
}

// RepCodeInfo is public: the Rep Application form calls it to detect whether an
// entered upline code belongs to a Team Leader organization, so staff signing up
// under that organization do not enter banking details.
//
//encore:api public method=GET path=/auth/rep-code-info
func RepCodeInfo(ctx context.Context, req *RepCodeInfoRequest) (*RepCodeInfoResponse, error) {
	resp := &RepCodeInfoResponse{}
	code := strings.TrimSpace(req.Code)
	if code == "" {
		return resp, nil
	}
	var isTL bool
	var name string
	err := appdb.SQLDB.QueryRowContext(ctx,
		`SELECT is_team_leader, COALESCE(full_name,'') FROM users WHERE role='Rep' AND lower(rep_code)=lower($1) LIMIT 1`, code,
	).Scan(&isTL, &name)
	if isNoRows(err) {
		return resp, nil
	}
	if err != nil {
		return nil, err
	}
	resp.Exists = true
	resp.IsTeamLeader = isTL
	resp.Name = name
	return resp, nil
}

// ---- Self-service Rep Application (public, from the Rep Sign In page) --------

// Where completed applications are emailed for your records. Change if needed.
const repApplicationRecipient = "accounts@aroundyou.co.za"

// applicationCC is copied on every Partner/Rep application email and on the rep
// activation welcome, so this inbox has a record of all rep/partner comms.
const applicationCC = "app.aroundyou@gmail.com"

type RepApplicationRequest struct {
	FullName           string `json:"fullName"`
	IDNumber           string `json:"idNumber"`
	IDDocument         string `json:"idDocument,omitempty"` // data URL of the SA ID/passport copy
	DateOfBirth        string `json:"dateOfBirth"`
	Phone              string `json:"phone"`
	Email              string `json:"email"`
	ResidentialAddress string `json:"residentialAddress"`
	PostalCode         string `json:"postalCode"`
	Province           string `json:"province"`
	Region             string `json:"region"`
	TaxNumber          string `json:"taxNumber"`
	VatNumber          string `json:"vatNumber"`
	BankAccountName    string `json:"bankAccountName"`
	BankName           string `json:"bankName"`
	BankAccountNumber  string `json:"bankAccountNumber"`
	BankBranchCode     string `json:"bankBranchCode"`
	BankAccountType    string `json:"bankAccountType"`
	UplineRepCode      string `json:"uplineRepCode"`
	PopiaConsent       bool   `json:"popiaConsent"`
	AgreementConsent   bool   `json:"agreementConsent"`
	SignatureName      string `json:"signatureName"`
	IsTeamLeader       bool   `json:"isTeamLeader"`   // org applying as a Team Leader
	TeamLeaderCode     string `json:"teamLeaderCode"` // the org's chosen code, e.g. "Care"
}

type RepApplicationResponse struct {
	FullName string `json:"fullName"`
	RepCode  string `json:"repCode"`
}

// SubmitRepApplication is public (reached from the Rep Sign In page). It
// generates the next Rep Code, creates the Rep account so the applicant can
// immediately sign in, and emails the full application to the administrator
// to keep on file. Individuals only — no company fields.
//
//encore:api method=POST path=/auth/rep-application
func SubmitRepApplication(ctx context.Context, req *RepApplicationRequest) (*RepApplicationResponse, error) {
	fullName := strings.TrimSpace(req.FullName)
	upline := strings.TrimSpace(req.UplineRepCode)
	isTL := req.IsTeamLeader
	customCode := strings.TrimSpace(req.TeamLeaderCode)

	// If the upline code belongs to a Team Leader organization, this applicant
	// is staff signing up under that organization: their commissions are paid to
	// the organization's bank account, so they provide no banking details.
	uplineIsTL := false
	if upline != "" {
		var tl sql.NullBool
		if lerr := appdb.SQLDB.QueryRowContext(ctx,
			`SELECT is_team_leader FROM users WHERE role='Rep' AND lower(rep_code)=lower($1) LIMIT 1`, upline,
		).Scan(&tl); lerr != nil && !isNoRows(lerr) {
			return nil, lerr
		} else if tl.Valid {
			uplineIsTL = tl.Bool
		}
	}
	// A Team Leader org keeps its own banking (commissions are paid there); a
	// staff member signing up under a Team Leader provides none.
	collectBanking := !(uplineIsTL && !isTL)

	// All fields are required except SARS tax number, VAT number and the
	// recruiting rep (upline) code. Banking is required only when we collect it.
	// Validate server-side so the rules hold even if the form is bypassed.
	required := []struct{ label, value string }{
		{"Full legal name", req.FullName},
		{"SA ID / Passport number", req.IDNumber},
		{"Date of birth", req.DateOfBirth},
		{"Mobile", req.Phone},
		{"Email", req.Email},
		{"Residential address", req.ResidentialAddress},
		{"Postal code", req.PostalCode},
		{"Province", req.Province},
		{"Region", req.Region},
		{"Signature", req.SignatureName},
	}
	if collectBanking {
		required = append(required,
			struct{ label, value string }{"Bank account holder", req.BankAccountName},
			struct{ label, value string }{"Bank", req.BankName},
			struct{ label, value string }{"Account type", req.BankAccountType},
			struct{ label, value string }{"Account number", req.BankAccountNumber},
			struct{ label, value string }{"Branch code", req.BankBranchCode},
		)
	}
	if isTL {
		if customCode == "" {
			return nil, &errs.Error{Code: errs.InvalidArgument, Message: "Team Leader code is required"}
		}
		if !validTeamLeaderCode(customCode) {
			return nil, &errs.Error{Code: errs.InvalidArgument, Message: "Team Leader code must be 2-24 letters or digits and cannot be a reserved Rep code"}
		}
	}
	for _, f := range required {
		if strings.TrimSpace(f.value) == "" {
			return nil, &errs.Error{Code: errs.InvalidArgument, Message: f.label + " is required"}
		}
	}
	if !req.PopiaConsent || !req.AgreementConsent {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "please accept the POPIA consent and the commission agreement to apply"}
	}
	if err := moderation.BlockError(
		moderation.NamedField{Name: "fullName", Value: fullName},
	); err != nil {
		return nil, err
	}

	// Duplicate guard: a person's ID number (and email) uniquely identify them,
	// so refuse a second application that matches an existing rep. This stops
	// double-submits (a second tap on Submit, a page refresh, or re-applying)
	// from creating multiple rep records for the same person.
	idNum := strings.TrimSpace(req.IDNumber)
	repEmail := strings.TrimSpace(req.Email)
	var dupCount int
	if err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT count(*) FROM users
		WHERE role = 'Rep'
		  AND (
		        (COALESCE(id_number,'') <> '' AND lower(id_number) = lower($1))
		     OR (COALESCE(rep_email,'') <> '' AND lower(rep_email) = lower($2))
		      )`, idNum, repEmail,
	).Scan(&dupCount); err != nil {
		return nil, err
	}
	if dupCount > 0 {
		return nil, &errs.Error{Code: errs.AlreadyExists, Message: "An application with this ID number or email already exists. If you've already applied, please wait for it to be reviewed or contact Around You — there's no need to apply again."}
	}

	var repCode string
	if isTL {
		// Team Leader organizations choose their own code (e.g. "Care").
		// Enforce case-insensitive uniqueness against every existing rep code.
		var taken int
		if cerr := appdb.SQLDB.QueryRowContext(ctx,
			`SELECT count(*) FROM users WHERE role='Rep' AND lower(rep_code)=lower($1)`, customCode,
		).Scan(&taken); cerr != nil {
			return nil, cerr
		}
		if taken > 0 {
			return nil, &errs.Error{Code: errs.AlreadyExists, Message: "That Team Leader code is already taken - please choose another."}
		}
		repCode = customCode
	} else {
		var genErr error
		repCode, genErr = nextRepCode(ctx)
		if genErr != nil {
			return nil, genErr
		}
	}
	loginEmail := strings.ToLower(repCode) + "@reps.aroundyou.internal"
	// 12-char access code, issued now and emailed to the rep when a SuperAdmin
	// activates them (see UpdateRep). Kept on file until then.
	loginCode := appdb.RandomCode(12)

	// Store the SA ID / passport copy (if supplied) in the PRIVATE rep-documents
	// bucket. Best-effort: a storage hiccup must not block a valid application —
	// the admin can request the document later if it's missing.
	idDocPath := ""
	if strings.TrimSpace(req.IDDocument) != "" {
		if fn, upErr := storage.UploadPrivate(ctx, req.IDDocument, storage.RepDocumentBucket); upErr != nil {
			log.Printf("rep application %s: ID document upload failed: %v", repCode, upErr)
		} else {
			idDocPath = fn
		}
	}

	// Banking: blanked for a staff member signing up under a Team Leader (their
	// commissions are paid to the organization's account).
	bankHolder := strings.TrimSpace(req.BankAccountName)
	bankNm := strings.TrimSpace(req.BankName)
	bankAcc := strings.TrimSpace(req.BankAccountNumber)
	bankBranch := strings.TrimSpace(req.BankBranchCode)
	bankType := strings.TrimSpace(req.BankAccountType)
	if !collectBanking {
		bankHolder, bankNm, bankAcc, bankBranch, bankType = "", "", "", "", ""
	}

	// New applications are created Inactive (pending). A SuperAdmin activates
	// them on the Reps tab before the applicant can sign in.
	if _, err := appdb.SQLDB.ExecContext(ctx, `
		INSERT INTO users (email, role, full_name, rep_code, rep_email, upline_rep_code, rep_status,
		   id_number, login_code, phone, residential_address, province, postal_code,
		   date_of_birth, tax_number, vat_number,
		   bank_account_name, bank_name, bank_account_number, bank_branch_code, bank_account_type,
		   id_document_path, region, is_team_leader)
		VALUES ($1, 'Rep', $2, $3, NULLIF($4,''), NULLIF($5,''), 'Inactive',
		   $6, $7, $8, $9, NULLIF($10,''), $11,
		   $12, $13, $14, $15, $16, $17, $18, $19,
		   NULLIF($20,''), NULLIF($21,''), $22)`,
		loginEmail, fullName, repCode, strings.TrimSpace(req.Email), upline, strings.TrimSpace(req.IDNumber), loginCode,
		strings.TrimSpace(req.Phone), strings.TrimSpace(req.ResidentialAddress), strings.TrimSpace(req.Province), strings.TrimSpace(req.PostalCode),
		strings.TrimSpace(req.DateOfBirth), strings.TrimSpace(req.TaxNumber), strings.TrimSpace(req.VatNumber),
		bankHolder, bankNm, bankAcc, bankBranch, bankType,
		idDocPath, strings.TrimSpace(req.Region), isTL,
	); err != nil {
		return nil, err
	}

	// Email the completed application (kept on file). Non-blocking. CC the
	// app.aroundyou inbox so it has a copy of every rep application.
	go func() {
		_ = mailer.SendOpts(repApplicationRecipient, "New Rep Application — "+fullName+" ("+repCode+")", renderRepApplicationHTML(req, repCode), "", []string{applicationCC})
	}()

	moderation.ScanAndFlag(ctx, "rep_onboarding", "rep", 0, fullName+" ("+repCode+")", "Rep Application",
		moderation.NamedField{Name: "fullName", Value: fullName},
	)

	return &RepApplicationResponse{FullName: fullName, RepCode: repCode}, nil
}

type RepIDDocumentRequest struct {
	RepCode string `query:"repCode"`
}

type RepIDDocumentResponse struct {
	URL string `json:"url"`
}

// RepIDDocument returns a short-lived signed URL to a rep's stored SA ID /
// passport copy. SuperAdmin/Admin only — the document lives in a private bucket
// and is never publicly reachable.
//
//encore:api auth method=GET path=/auth/rep/id-document
func RepIDDocument(ctx context.Context, req *RepIDDocumentRequest) (*RepIDDocumentResponse, error) {
	d := FromContext(ctx)
	if d == nil || d.User == nil || (d.User.Role != "SuperAdmin" && d.User.Role != "Admin") {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only an admin can view rep documents"}
	}
	code := strings.TrimSpace(req.RepCode)
	if code == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "repCode is required"}
	}
	var path string
	err := appdb.SQLDB.QueryRowContext(ctx,
		"SELECT COALESCE(id_document_path,'') FROM users WHERE role = 'Rep' AND lower(rep_code) = lower($1)",
		code,
	).Scan(&path)
	if err != nil {
		if isNoRows(err) {
			return nil, &errs.Error{Code: errs.NotFound, Message: "rep not found"}
		}
		return nil, err
	}
	if strings.TrimSpace(path) == "" {
		return nil, &errs.Error{Code: errs.NotFound, Message: "no ID document on file for this rep"}
	}
	url, err := storage.SignedURL(ctx, storage.RepDocumentBucket, path, 300)
	if err != nil {
		return nil, err
	}
	return &RepIDDocumentResponse{URL: url}, nil
}

type SetRepIDDocumentRequest struct {
	RepCode    string `json:"repCode"`
	IDDocument string `json:"idDocument"` // data URL of the SA ID/passport copy
}

type SetRepIDDocumentResponse struct {
	OK bool `json:"ok"`
}

// SetRepIDDocument lets a SuperAdmin/Admin upload or replace a rep's SA ID /
// passport copy from the Reps tab. The file goes to the PRIVATE rep-documents
// bucket; only the stored filename is kept on the rep row.
//
//encore:api auth method=POST path=/auth/rep/id-document
func SetRepIDDocument(ctx context.Context, req *SetRepIDDocumentRequest) (*SetRepIDDocumentResponse, error) {
	d := FromContext(ctx)
	if d == nil || d.User == nil || (d.User.Role != "SuperAdmin" && d.User.Role != "Admin") {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only an admin can upload rep documents"}
	}
	code := strings.TrimSpace(req.RepCode)
	if code == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "repCode is required"}
	}
	if strings.TrimSpace(req.IDDocument) == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "a document is required"}
	}
	filename, err := storage.UploadPrivate(ctx, req.IDDocument, storage.RepDocumentBucket)
	if err != nil {
		return nil, err
	}
	res, err := appdb.SQLDB.ExecContext(ctx,
		"UPDATE users SET id_document_path = $1 WHERE role = 'Rep' AND lower(rep_code) = lower($2)",
		filename, code,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, &errs.Error{Code: errs.NotFound, Message: "rep not found"}
	}
	return &SetRepIDDocumentResponse{OK: true}, nil
}

// renderRepWelcomeHTML is the email a rep receives when a SuperAdmin activates
// their account — it carries their sign-in access code.
func renderRepWelcomeHTML(fullName, repCode, loginCode string) string {
	esc := htmlpkg.EscapeString
	name := strings.TrimSpace(fullName)
	if name == "" {
		name = "there"
	}
	return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;color:#1a1f2e;">` +
		`<h2 style="color:#159a53;margin:0 0 10px;">Welcome to Around You!</h2>` +
		`<p>Hi ` + esc(name) + `, your rep account has been activated. Here are your sign-in details — please keep them safe and don't share them.</p>` +
		`<table style="border-collapse:collapse;font-size:15px;margin:12px 0;">` +
		`<tr><td style="padding:6px 12px;color:#555;">Full Name</td><td style="padding:6px 12px;"><b>` + esc(name) + `</b></td></tr>` +
		`<tr><td style="padding:6px 12px;color:#555;">Rep Code</td><td style="padding:6px 12px;"><b>` + esc(repCode) + `</b></td></tr>` +
		`<tr><td style="padding:6px 12px;color:#555;">Access Code</td><td style="padding:6px 12px;"><b style="font-size:18px;color:#159a53;letter-spacing:1px;">` + esc(loginCode) + `</b></td></tr>` +
		`</table>` +
		`<p>To sign in: open Around You, tap <b>Rep</b>, then enter your full name, rep code and access code.</p>` +
		repMarketingQRHTML(repCode) +
		`<p style="color:#888;font-size:13px;">If you didn't apply to be an Around You rep, please ignore this email.</p>` +
		`</div>`
}

// repMarketingQRHTML builds the rep's personal recruiting QR (black background,
// lumo-green, matching the app). It links to the Partner application pre-tagged
// with the rep's code, so every partner who applies via it is credited to them.
// Reps print it / share it / put it on a vehicle decal.
func repMarketingQRHTML(repCode string) string {
	code := strings.TrimSpace(repCode)
	if code == "" {
		return ""
	}
	applyURL := "https://aroundyou.co.za/apply?rep=" + url.QueryEscape(code)
	qrSrc := "https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=10&bgcolor=000000&color=39FF14&data=" + url.QueryEscape(applyURL)
	return `<hr style="margin:22px 0;border:none;border-top:1px solid #e5e7eb"/>` +
		`<h3 style="margin:0 0 8px;color:#159a53;">Your personal QR code — market Around You</h3>` +
		`<p style="margin:0 0 10px;">Print this, share it, or put it on a vehicle decal. Anyone who scans it lands on the Partner application already linked to you, so every partner they sign up is credited to your rep code.</p>` +
		`<img src="` + qrSrc + `" alt="Your recruiting QR code" width="200" height="200" style="border:2px solid #39FF14;border-radius:8px;background:#000;"/>` +
		`<p style="font-size:12px;color:#888;margin:6px 0 0;">Your link: ` + htmlpkg.EscapeString(applyURL) + `</p>`
}

func renderRepApplicationHTML(r *RepApplicationRequest, repCode string) string {
	esc := htmlpkg.EscapeString
	row := func(k, v string) string {
		if strings.TrimSpace(v) == "" {
			v = "—"
		}
		return `<tr><td style="padding:5px 12px;color:#555;border-bottom:1px solid #eee;">` + esc(k) +
			`</td><td style="padding:5px 12px;border-bottom:1px solid #eee;"><b>` + esc(v) + `</b></td></tr>`
	}
	yesno := func(b bool) string {
		if b {
			return "Yes"
		}
		return "No"
	}
	return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;color:#1a1f2e;">` +
		`<h2 style="margin:0 0 6px;">New Rep Application</h2>` +
		`<p style="margin:0 0 14px;">Generated Rep Code: <b style="font-size:18px;color:#159a53;">` + esc(repCode) + `</b></p>` +
		`<table style="border-collapse:collapse;font-size:14px;width:100%;">` +
		row("Full name", r.FullName) +
		row("ID number", r.IDNumber) +
		row("Date of birth", r.DateOfBirth) +
		row("Mobile", r.Phone) +
		row("Email", r.Email) +
		row("Residential address", r.ResidentialAddress) +
		row("Postal code", r.PostalCode) +
		row("Province", r.Province) +
		row("Region", r.Region) +
		row("SARS tax number", r.TaxNumber) +
		row("VAT number", r.VatNumber) +
		row("Bank account holder", r.BankAccountName) +
		row("Bank", r.BankName) +
		row("Account number", r.BankAccountNumber) +
		row("Branch code", r.BankBranchCode) +
		row("Account type", r.BankAccountType) +
		row("Recruiting rep (upline)", r.UplineRepCode) +
		row("POPIA consent", yesno(r.PopiaConsent)) +
		row("Commission agreement accepted", yesno(r.AgreementConsent)) +
		row("Signature (typed)", r.SignatureName) +
		`</table>` +
		`<p style="color:#777;font-size:12px;margin-top:14px;">Individual commission-only applicant. Verify ID, tax and banking details before first payout.</p>` +
		`</div>`
}

type Rep struct {
	ID                 int64  `json:"id"`
	FullName           string `json:"fullName"`
	RepCode            string `json:"repCode"`
	UplineRepCode      string `json:"uplineRepCode"`
	IsTeamLeader       bool   `json:"isTeamLeader"`
	Region             string `json:"region"`
	Province           string `json:"province"`
	Status             string `json:"status"`
	Email              string `json:"email"`
	AccessCode         string `json:"accessCode"` // 12-char login code (SuperAdmin view, for reveal/resend)
	IDNumber           string `json:"idNumber"`
	Phone              string `json:"phone"`
	ResidentialAddress string `json:"residentialAddress"`
	PostalCode         string `json:"postalCode"`
	BankAccountName    string `json:"bankAccountName"`
	BankName           string `json:"bankName"`
	BankAccountNumber  string `json:"bankAccountNumber"`
	BankBranchCode     string `json:"bankBranchCode"`
	BankAccountType    string `json:"bankAccountType"`

	// Set only by UpdateRep when an activation welcome email was attempted, so the
	// admin UI can surface a failed send instead of it failing silently.
	WelcomeEmailSent  *bool  `json:"welcomeEmailSent,omitempty"`
	WelcomeEmailError string `json:"welcomeEmailError,omitempty"`
}

type ListRepsResponse struct {
	Reps []Rep `json:"reps"`
}

// ListReps is SuperAdmin-only, same check as CreateRep — powers a future
// "Manage Reps" list in the Admin Dashboard.
//
//encore:api auth method=GET path=/auth/reps
func ListReps(ctx context.Context) (*ListRepsResponse, error) {
	data := FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can view reps"}
	}

	rows, err := appdb.SQLDB.QueryContext(ctx, `
		SELECT id, COALESCE(full_name, ''), COALESCE(rep_code, ''),
		       COALESCE(upline_rep_code, ''), is_team_leader,
		       COALESCE(region, ''), COALESCE(province, ''), rep_status,
		       COALESCE(rep_email, ''), COALESCE(login_code, ''),
		       COALESCE(id_number, ''), COALESCE(phone, ''), COALESCE(residential_address, ''), COALESCE(postal_code, ''),
		       COALESCE(bank_account_name, ''), COALESCE(bank_name, ''), COALESCE(bank_account_number, ''), COALESCE(bank_branch_code, ''), COALESCE(bank_account_type, '')
		FROM users WHERE role = 'Rep' ORDER BY rep_code ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	reps := []Rep{}
	for rows.Next() {
		var r Rep
		if err := rows.Scan(&r.ID, &r.FullName, &r.RepCode,
			&r.UplineRepCode, &r.IsTeamLeader, &r.Region, &r.Province, &r.Status, &r.Email, &r.AccessCode,
			&r.IDNumber, &r.Phone, &r.ResidentialAddress, &r.PostalCode,
			&r.BankAccountName, &r.BankName, &r.BankAccountNumber, &r.BankBranchCode, &r.BankAccountType); err != nil {
			return nil, err
		}
		reps = append(reps, r)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	return &ListRepsResponse{Reps: reps}, nil
}

type UpdateRepRequest struct {
	RepCode            string `json:"repCode"`
	UplineRepCode      string `json:"uplineRepCode"` // "" clears the upline
	IsTeamLeader       bool   `json:"isTeamLeader"`
	Region             string `json:"region"`
	Province           string `json:"province"`
	Status             string `json:"status"` // "Active" | "Inactive"
	BankAccountName    string `json:"bankAccountName"`
	BankName           string `json:"bankName"`
	BankAccountNumber  string `json:"bankAccountNumber"`
	BankBranchCode     string `json:"bankBranchCode"`
	BankAccountType    string `json:"bankAccountType"`
	Email              string `json:"email"`
	IDNumber           string `json:"idNumber"`
	Phone              string `json:"phone"`
	ResidentialAddress string `json:"residentialAddress"`
	PostalCode         string `json:"postalCode"`
}

// UpdateRep is SuperAdmin-only. It sets a rep's hierarchy + profile fields:
// upline (their Team Leader), team-leader flag, region/province, and status.
// Assigning an upline also marks that upline as a Team Leader. Basic loop
// guards prevent a rep being their own upline or an immediate A->B->A cycle.
//
//encore:api auth method=POST path=/auth/rep/update
func UpdateRep(ctx context.Context, req *UpdateRepRequest) (*Rep, error) {
	data := FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can update reps"}
	}

	repCode := strings.TrimSpace(req.RepCode)
	if repCode == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "repCode is required"}
	}

	status := strings.TrimSpace(req.Status)
	if status == "" {
		status = "Active"
	}
	if status != "Active" && status != "Inactive" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "status must be 'Active' or 'Inactive'"}
	}

	upline := strings.TrimSpace(req.UplineRepCode)
	// A rep listing their own code as their upline is meaningless and happens
	// routinely when an applicant types their own intended code into the
	// "who recruited you" field and is then assigned that same code. Treat it
	// as "no upline" and save, instead of blocking the admin with an error.
	if upline != "" && strings.EqualFold(upline, repCode) {
		upline = ""
	}
	if upline != "" {
		// Upline must be an existing rep, and must not already report to this
		// rep (blocks the obvious two-step loop A->B->A).
		var uplineUpline sql.NullString
		err := appdb.SQLDB.QueryRowContext(ctx, `
			SELECT COALESCE(upline_rep_code, '') FROM users
			WHERE role = 'Rep' AND lower(rep_code) = lower($1)`, upline,
		).Scan(&uplineUpline)
		if isNoRows(err) {
			return nil, &errs.Error{Code: errs.InvalidArgument, Message: "upline rep code does not exist"}
		}
		if err != nil {
			return nil, err
		}
		if strings.EqualFold(uplineUpline.String, repCode) {
			return nil, &errs.Error{Code: errs.InvalidArgument, Message: "that would create a reporting loop"}
		}
	}

	// Snapshot current state so we can (a) issue a login code if none exists yet
	// and (b) detect an Inactive→Active transition to fire the welcome email.
	var curStatus, curLoginCode, curRepEmail, curFullName string
	_ = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT COALESCE(rep_status,''), COALESCE(login_code,''), COALESCE(rep_email,''), COALESCE(full_name,'')
		FROM users WHERE role = 'Rep' AND lower(rep_code) = lower($1)`, repCode,
	).Scan(&curStatus, &curLoginCode, &curRepEmail, &curFullName)
	loginCode := strings.TrimSpace(curLoginCode)
	if loginCode == "" {
		loginCode = appdb.RandomCode(12)
	}

	res, err := appdb.SQLDB.ExecContext(ctx, `
		UPDATE users
		SET upline_rep_code = NULLIF($2, ''),
		    is_team_leader  = $3,
		    region          = NULLIF($4, ''),
		    province        = NULLIF($5, ''),
		    rep_status      = $6,
		    rep_email       = NULLIF($7, ''),
		    login_code      = $8,
		    id_number       = $9,
		    phone           = $10,
		    residential_address = $11,
		    postal_code     = $12,
		    bank_account_name   = $13,
		    bank_name           = $14,
		    bank_account_number = $15,
		    bank_branch_code    = $16,
		    bank_account_type   = $17
		WHERE role = 'Rep' AND lower(rep_code) = lower($1)`,
		repCode, upline, req.IsTeamLeader,
		strings.TrimSpace(req.Region), strings.TrimSpace(req.Province), status,
		strings.TrimSpace(req.Email), loginCode,
		strings.TrimSpace(req.IDNumber), strings.TrimSpace(req.Phone), strings.TrimSpace(req.ResidentialAddress), strings.TrimSpace(req.PostalCode),
		strings.TrimSpace(req.BankAccountName), strings.TrimSpace(req.BankName), strings.TrimSpace(req.BankAccountNumber), strings.TrimSpace(req.BankBranchCode), strings.TrimSpace(req.BankAccountType),
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, &errs.Error{Code: errs.NotFound, Message: "rep not found"}
	}

	// On activation (Inactive→Active), email the rep a welcome with their access
	// code + rep code. Sent synchronously so a failure can be reported to the
	// admin instead of vanishing. CC the app.aroundyou inbox.
	var welcomeAttempted, welcomeSent bool
	var welcomeErr string
	if strings.EqualFold(status, "Active") && !strings.EqualFold(curStatus, "Active") {
		welcomeAttempted = true
		to := strings.TrimSpace(req.Email)
		if to == "" {
			to = curRepEmail
		}
		if to == "" {
			welcomeErr = "no email address on file for this rep"
		} else if e := mailer.SendOpts(to, "Welcome to Around You — your Rep access", renderRepWelcomeHTML(curFullName, repCode, loginCode), "", []string{applicationCC}); e != nil {
			welcomeErr = e.Error()
		} else {
			welcomeSent = true
		}
	}

	// Assigning an upline makes that upline a Team Leader.
	if upline != "" {
		if _, err := appdb.SQLDB.ExecContext(ctx, `
			UPDATE users SET is_team_leader = true
			WHERE role = 'Rep' AND lower(rep_code) = lower($1)`, upline,
		); err != nil {
			return nil, err
		}
	}

	var r Rep
	err = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, COALESCE(full_name, ''), COALESCE(rep_code, ''),
		       COALESCE(upline_rep_code, ''), is_team_leader,
		       COALESCE(region, ''), COALESCE(province, ''), rep_status,
		       COALESCE(rep_email, ''), COALESCE(login_code, ''),
		       COALESCE(id_number, ''), COALESCE(phone, ''), COALESCE(residential_address, ''), COALESCE(postal_code, ''),
		       COALESCE(bank_account_name, ''), COALESCE(bank_name, ''), COALESCE(bank_account_number, ''), COALESCE(bank_branch_code, ''), COALESCE(bank_account_type, '')
		FROM users WHERE role = 'Rep' AND lower(rep_code) = lower($1)`, repCode,
	).Scan(&r.ID, &r.FullName, &r.RepCode, &r.UplineRepCode, &r.IsTeamLeader,
		&r.Region, &r.Province, &r.Status, &r.Email, &r.AccessCode,
		&r.IDNumber, &r.Phone, &r.ResidentialAddress, &r.PostalCode,
		&r.BankAccountName, &r.BankName, &r.BankAccountNumber, &r.BankBranchCode, &r.BankAccountType)
	if err != nil {
		return nil, err
	}
	if welcomeAttempted {
		sent := welcomeSent
		r.WelcomeEmailSent = &sent
		r.WelcomeEmailError = welcomeErr
	}
	return &r, nil
}

// SetRepCodeRequest / Response power the "Set Rep Code" button on the Admin
// Reps tab: it lets a SuperAdmin replace an auto-generated Rep<digits> code
// with a personalised code (e.g. an NPO/PBO's own code) BEFORE the rep is
// activated.
type SetRepCodeRequest struct {
	RepCode    string `json:"repCode"`    // the rep's current code
	NewRepCode string `json:"newRepCode"` // the personalised code to assign
}

// repCodeColumns lists every (table, column) that stores a rep code, so a
// rename stays consistent across partners, billing, commissions, the rep
// hierarchy and applications. Kept in sync with migration 000090.
var repCodeColumns = [][2]string{
	{"users", "rep_code"},
	{"users", "upline_rep_code"},
	{"partner_subscription", "rep_code"},
	{"invoice", "bill_rep_code"},
	{"commission", "rep_code"},
	{"commission", "source_rep_code"},
	{"rep_invoice", "rep_code"},
	{"partner_applications", "rep_code"},
	{"restaurants", "official_rep_code"},
	{"services", "official_rep_code"},
	{"attractions", "official_rep_code"},
	{"accommodations", "official_rep_code"},
	{"estate_agencies", "official_rep_code"},
	{"estate_agents", "official_rep_code"},
	{"retail", "official_rep_code"},
	{"nonprofits", "official_rep_code"},
}

// SetRepCode is SuperAdmin-only. It renames a rep's code across every column
// that references it, in one transaction, so all links stay intact. It is only
// allowed while the rep is still Inactive (before activation), so an active
// rep's identity — which may be printed on QR codes or known to partners —
// never changes under them. The new code uses the same rules as a Team Leader
// code (2-24 letters/digits, not the reserved Rep<number> namespace) and must
// not already be taken by another rep.
//
//encore:api auth method=POST path=/auth/rep/set-code
func SetRepCode(ctx context.Context, req *SetRepCodeRequest) (*Rep, error) {
	data := FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can set a rep code"}
	}

	oldCode := strings.TrimSpace(req.RepCode)
	newCode := strings.TrimSpace(req.NewRepCode)
	if oldCode == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "repCode is required"}
	}
	if newCode == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "newRepCode is required"}
	}
	if !validTeamLeaderCode(newCode) {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "the new code must be 2-24 letters or digits, and cannot use the reserved Rep<number> format"}
	}

	// The rep must exist and still be Inactive.
	var curStatus string
	err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT COALESCE(rep_status,'Active') FROM users
		WHERE role = 'Rep' AND lower(rep_code) = lower($1)`, oldCode,
	).Scan(&curStatus)
	if isNoRows(err) {
		return nil, &errs.Error{Code: errs.NotFound, Message: "rep not found"}
	}
	if err != nil {
		return nil, err
	}
	if strings.EqualFold(curStatus, "Active") {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "a rep code can only be changed while the agent is Inactive (before activation)"}
	}

	// Unless only the capitalisation is changing, the new code must be free.
	if !strings.EqualFold(oldCode, newCode) {
		var taken int
		if err := appdb.SQLDB.QueryRowContext(ctx, `
			SELECT count(*) FROM users WHERE role = 'Rep' AND lower(rep_code) = lower($1)`, newCode,
		).Scan(&taken); err != nil {
			return nil, err
		}
		if taken > 0 {
			return nil, &errs.Error{Code: errs.AlreadyExists, Message: "that code is already in use by another agent"}
		}
	}

	// Rename across every rep-code column in one transaction. Each UPDATE only
	// touches rows whose value matches the old code (case-insensitive).
	tx, err := appdb.SQLDB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	for _, col := range repCodeColumns {
		q := fmt.Sprintf(`UPDATE %s SET %s = $1 WHERE lower(%s) = lower($2)`, col[0], col[1], col[1])
		if _, err := tx.ExecContext(ctx, q, newCode, oldCode); err != nil {
			_ = tx.Rollback()
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}

	// A rename can leave a rep as their own upline (e.g. the applicant listed
	// their soon-to-be code as who recruited them). Clear it so a rep is never
	// their own upline.
	if _, err := appdb.SQLDB.ExecContext(ctx, `
		UPDATE users SET upline_rep_code = NULL
		WHERE role = 'Rep' AND lower(rep_code) = lower($1) AND lower(upline_rep_code) = lower($1)`, newCode,
	); err != nil {
		return nil, err
	}

	// Return the renamed rep.
	var r Rep
	err = appdb.SQLDB.QueryRowContext(ctx, `
		SELECT id, COALESCE(full_name, ''), COALESCE(rep_code, ''),
		       COALESCE(upline_rep_code, ''), is_team_leader,
		       COALESCE(region, ''), COALESCE(province, ''), rep_status,
		       COALESCE(rep_email, ''), COALESCE(login_code, ''),
		       COALESCE(id_number, ''), COALESCE(phone, ''), COALESCE(residential_address, ''), COALESCE(postal_code, ''),
		       COALESCE(bank_account_name, ''), COALESCE(bank_name, ''), COALESCE(bank_account_number, ''), COALESCE(bank_branch_code, ''), COALESCE(bank_account_type, '')
		FROM users WHERE role = 'Rep' AND lower(rep_code) = lower($1)`, newCode,
	).Scan(&r.ID, &r.FullName, &r.RepCode, &r.UplineRepCode, &r.IsTeamLeader,
		&r.Region, &r.Province, &r.Status, &r.Email, &r.AccessCode,
		&r.IDNumber, &r.Phone, &r.ResidentialAddress, &r.PostalCode,
		&r.BankAccountName, &r.BankName, &r.BankAccountNumber, &r.BankBranchCode, &r.BankAccountType)
	if err != nil {
		return nil, err
	}
	return &r, nil
}

// ResendRepWelcomeRequest / Response power the "Resend welcome" button on the
// Admin Reps tab.
type ResendRepWelcomeRequest struct {
	RepCode string `json:"repCode"`
}
type ResendRepWelcomeResponse struct {
	Sent  bool   `json:"sent"`
	To    string `json:"to,omitempty"`
	Error string `json:"error,omitempty"`
}

// ResendRepWelcome re-sends the activation welcome email (rep code + access code)
// to a rep. SuperAdmin-only. Reports whether the send succeeded so the admin
// isn't left guessing.
//
//encore:api auth method=POST path=/auth/rep/resend-welcome
func ResendRepWelcome(ctx context.Context, req *ResendRepWelcomeRequest) (*ResendRepWelcomeResponse, error) {
	data := FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "not allowed"}
	}
	repCode := strings.TrimSpace(req.RepCode)
	if repCode == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "repCode is required"}
	}
	var fullName, email, loginCode string
	if err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT COALESCE(full_name,''), COALESCE(rep_email,''), COALESCE(login_code,'')
		FROM users WHERE role = 'Rep' AND lower(rep_code) = lower($1)`, repCode,
	).Scan(&fullName, &email, &loginCode); err != nil {
		return nil, &errs.Error{Code: errs.NotFound, Message: "rep not found"}
	}
	email = strings.TrimSpace(email)
	if email == "" {
		return &ResendRepWelcomeResponse{Sent: false, Error: "no email address on file for this rep"}, nil
	}
	// Issue an access code if the rep somehow has none yet, so the email is useful.
	if strings.TrimSpace(loginCode) == "" {
		loginCode = appdb.RandomCode(12)
		_, _ = appdb.SQLDB.ExecContext(ctx,
			`UPDATE users SET login_code = $2 WHERE role = 'Rep' AND lower(rep_code) = lower($1)`, repCode, loginCode)
	}
	if e := mailer.SendOpts(email, "Welcome to Around You — your Rep access", renderRepWelcomeHTML(fullName, repCode, loginCode), "", []string{applicationCC}); e != nil {
		return &ResendRepWelcomeResponse{Sent: false, To: email, Error: e.Error()}, nil
	}
	return &ResendRepWelcomeResponse{Sent: true, To: email}, nil
}

type DeleteRepRequest struct {
	RepCode string `json:"repCode"`
}

type DeleteRepResponse struct {
	OK bool `json:"ok"`
}

// DeleteRep is SuperAdmin-only. As a safety measure it only removes reps that
// are Inactive (pending / not activated) — an Active rep with real accounting
// history can't be deleted here, so onboarded partners, subscriptions and
// commissions are never orphaned by an accidental delete. Use it to clean up
// duplicate or abandoned applications.
//
//encore:api auth method=POST path=/auth/rep/delete
func DeleteRep(ctx context.Context, req *DeleteRepRequest) (*DeleteRepResponse, error) {
	data := FromContext(ctx)
	if data == nil || data.User == nil || data.User.Role != "SuperAdmin" {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "only a SuperAdmin can delete reps"}
	}

	repCode := strings.TrimSpace(req.RepCode)
	if repCode == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "repCode is required"}
	}

	// Confirm the rep exists and is Inactive before deleting.
	var status string
	err := appdb.SQLDB.QueryRowContext(ctx, `
		SELECT COALESCE(rep_status,'') FROM users
		WHERE role = 'Rep' AND lower(rep_code) = lower($1)`, repCode,
	).Scan(&status)
	if isNoRows(err) {
		return nil, &errs.Error{Code: errs.NotFound, Message: "rep not found"}
	}
	if err != nil {
		return nil, err
	}
	if strings.EqualFold(status, "Active") {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "this rep is Active — set them to Inactive first if you're sure you want to delete them"}
	}

	// Don't strand any reps who reported to this one: clear their upline.
	if _, err := appdb.SQLDB.ExecContext(ctx, `
		UPDATE users SET upline_rep_code = NULL
		WHERE role = 'Rep' AND lower(upline_rep_code) = lower($1)`, repCode,
	); err != nil {
		return nil, err
	}

	res, err := appdb.SQLDB.ExecContext(ctx, `
		DELETE FROM users WHERE role = 'Rep' AND lower(rep_code) = lower($1)`, repCode)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, &errs.Error{Code: errs.NotFound, Message: "rep not found"}
	}

	return &DeleteRepResponse{OK: true}, nil
}
