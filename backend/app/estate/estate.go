// Package estate implements the Real Estate & Rentals API: agencies, agents and
// property listings. Writes are restricted to internal roles (SuperAdmin /
// Admin / Rep); public reads return sanitized data for guests/locals.
//
// Billing: creating an agency page or an agent page bills a flat R300/month via
// the shared billing pipeline (partner_type 'estate_agency' / 'estate_agent').
// Properties are not billed. See REAL_ESTATE_RENTALS_SPEC.md.
package estate

import (
	"context"
	"strings"

	"github.com/lib/pq"

	"backend_encore/app/auth"
	"backend_encore/internal/appdb"
	"backend_encore/internal/billing"
	"backend_encore/internal/dedupe"
	"backend_encore/internal/errs"
	"backend_encore/internal/moderation"
	"backend_encore/store"
)

var (
	agencies   = store.NewEstateAgencyStore()
	agents     = store.NewEstateAgentStore()
	properties = store.NewEstatePropertyStore()
)

func requirePrivileged(ctx context.Context) error {
	if !auth.IsPrivileged(ctx) {
		return &errs.Error{Code: errs.PermissionDenied, Message: "not allowed"}
	}
	return nil
}

// ---- small request/response shapes ----

type idReq struct {
	ID int64 `json:"id" query:"id"`
}
type codeReq struct {
	Code string `json:"code" query:"code"`
}
type agencyIDReq struct {
	AgencyID int64 `json:"agencyId" query:"agencyId"`
	AgentID  int64 `json:"agentId" query:"agentId"`
}
type activeReq struct {
	ID     int64 `json:"id"`
	Active bool  `json:"active"`
}
type okResp struct {
	OK bool `json:"ok"`
}

type AgenciesResponse struct {
	Agencies []appdb.EstateAgency `json:"agencies"`
}
type AgentsResponse struct {
	Agents []appdb.EstateAgent `json:"agents"`
}
type PropertiesResponse struct {
	Properties []appdb.EstateProperty `json:"properties"`
}

// ================= Agencies =================

//encore:api auth method=POST path=/estate/agency
func CreateAgency(ctx context.Context, req *appdb.EstateAgency) (*appdb.EstateAgency, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.OfficialRepCode) == "" {
		req.OfficialRepCode = "AROUNDYOU" // house account — estate pages have no agent-code field
	}
	if strings.TrimSpace(req.Name) == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "agency name is required"}
	}
	// Access Code (profile_reference_code): the agency's public-page slug and the
	// code encoded in its QR + sign-in codes email. Generate one here so pages
	// created in the admin UI get it, just like CSV-imported pages do.
	if strings.TrimSpace(req.ProfileReferenceCode) == "" {
		req.ProfileReferenceCode = appdb.RandomCode(12)
	}
	if err := moderation.BlockError(
		moderation.NamedField{Name: "name", Value: req.Name},
		moderation.NamedField{Name: "description", Value: req.Description},
	); err != nil {
		return nil, err
	}
	// New pages start Disabled, exactly like the other partner categories: the
	// admin then clicks Accept (first invoice + codes email) and only switches
	// the page live once payment is received.
	req.IsActive = false
	created, err := agencies.Create(ctx, req)
	if err != nil {
		return nil, err
	}
	// Flat R300/mo for the agency page (best-effort; never blocks onboarding).
	_ = billing.OnPartnerOnboarded(ctx, "estate_agency", created.ID, "", "", created.OfficialRepCode)
	moderation.ScanAndFlag(ctx, "partner_profile", "estate_agency", created.ID, created.Name, auth.ActorLabel(ctx),
		moderation.NamedField{Name: "name", Value: created.Name},
		moderation.NamedField{Name: "description", Value: created.Description},
	)
	dedupe.CheckOnCreate(ctx, "estate_agencies", "contact_number", "estate_agency", created.ID,
		created.Name, created.ContactNumber, created.Address, created.OfficialRepCode, auth.ActorLabel(ctx))
	return created, nil
}

