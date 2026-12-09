"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/components/ui/use-toast";
import { LogOut, Pencil, Trash2, Plus } from "lucide-react";
import AppLogo from "./AppLogo";
import MultiImageUpload from "./MultiImageUpload";
import PropertyListingFields, { PropertyListing, newListing } from "./EstatePropertyForm";
import { getAuthenticatedBackend } from "../lib/backend";

type EntityType = "estate_agency" | "estate_agent";

interface Props {
  entityType: EntityType;
  entity: any;
  onLogout: () => void;
  onSaved: () => void;
}

function priceToCents(text: string): number {
  const digits = (text || "").replace(/[^\d]/g, "");
  return digits ? Number(digits) * 100 : 0;
}

// Backend property -> editor row (mirrors EstateAgentForm's load mapping).
function propToListing(p: any): PropertyListing {
  return {
    id: p.id,
    images: p.imageUrls || [],
    isShowHouse: !!p.showHouse,
    showHouseNumber: p.showHouseNumber || 0,
    listingType: p.listingType === "rent" ? "rent" : p.listingType === "sale" ? "sale" : "",
    propertyType: p.propertyType || "",
    title: p.title || "",
    code: p.code || "",
    price: p.priceText || "",
    bedrooms: p.bedrooms ? String(p.bedrooms) : "",
    bathrooms: p.bathrooms ? String(p.bathrooms) : "",
    garages: p.garages ? String(p.garages) : "",
    plotSizeM2: p.plotSizeM2 ? String(p.plotSizeM2) : "",
    houseSizeM2: p.houseSizeM2 ? String(p.houseSizeM2) : "",
    features: p.features || [],
    address: p.address || "",
    description: p.description || "",
    url: p.listingUrl || "",
    videoUrl: p.videoUrl || "",
  };
}

// Editor row -> backend payload (mirrors EstateAgentForm's save mapping).
function listingToPayload(l: PropertyListing): any {
  return {
    title: l.title.trim() || l.code.trim() || "Listing",
    code: l.code.trim(),
    priceText: l.price.trim(),
    priceCents: priceToCents(l.price),
    listingType: l.listingType || "sale",
    propertyType: l.propertyType || "",
    description: l.description.trim(),
    bedrooms: Number(l.bedrooms) || 0,
    bathrooms: Number(l.bathrooms) || 0,
    garages: Number(l.garages) || 0,
    plotSizeM2: Number(l.plotSizeM2) || 0,
    houseSizeM2: Number(l.houseSizeM2) || 0,
    features: l.features,
    address: l.address.trim(),
    imageUrls: l.images,
    imageUrl: (l.images && l.images[0]) || "",
    showHouse: l.isShowHouse,
    showHouseNumber: l.isShowHouse ? l.showHouseNumber || 0 : 0,
    listingUrl: l.url.trim(),
    videoUrl: l.videoUrl.trim(),
    isActive: true,
  };
}

