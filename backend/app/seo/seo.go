// Package seo serves PUBLIC, no-login listing data for the crawlable /discover
// pages, so Google can index Around You for searches like "restaurants",
// "crayfish", "laundry", "markets" in a given area. It returns only SEO-safe,
// keyword-rich fields (name, area, category, a short blurb, and descriptive
// tags). It NEVER returns contact details, addresses, discount codes, rep/
// official info, or any accommodation safety/security content — those stay
// behind sign-in / the access code.
package seo

import (
	"context"
	"strings"

	"backend_encore/internal/appdb"
	"backend_encore/store"
)

type Item struct {
	Name     string   `json:"name"`
	Area     string   `json:"area"`
	Province string   `json:"province,omitempty"`
	Category string   `json:"category"` // restaurants|services|attractions|retail|nonprofit|marketsevents|accommodation
	Blurb    string   `json:"blurb"`
	Tags     []string `json:"tags"`
}

type ListingsResponse struct {
	Items []Item `json:"items"`
}

func blurb(s string) string {
	s = strings.Join(strings.Fields(strings.TrimSpace(s)), " ")
	if len(s) > 240 {
		s = strings.TrimSpace(s[:240]) + "…"
	}
	return s
}

func clean(parts ...[]string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, p := range parts {
		for _, t := range p {
			t = strings.TrimSpace(t)
			if t == "" {
				continue
			}
			k := strings.ToLower(t)
			if seen[k] {
				continue
			}
			seen[k] = true
			out = append(out, t)
		}
	}
	return out
}

// Listings returns every active, non-test listing in a form safe to publish to
// Google. Public (no auth).
//
//encore:api public method=GET path=/public/seo/listings
func Listings(ctx context.Context) (*ListingsResponse, error) {
	resp := &ListingsResponse{Items: []Item{}}
	keep := func(active bool, rep string) bool { return active && !appdb.IsTestRep(rep) }

	if list, err := store.NewRestaurantStore().List(ctx, "", ""); err == nil {
		for _, r := range list {
			if !keep(r.IsActive, r.OfficialRepCode) {
				continue
			}
			resp.Items = append(resp.Items, Item{
				Name: r.Name, Area: r.Area, Category: "restaurants",
				Blurb: blurb(r.Description),
				Tags:  clean(r.CuisineTypes, r.RestaurantType, r.DietaryOptions, r.Features, r.Atmosphere, []string{r.ChefRecommendation}),
			})
		}
	}
	addService := func(cat string, list []appdb.ServiceData) {
		for _, s := range list {
			if !keep(s.IsActive, s.OfficialRepCode) {
				continue
			}
			resp.Items = append(resp.Items, Item{
				Name: s.Name, Area: s.Area, Category: cat,
				Blurb: blurb(s.Description), Tags: clean(s.ServiceCategories),
			})
		}
	}
	if list, err := store.NewServiceStore().List(ctx, "", ""); err == nil {
		addService("services", list)
	}
	if list, err := store.NewRetailStore().List(ctx, "", ""); err == nil {
		addService("retail", list)
	}
	if list, err := store.NewNonprofitStore().List(ctx, "", ""); err == nil {
		addService("nonprofit", list)
	}
	if list, err := store.NewMarketsEventsStore().List(ctx, "", ""); err == nil {
		addService("marketsevents", list)
	}
	if list, err := store.NewAttractionStore().List(ctx, "", ""); err == nil {
		for _, a := range list {
			if !keep(a.IsActive, a.OfficialRepCode) {
				continue
			}
			resp.Items = append(resp.Items, Item{
				Name: a.Name, Area: a.Area, Category: "attractions", Blurb: blurb(a.Description),
			})
		}
	}
	// Accommodations: only those the owner opted to show to Locals, and ONLY the
	// public teaser fields (name, area, province, description, facilities). Never
	// contact, postal code, or the access-code-gated safety/security content.
	if list, err := store.NewStore().ListForLocals(ctx); err == nil {
		for _, ac := range list {
			if !ac.IsActive || !ac.ShowToLocals {
				continue
			}
			resp.Items = append(resp.Items, Item{
				Name: ac.Name, Area: ac.Area, Province: ac.Province, Category: "accommodation",
				Blurb: blurb(ac.Description), Tags: clean(ac.Facilities, []string{ac.Amenities}),
			})
		}
	}
	return resp, nil
}