//encore:api auth method=PUT path=/estate/agency
func UpdateAgency(ctx context.Context, req *appdb.EstateAgency) (*appdb.EstateAgency, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.OfficialRepCode) == "" {
		req.OfficialRepCode = "AROUNDYOU" // house account — estate pages have no agent-code field
	}
	if err := moderation.BlockError(
		moderation.NamedField{Name: "name", Value: req.Name},
		moderation.NamedField{Name: "description", Value: req.Description},
	); err != nil {
		return nil, err
	}
	updated, err := agencies.Update(ctx, req.ID, req)
	if err != nil {
		return nil, mapNotFound(err)
	}
	// Keep the subscription's rep attribution in sync.
	_ = billing.OnPartnerOnboarded(ctx, "estate_agency", updated.ID, "", "", updated.OfficialRepCode)
	moderation.ScanAndFlag(ctx, "partner_profile", "estate_agency", updated.ID, updated.Name, auth.ActorLabel(ctx),
		moderation.NamedField{Name: "name", Value: updated.Name},
		moderation.NamedField{Name: "description", Value: updated.Description},
	)
	return updated, nil
}

//encore:api auth method=GET path=/estate/agencies
func ListAgencies(ctx context.Context) (*AgenciesResponse, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	list, err := agencies.List(ctx, false)
	if err != nil {
		return nil, err
	}
	return &AgenciesResponse{Agencies: list}, nil
}

//encore:api auth method=GET path=/estate/agency/get
func GetAgency(ctx context.Context, req *idReq) (*appdb.EstateAgency, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	a, err := agencies.Get(ctx, req.ID)
	if err != nil {
		return nil, mapNotFound(err)
	}
	return a, nil
}

//encore:api auth method=POST path=/estate/agency/active
func SetAgencyActive(ctx context.Context, req *activeReq) (*okResp, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	if err := agencies.SetActive(ctx, req.ID, req.Active); err != nil {
		return nil, err
	}
	if req.Active {
		_ = billing.OnPartnerOnboarded(ctx, "estate_agency", req.ID, "", "", "")
		_ = billing.SetStatusByPartner(ctx, "estate_agency", req.ID, "Active")
		// Activation issues the first invoice + starts the monthly cycle
		// (idempotent — a re-activation won't re-invoice).
		_ = billing.OnPartnerActivated(ctx, "estate_agency", req.ID)
	} else {
		_ = billing.SetStatusByPartner(ctx, "estate_agency", req.ID, "Cancelled")
	}
	return &okResp{OK: true}, nil
}

//encore:api auth method=DELETE path=/estate/agency
func DeleteAgency(ctx context.Context, req *idReq) (*okResp, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	// Cancel billing for the agency and each of its agent pages before the
	// cascade delete removes their rows.
	if ags, err := agents.ListByAgency(ctx, req.ID, false); err == nil {
		for _, ag := range ags {
			_ = billing.SetStatusByPartner(ctx, "estate_agent", ag.ID, "Cancelled")
		}
	}
	_ = billing.SetStatusByPartner(ctx, "estate_agency", req.ID, "Cancelled")
	if err := agencies.Delete(ctx, req.ID); err != nil {
		return nil, mapNotFound(err)
	}
	return &okResp{OK: true}, nil
}

// ================= Agents =================