// Estate owner portal. An agency/agent that signed in with its Access Code lands
// here. Everything is gated behind the Edit Code: once unlocked, the owner can
// edit their page details + images, and add / edit / delete their property
// listings. Billing / Official-Use fields, active state and the codes are never
// editable here -- the backend preserves them on save.
export default function EstatePartnerPortal({ entityType, entity, onLogout, onSaved }: Props) {
  const { toast } = useToast();
  const isAgency = entityType === "estate_agency";

  // Edit-code unlock
  const [unlocked, setUnlocked] = useState(false);
  const [editCode, setEditCode] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [verifying, setVerifying] = useState(false);

  // Profile editing
  const [editingProfile, setEditingProfile] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [form, setForm] = useState<any>(() => ({ ...entity }));
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));
  const images: string[] = Array.isArray(form.imageUrls) ? form.imageUrls : [];

  // Property listings
  const [listings, setListings] = useState<PropertyListing[]>([]);
  const [loadingProps, setLoadingProps] = useState(false);
  const [editingListing, setEditingListing] = useState<PropertyListing | null>(null);
  const [savingProp, setSavingProp] = useState(false);

  const loadProperties = async () => {
    setLoadingProps(true);
    try {
      const res: any = await getAuthenticatedBackend().estate.ownerListProperties();
      setListings((res.properties || []).map(propToListing));
    } catch (e: any) {
      toast({ title: "Couldn't load listings", description: e?.message || "", variant: "destructive" });
    } finally {
      setLoadingProps(false);
    }
  };

  const verify = async () => {
    const code = codeInput.trim();
    if (!code) {
      toast({ title: "Enter your Edit Code", variant: "destructive" });
      return;
    }
    setVerifying(true);
    try {
      const res: any = await getAuthenticatedBackend().editCode.verify({ entityType, entityId: entity.id, code });
      if (res?.valid) {
        setEditCode(code);
        setCodeInput("");
        setUnlocked(true);
        loadProperties();
      } else {
        toast({ title: "Incorrect Edit Code", description: "That code doesn't match. Check with the Around You team if unsure.", variant: "destructive" });
      }
    } catch (e: any) {
      toast({ title: "Couldn't verify", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setVerifying(false);
    }
  };

  const saveProfile = async () => {
    setSavingProfile(true);
    try {
      const payload = { ...form, imageUrl: images[0] || form.imageUrl || "", editCode };
      const backend = getAuthenticatedBackend();
      if (isAgency) await backend.estate.ownerUpdateAgency(payload);
      else await backend.estate.ownerUpdateAgent(payload);
      toast({ title: "Saved", description: "Your page has been updated." });
      setEditingProfile(false);
      onSaved();
    } catch (e: any) {
      toast({ title: "Couldn't save", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setSavingProfile(false);
    }
  };

  const saveListing = async () => {
    if (!editingListing) return;
    setSavingProp(true);
    try {
      const payload = { ...listingToPayload(editingListing), editCode };
      const backend = getAuthenticatedBackend();
      if (editingListing.id) await backend.estate.ownerUpdateProperty({ id: editingListing.id, ...payload });
      else await backend.estate.ownerCreateProperty(payload);
      toast({ title: "Saved", description: "Your listing has been saved." });
      setEditingListing(null);
      await loadProperties();
    } catch (e: any) {
      toast({ title: "Couldn't save listing", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setSavingProp(false);
    }
  };

  const deleteListing = async (l: PropertyListing) => {
    if (!l.id) return;
    if (typeof window !== "undefined" && !window.confirm(`Delete "${l.title || "this listing"}"? This cannot be undone.`)) return;
    try {
      await getAuthenticatedBackend().estate.ownerDeleteProperty({ id: l.id, editCode });
      toast({ title: "Deleted", description: "The listing has been removed." });
      await loadProperties();
    } catch (e: any) {
      toast({ title: "Couldn't delete", description: e?.message || "Please try again.", variant: "destructive" });
    }
  };

  const field = (label: string, key: string, opts?: { type?: string; textarea?: boolean; placeholder?: string }) => (
    <div className="space-y-1">
      <Label className="text-sm">{label}</Label>
      {opts?.textarea ? (
        <Textarea value={form[key] || ""} onChange={(e) => set(key, e.target.value)} rows={4} placeholder={opts?.placeholder} />
      ) : (
        <Input type={opts?.type || "text"} value={form[key] || ""} onChange={(e) => set(key, e.target.value)} placeholder={opts?.placeholder} />
      )}
    </div>
  );

  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-gradient-to-br from-brand/10 to-background p-6">
      <div className="mx-auto max-w-2xl space-y-5 py-8">
        <div className="relative text-center">
          <div className="mb-2 flex justify-center"><AppLogo src="/logo-dark.png" /></div>
          <h1 className="text-3xl font-bold text-foreground">Partner Portal</h1>
          <p className="mt-1 text-lg text-muted-foreground">{entity?.name}</p>
          <p className="text-sm text-muted-foreground">{isAgency ? "Estate Agency" : "Estate Agent"}</p>
          <Button variant="ghost" onClick={onLogout} className="absolute right-0 top-0 flex items-center gap-2">
            <LogOut className="h-5 w-5" />
            Logout
          </Button>
        </div>
        {children}
      </div>
    </div>
  );

  // ---- Locked: ask for the Edit Code ----
  if (!unlocked) {
    return shell(
      <Card>
        <CardContent className="space-y-4 p-5">
          <h3 className="text-lg font-semibold">Manage your page</h3>
          <p className="text-sm text-muted-foreground">Enter the Edit Code the Around You team gave you to edit your details and manage your property listings.</p>
          <div className="space-y-1">
            <Label htmlFor="estate-edit-code" className="text-xs">Edit code</Label>
            <Input
              id="estate-edit-code"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") verify(); }}
              placeholder="e.g. A1B2C3D4E5F6"
              autoFocus
            />
          </div>
          <Button className="w-full bg-brand hover:bg-brand/90 text-brand-foreground font-semibold" disabled={verifying} onClick={verify}>
            {verifying ? "Checking…" : "Unlock"}
          </Button>
        </CardContent>
      </Card>
    );
  }

  // ---- Property editor ----
  if (editingListing) {
    return shell(
      <Card>
        <CardContent className="p-0">
          <div className="border-b p-4">
            <h3 className="text-lg font-semibold">{editingListing.id ? "Edit listing" : "New listing"}</h3>
          </div>
          <PropertyListingFields value={editingListing} onChange={(v) => setEditingListing(v)} />
          <div className="flex gap-2 border-t p-4">
            <Button className="flex-1 bg-brand hover:bg-brand/90 text-brand-foreground font-semibold" disabled={savingProp} onClick={saveListing}>
              {savingProp ? "Saving…" : "Save listing"}
            </Button>
            <Button variant="outline" disabled={savingProp} onClick={() => setEditingListing(null)}>Cancel</Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  // ---- Profile editor ----
  if (editingProfile) {
    return shell(
      <>
        <Card>
          <CardContent className="space-y-4 p-4">
            {field("Name", "name")}
            {isAgency
              ? field("Description", "description", { textarea: true, placeholder: "Tell locals and guests about your agency." })
              : field("About you", "bio", { textarea: true, placeholder: "A short bio locals and guests will see." })}
            {!isAgency && field("Agency name", "agencyName")}
            {field("Address", "address")}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {field("Province", "province")}
              {field("Postal code", "postalCode")}
            </div>
            {isAgency && field("Country", "country")}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {field("Contact number", "contactNumber")}
              {field("Email", "email", { type: "email" })}
            </div>
            <div className="space-y-1">
              <MultiImageUpload
                label={isAgency ? "Agency Images" : "Agent Images"}
                maxImages={10}
                images={images}
                onChange={(urls) => set("imageUrls", urls)}
              />
              <p className="text-xs text-muted-foreground">The first image is your main image.</p>
            </div>
          </CardContent>
        </Card>
        <div className="flex gap-2">
          <Button className="flex-1 bg-brand hover:bg-brand/90 text-brand-foreground font-semibold" disabled={savingProfile} onClick={saveProfile}>
            {savingProfile ? "Saving…" : "Save changes"}
          </Button>
          <Button variant="outline" disabled={savingProfile} onClick={() => { setEditingProfile(false); setForm({ ...entity }); }}>Cancel</Button>
        </div>
      </>
    );
  }

  // ---- Unlocked dashboard ----
  return shell(
    <>
      <Button className="w-full bg-brand hover:bg-brand/90 text-brand-foreground font-semibold" onClick={() => setEditingProfile(true)}>
        Edit Profile
      </Button>

      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold">My Property Listings{listings.length ? ` (${listings.length})` : ""}</h3>
            <Button size="sm" className="gap-1 bg-brand hover:bg-brand/90 text-brand-foreground" onClick={() => setEditingListing(newListing())}>
              <Plus className="h-4 w-4" /> Add Listing
            </Button>
          </div>

          {loadingProps ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : listings.length === 0 ? (
            <p className="text-sm text-muted-foreground">No listings yet. Tap “Add Listing” to create your first one.</p>
          ) : (
            <div className="space-y-2">
              {listings.map((l, i) => (
                <div key={l.id ?? i} className="flex items-center justify-between gap-2 rounded-md border border-border/60 p-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{l.title || "Untitled listing"}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[l.listingType === "rent" ? "To Rent" : l.listingType === "sale" ? "For Sale" : "", l.propertyType, l.price].filter(Boolean).join(" · ") || "—"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button variant="outline" size="sm" className="h-8 gap-1 px-2 text-xs" onClick={() => setEditingListing(l)}>
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </Button>
                    <Button variant="outline" size="sm" className="h-8 gap-1 px-2 text-xs text-destructive hover:text-destructive" onClick={() => deleteListing(l)}>
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </>
  );
}