//encore:api auth method=POST path=/estate/agent
func CreateAgent(ctx context.Context, req *appdb.EstateAgent) (*appdb.EstateAgent, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.OfficialRepCode) == "" {
		req.OfficialRepCode = "AROUNDYOU" // house account — estate pages have no agent-code field
	}
	// Agents are now standalone, self-paying profiles: no agency link required.
	if strings.TrimSpace(req.Name) == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "agent name is required"}
	}
	// Access Code (profile_reference_code): the agent's public-page slug and the
	// code encoded in its QR + sign-in codes email. Generate one here so pages
	// created in the admin UI get it, just like CSV-imported pages do.
	if strings.TrimSpace(req.ProfileReferenceCode) == "" {
		req.ProfileReferenceCode = appdb.RandomCode(12)
	}
	if err := moderation.BlockError(
		moderation.NamedField{Name: "name", Value: req.Name},
		moderation.NamedField{Name: "bio", Value: req.Bio},
	); err != nil {
		return nil, err
	}
	// New pages start Disabled, exactly like the other partner categories: the
	// admin then clicks Accept (first invoice + codes email) and only switches
	// the page live once payment is received.
	req.IsActive = false
	created, err := agents.Create(ctx, req)
	if err != nil {
		return nil, err
	}
	// Each agent page is a flat R300/mo, attributed to the agent's own rep code
	// (falling back to blank -> the billing run still bills the page).
	_ = billing.OnPartnerOnboarded(ctx, "estate_agent", created.ID, "", "", created.OfficialRepCode)
	moderation.ScanAndFlag(ctx, "partner_profile", "estate_agent", created.ID, created.Name, auth.ActorLabel(ctx),
		moderation.NamedField{Name: "name", Value: created.Name},
		moderation.NamedField{Name: "bio", Value: created.Bio},
	)
	return created, nil
}

//encore:api auth method=PUT path=/estate/agent
func UpdateAgent(ctx context.Context, req *appdb.EstateAgent) (*appdb.EstateAgent, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	if strings.TrimSpace(req.OfficialRepCode) == "" {
		req.OfficialRepCode = "AROUNDYOU" // house account — estate pages have no agent-code field
	}
	if err := moderation.BlockError(
		moderation.NamedField{Name: "name", Value: req.Name},
		moderation.NamedField{Name: "bio", Value: req.Bio},
	); err != nil {
		return nil, err
	}
	updated, err := agents.Update(ctx, req.ID, req)
	if err != nil {
		return nil, mapNotFound(err)
	}
	_ = billing.OnPartnerOnboarded(ctx, "estate_agent", updated.ID, "", "", updated.OfficialRepCode)
	return updated, nil
}

//encore:api auth method=GET path=/estate/agents
func ListAgents(ctx context.Context, req *agencyIDReq) (*AgentsResponse, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	list, err := agents.ListByAgency(ctx, req.AgencyID, false)
	if err != nil {
		return nil, err
	}
	return &AgentsResponse{Agents: list}, nil
}

//encore:api auth method=GET path=/estate/agents/all
func ListAllAgents(ctx context.Context) (*AgentsResponse, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	list, err := agents.ListAll(ctx, false)
	if err != nil {
		return nil, err
	}
	return &AgentsResponse{Agents: list}, nil
}

//encore:api auth method=POST path=/estate/agent/active
func SetAgentActive(ctx context.Context, req *activeReq) (*okResp, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	if err := agents.SetActive(ctx, req.ID, req.Active); err != nil {
		return nil, err
	}
	if req.Active {
		_ = billing.OnPartnerOnboarded(ctx, "estate_agent", req.ID, "", "", "")
		_ = billing.SetStatusByPartner(ctx, "estate_agent", req.ID, "Active")
		// Activation issues the first invoice + starts the monthly cycle
		// (idempotent — a re-activation won't re-invoice).
		_ = billing.OnPartnerActivated(ctx, "estate_agent", req.ID)
	} else {
		_ = billing.SetStatusByPartner(ctx, "estate_agent", req.ID, "Cancelled")
	}
	return &okResp{OK: true}, nil
}

//encore:api auth method=DELETE path=/estate/agent
func DeleteAgent(ctx context.Context, req *idReq) (*okResp, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	_ = billing.SetStatusByPartner(ctx, "estate_agent", req.ID, "Cancelled")
	if err := agents.Delete(ctx, req.ID); err != nil {
		return nil, mapNotFound(err)
	}
	return &okResp{OK: true}, nil
}

// ================= Properties =================

//encore:api auth method=POST path=/estate/property
func CreateProperty(ctx context.Context, req *appdb.EstateProperty) (*appdb.EstateProperty, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	if req.AgencyID == 0 && (req.AgentID == nil || *req.AgentID == 0) {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "property must belong to an agency or an agent"}
	}
	if strings.TrimSpace(req.Title) == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "property title is required"}
	}
	if err := moderation.BlockError(
		moderation.NamedField{Name: "title", Value: req.Title},
		moderation.NamedField{Name: "description", Value: req.Description},
	); err != nil {
		return nil, err
	}
	created, err := properties.Create(ctx, req)
	if err != nil {
		return nil, err
	}
	moderation.ScanAndFlag(ctx, "partner_profile", "estate_property", created.ID, created.Title, auth.ActorLabel(ctx),
		moderation.NamedField{Name: "title", Value: created.Title},
		moderation.NamedField{Name: "description", Value: created.Description},
	)
	return created, nil
}

//encore:api auth method=PUT path=/estate/property
func UpdateProperty(ctx context.Context, req *appdb.EstateProperty) (*appdb.EstateProperty, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	if err := moderation.BlockError(
		moderation.NamedField{Name: "title", Value: req.Title},
		moderation.NamedField{Name: "description", Value: req.Description},
	); err != nil {
		return nil, err
	}
	updated, err := properties.Update(ctx, req.ID, req)
	if err != nil {
		return nil, mapNotFound(err)
	}
	return updated, nil
}

//encore:api auth method=GET path=/estate/properties
func ListProperties(ctx context.Context, req *agencyIDReq) (*PropertiesResponse, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	var list []appdb.EstateProperty
	var err error
	if req.AgentID > 0 {
		list, err = properties.ListByAgent(ctx, req.AgentID, false)
	} else {
		list, err = properties.ListByAgency(ctx, req.AgencyID, false)
	}
	if err != nil {
		return nil, err
	}
	return &PropertiesResponse{Properties: list}, nil
}

//encore:api auth method=POST path=/estate/property/active
func SetPropertyActive(ctx context.Context, req *activeReq) (*okResp, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	if err := properties.SetActive(ctx, req.ID, req.Active); err != nil {
		return nil, err
	}
	return &okResp{OK: true}, nil
}

//encore:api auth method=DELETE path=/estate/property
func DeleteProperty(ctx context.Context, req *idReq) (*okResp, error) {
	if err := requirePrivileged(ctx); err != nil {
		return nil, err
	}
	if err := properties.Delete(ctx, req.ID); err != nil {
		return nil, mapNotFound(err)
	}
	return &okResp{OK: true}, nil
}

// ================= Public (guest/local) reads =================

type PublicAgencyResponse struct {
	Agency     appdb.EstateAgency     `json:"agency"`
	Agents     []appdb.EstateAgent    `json:"agents"`
	Properties []appdb.EstateProperty `json:"properties"`
}
type PublicAgentResponse struct {
	Agent      appdb.EstateAgent      `json:"agent"`
	Agency     appdb.EstateAgency     `json:"agency"`
	Properties []appdb.EstateProperty `json:"properties"`
}
type PublicPropertyResponse struct {
	Property appdb.EstateProperty `json:"property"`
	Agency   appdb.EstateAgency   `json:"agency"`
	Agent    *appdb.EstateAgent   `json:"agent,omitempty"`
}

//encore:api auth method=GET path=/estate/public/agencies
func PublicAgencies(ctx context.Context) (*AgenciesResponse, error) {
	list, err := agencies.List(ctx, true)
	if err != nil {
		return nil, err
	}
	for i := range list {
		list[i].StripSensitive()
	}
	maskSuspendedAgencies(ctx, list)
	return &AgenciesResponse{Agencies: list}, nil
}

//encore:api auth method=GET path=/estate/public/agents
func PublicAgents(ctx context.Context) (*AgentsResponse, error) {
	list, err := agents.ListAll(ctx, true)
	if err != nil {
		return nil, err
	}
	for i := range list {
		list[i].StripSensitive()
	}
	maskSuspendedAgents(ctx, list)
	return &AgentsResponse{Agents: list}, nil
}

//encore:api auth method=GET path=/estate/public/properties
func PublicProperties(ctx context.Context) (*PropertiesResponse, error) {
	list, err := properties.ListAllActive(ctx)
	if err != nil {
		return nil, err
	}
	return &PropertiesResponse{Properties: list}, nil
}

//encore:api auth method=GET path=/estate/public/agency
func PublicAgency(ctx context.Context, req *codeReq) (*PublicAgencyResponse, error) {
	a, err := agencies.GetByCode(ctx, req.Code)
	if err != nil {
		return nil, mapNotFound(err)
	}
	// Agents that belong to this agency: those linked by id, plus standalone
	// agents who typed this agency's name on their own profile.
	agentList, _ := agents.ListByAgency(ctx, a.ID, true)
	byName, _ := agents.ListByAgencyName(ctx, a.Name, true)
	seen := map[int64]bool{}
	for _, ag := range agentList {
		seen[ag.ID] = true
	}
	for _, ag := range byName {
		if !seen[ag.ID] {
			agentList = append(agentList, ag)
			seen[ag.ID] = true
		}
	}
	propList, _ := properties.ListByAgency(ctx, a.ID, true)
	a.StripSensitive()
	for i := range agentList {
		agentList[i].StripSensitive()
	}
	one := []appdb.EstateAgency{*a}
	maskSuspendedAgencies(ctx, one)
	*a = one[0]
	maskSuspendedAgents(ctx, agentList)
	return &PublicAgencyResponse{Agency: *a, Agents: agentList, Properties: propList}, nil
}

//encore:api auth method=GET path=/estate/public/agent
func PublicAgent(ctx context.Context, req *codeReq) (*PublicAgentResponse, error) {
	ag, err := agents.GetByCode(ctx, req.Code)
	if err != nil {
		return nil, mapNotFound(err)
	}
	propList, _ := properties.ListByAgent(ctx, ag.ID, true)
	agency, _ := agencies.Get(ctx, ag.AgencyID)
	ag.StripSensitive()
	oneAg := []appdb.EstateAgent{*ag}
	maskSuspendedAgents(ctx, oneAg)
	*ag = oneAg[0]
	out := &PublicAgentResponse{Agent: *ag, Properties: propList}
	if agency != nil {
		agency.StripSensitive()
		out.Agency = *agency
	}
	return out, nil
}

//encore:api auth method=GET path=/estate/public/property
func PublicProperty(ctx context.Context, req *idReq) (*PublicPropertyResponse, error) {
	p, err := properties.Get(ctx, req.ID)
	if err != nil {
		return nil, mapNotFound(err)
	}
	out := &PublicPropertyResponse{Property: *p}
	if agency, e := agencies.Get(ctx, p.AgencyID); e == nil {
		agency.StripSensitive()
		out.Agency = *agency
	}
	if p.AgentID != nil {
		if ag, e := agents.Get(ctx, *p.AgentID); e == nil {
			ag.StripSensitive()
			out.Agent = ag
		}
	}
	return out, nil
}

// --- Suspend masking --------------------------------------------------------
//
// A suspended estate page stays visible, but its contact number, physical
// address and map directions are hidden from guests/locals (same rule as the
// other partner categories — see app/admin SetSuspended). Suspension is stored
// on the estate_* tables by the admin endpoints; these helpers read the flag
// directly so no scan/struct changes are needed.

func suspendedSet(ctx context.Context, table string, ids []int64) map[int64]bool {
	out := map[int64]bool{}
	if len(ids) == 0 {
		return out
	}
	rows, err := appdb.SQLDB.QueryContext(ctx,
		"SELECT id FROM "+table+" WHERE suspended = true AND id = ANY($1)", pq.Array(ids))
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			out[id] = true
		}
	}
	return out
}

func maskSuspendedAgencies(ctx context.Context, list []appdb.EstateAgency) {
	ids := make([]int64, len(list))
	for i := range list {
		ids[i] = list[i].ID
	}
	sus := suspendedSet(ctx, "estate_agencies", ids)
	for i := range list {
		if sus[list[i].ID] {
			list[i].ContactNumber = ""
			list[i].Address = ""
			list[i].Latitude = nil
			list[i].Longitude = nil
		}
	}
}

func maskSuspendedAgents(ctx context.Context, list []appdb.EstateAgent) {
	ids := make([]int64, len(list))
	for i := range list {
		ids[i] = list[i].ID
	}
	sus := suspendedSet(ctx, "estate_agents", ids)
	for i := range list {
		if sus[list[i].ID] {
			list[i].ContactNumber = ""
			list[i].Address = ""
			list[i].Latitude = nil
			list[i].Longitude = nil
		}
	}
}

func mapNotFound(err error) error {
	switch err {
	case store.ErrEstateAgencyNotFound, store.ErrEstateAgentNotFound, store.ErrEstatePropertyNotFound:
		return &errs.Error{Code: errs.NotFound, Message: "not found"}
	}
	return err
}

// ================= Owner self-service (Partner portal) =================
// An estate agency/agent signs in with its Access Code (profile_reference_code)
// and lands on the Partner portal as Role "Partner", EntityType estate_agency/
// estate_agent. These endpoints let that owner load and edit THEIR OWN page,
// authorised by the session (the token's entity) plus the Edit Code as a second
// factor on writes. Admin-only fields (billing/Official-Use, active state, the
// codes) are preserved from the stored record and can never be changed here.

type OwnerProfileResponse struct {
	EntityType string              `json:"entityType"`
	Agency     *appdb.EstateAgency `json:"agency,omitempty"`
	Agent      *appdb.EstateAgent  `json:"agent,omitempty"`
}

func ownerEntity(ctx context.Context) (string, int64) {
	d := auth.FromContext(ctx)
	if d == nil || d.User == nil {
		return "", 0
	}
	return d.User.EntityType, d.User.EntityID
}

//encore:api auth method=GET path=/estate/owner/profile
func OwnerProfile(ctx context.Context) (*OwnerProfileResponse, error) {
	et, id := ownerEntity(ctx)
	switch et {
	case "estate_agency":
		a, err := agencies.Get(ctx, id)
		if err != nil {
			return nil, mapNotFound(err)
		}
		return &OwnerProfileResponse{EntityType: et, Agency: a}, nil
	case "estate_agent":
		a, err := agents.Get(ctx, id)
		if err != nil {
			return nil, mapNotFound(err)
		}
		return &OwnerProfileResponse{EntityType: et, Agent: a}, nil
	}
	return nil, &errs.Error{Code: errs.PermissionDenied, Message: "not an estate owner session"}
}

//encore:api auth method=PUT path=/estate/owner/agency
func OwnerUpdateAgency(ctx context.Context, req *appdb.EstateAgency) (*appdb.EstateAgency, error) {
	et, id := ownerEntity(ctx)
	if et != "estate_agency" || id == 0 || id != req.ID {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "not allowed"}
	}
	stored, err := agencies.GetEditCode(ctx, id)
	if err != nil {
		return nil, mapNotFound(err)
	}
	if strings.TrimSpace(req.EditCode) == "" || !strings.EqualFold(strings.TrimSpace(req.EditCode), strings.TrimSpace(stored)) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "invalid edit code"}
	}
	existing, err := agencies.Get(ctx, id)
	if err != nil {
		return nil, mapNotFound(err)
	}
	req.IsActive = existing.IsActive
	req.ProfileReferenceCode = existing.ProfileReferenceCode
	req.CreateAgentPages = existing.CreateAgentPages
	req.IsDuplicate = existing.IsDuplicate
	req.DuplicateReason = existing.DuplicateReason
	req.OfficialHoldingCompany = existing.OfficialHoldingCompany
	req.OfficialContactName = existing.OfficialContactName
	req.OfficialContactNumber = existing.OfficialContactNumber
	req.OfficialEmail = existing.OfficialEmail
	req.OfficialRepCode = existing.OfficialRepCode
	req.OfficialRepName = existing.OfficialRepName
	req.CompanyRegNumber = existing.CompanyRegNumber
	req.CompanyVatNumber = existing.CompanyVatNumber
	if err := moderation.BlockError(
		moderation.NamedField{Name: "name", Value: req.Name},
		moderation.NamedField{Name: "description", Value: req.Description},
	); err != nil {
		return nil, err
	}
	updated, err := agencies.Update(ctx, req.ID, req)
	if err != nil {
		return nil, mapNotFound(err)
	}
	return updated, nil
}

//encore:api auth method=PUT path=/estate/owner/agent
func OwnerUpdateAgent(ctx context.Context, req *appdb.EstateAgent) (*appdb.EstateAgent, error) {
	et, id := ownerEntity(ctx)
	if et != "estate_agent" || id == 0 || id != req.ID {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "not allowed"}
	}
	stored, err := agents.GetEditCode(ctx, id)
	if err != nil {
		return nil, mapNotFound(err)
	}
	if strings.TrimSpace(req.EditCode) == "" || !strings.EqualFold(strings.TrimSpace(req.EditCode), strings.TrimSpace(stored)) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "invalid edit code"}
	}
	existing, err := agents.Get(ctx, id)
	if err != nil {
		return nil, mapNotFound(err)
	}
	req.IsActive = existing.IsActive
	req.ProfileReferenceCode = existing.ProfileReferenceCode
	req.AgencyID = existing.AgencyID
	req.OfficialHoldingCompany = existing.OfficialHoldingCompany
	req.OfficialContactName = existing.OfficialContactName
	req.OfficialContactNumber = existing.OfficialContactNumber
	req.OfficialEmail = existing.OfficialEmail
	req.OfficialRepCode = existing.OfficialRepCode
	req.OfficialRepName = existing.OfficialRepName
	req.CompanyRegNumber = existing.CompanyRegNumber
	req.CompanyVatNumber = existing.CompanyVatNumber
	if err := moderation.BlockError(
		moderation.NamedField{Name: "name", Value: req.Name},
		moderation.NamedField{Name: "bio", Value: req.Bio},
	); err != nil {
		return nil, err
	}
	updated, err := agents.Update(ctx, req.ID, req)
	if err != nil {
		return nil, mapNotFound(err)
	}
	return updated, nil
}

// ---- Owner property listings (Partner portal) ----

func ownerEditCodeOK(ctx context.Context, et string, id int64, editCode string) bool {
	code := strings.TrimSpace(editCode)
	if code == "" {
		return false
	}
	var stored string
	var err error
	switch et {
	case "estate_agency":
		stored, err = agencies.GetEditCode(ctx, id)
	case "estate_agent":
		stored, err = agents.GetEditCode(ctx, id)
	default:
		return false
	}
	if err != nil {
		return false
	}
	return strings.EqualFold(code, strings.TrimSpace(stored))
}

func ownerOwnsProperty(et string, id int64, p *appdb.EstateProperty) bool {
	switch et {
	case "estate_agency":
		return p.AgencyID == id
	case "estate_agent":
		return p.AgentID != nil && *p.AgentID == id
	}
	return false
}

//encore:api auth method=GET path=/estate/owner/properties
func OwnerListProperties(ctx context.Context) (*PropertiesResponse, error) {
	et, id := ownerEntity(ctx)
	switch et {
	case "estate_agency":
		list, err := properties.ListByAgency(ctx, id, false)
		if err != nil {
			return nil, err
		}
		return &PropertiesResponse{Properties: list}, nil
	case "estate_agent":
		list, err := properties.ListByAgent(ctx, id, false)
		if err != nil {
			return nil, err
		}
		return &PropertiesResponse{Properties: list}, nil
	}
	return nil, &errs.Error{Code: errs.PermissionDenied, Message: "not an estate owner session"}
}

//encore:api auth method=POST path=/estate/owner/property
func OwnerCreateProperty(ctx context.Context, req *appdb.EstateProperty) (*appdb.EstateProperty, error) {
	et, id := ownerEntity(ctx)
	if et == "" || id == 0 {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "not allowed"}
	}
	if !ownerEditCodeOK(ctx, et, id, req.EditCode) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "invalid edit code"}
	}
	switch et {
	case "estate_agency":
		req.AgencyID = id
		req.AgentID = nil
	case "estate_agent":
		ag, err := agents.Get(ctx, id)
		if err != nil {
			return nil, mapNotFound(err)
		}
		aid := id
		req.AgentID = &aid
		req.AgencyID = ag.AgencyID
	}
	if strings.TrimSpace(req.Title) == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "property title is required"}
	}
	if err := moderation.BlockError(
		moderation.NamedField{Name: "title", Value: req.Title},
		moderation.NamedField{Name: "description", Value: req.Description},
	); err != nil {
		return nil, err
	}
	created, err := properties.Create(ctx, req)
	if err != nil {
		return nil, err
	}
	moderation.ScanAndFlag(ctx, "partner_profile", "estate_property", created.ID, created.Title, auth.ActorLabel(ctx),
		moderation.NamedField{Name: "title", Value: created.Title},
		moderation.NamedField{Name: "description", Value: created.Description},
	)
	return created, nil
}

//encore:api auth method=PUT path=/estate/owner/property
func OwnerUpdateProperty(ctx context.Context, req *appdb.EstateProperty) (*appdb.EstateProperty, error) {
	et, id := ownerEntity(ctx)
	if et == "" || id == 0 {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "not allowed"}
	}
	if !ownerEditCodeOK(ctx, et, id, req.EditCode) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "invalid edit code"}
	}
	existing, err := properties.Get(ctx, req.ID)
	if err != nil {
		return nil, mapNotFound(err)
	}
	if !ownerOwnsProperty(et, id, existing) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "not allowed"}
	}
	req.AgencyID = existing.AgencyID
	req.AgentID = existing.AgentID
	if strings.TrimSpace(req.Title) == "" {
		return nil, &errs.Error{Code: errs.InvalidArgument, Message: "property title is required"}
	}
	if err := moderation.BlockError(
		moderation.NamedField{Name: "title", Value: req.Title},
		moderation.NamedField{Name: "description", Value: req.Description},
	); err != nil {
		return nil, err
	}
	updated, err := properties.Update(ctx, req.ID, req)
	if err != nil {
		return nil, mapNotFound(err)
	}
	return updated, nil
}

type ownerPropDeleteReq struct {
	ID       int64  `json:"id"`
	EditCode string `json:"editCode"`
}

//encore:api auth method=DELETE path=/estate/owner/property
func OwnerDeleteProperty(ctx context.Context, req *ownerPropDeleteReq) (*okResp, error) {
	et, id := ownerEntity(ctx)
	if et == "" || id == 0 {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "not allowed"}
	}
	if !ownerEditCodeOK(ctx, et, id, req.EditCode) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "invalid edit code"}
	}
	existing, err := properties.Get(ctx, req.ID)
	if err != nil {
		return nil, mapNotFound(err)
	}
	if !ownerOwnsProperty(et, id, existing) {
		return nil, &errs.Error{Code: errs.PermissionDenied, Message: "not allowed"}
	}
	if err := properties.Delete(ctx, req.ID); err != nil {
		return nil, mapNotFound(err)
	}
	return &okResp{OK: true}, nil
}

