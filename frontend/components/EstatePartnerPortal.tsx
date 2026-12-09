"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/components/ui/use-toast";
import { LogOut } from "lucide-react";
import AppLogo from "./AppLogo";
import MultiImageUpload from "./MultiImageUpload";
import { getAuthenticatedBackend } from "../lib/backend";

type EntityType = "estate_agency" | "estate_agent";

interface Props {
  entityType: EntityType;
  entity: any;
  onLogout: () => void;
  onSaved: () => void;
}

// Estate owner portal. An agency/agent that signed in with its Access Code
// (profile_reference_code) lands here. "Edit Profile" is gated by the Edit Code;
// on unlock the owner edits the public fields + images of THEIR OWN page.
// Billing / Official-Use fields, active state and the codes are never editable
// here -- the backend preserves them on save.
export default function EstatePartnerPortal({ entityType, entity, onLogout, onSaved }: Props) {
  const { toast } = useToast();
  const isAgency = entityType === "estate_agency";

  const [gateOpen, setGateOpen] = useState(false);
  const [codeInput, setCodeInput] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editCode, setEditCode] = useState("");
  const [saving, setSaving] = useState(false);

  // Editable fields seeded from the loaded entity. Spread the whole entity so
  // fields the owner doesn't touch (lat/lng, etc.) are preserved on save.
  const [form, setForm] = useState<any>(() => ({ ...entity }));
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));
  const images: string[] = Array.isArray(form.imageUrls) ? form.imageUrls : [];

  const verify = async () => {
    const code = codeInput.trim();
    if (!code) {
      toast({ title: "Enter your Edit Code", variant: "destructive" });
      return;
    }
    setVerifying(true);
    try {
      const res: any = await getAuthenticatedBackend().editCode.verify({
        entityType,
        entityId: entity.id,
        code,
      });
      if (res?.valid) {
        setEditCode(code);
        setCodeInput("");
        setGateOpen(false);
        setEditing(true);
      } else {
        toast({ title: "Incorrect Edit Code", description: "That code doesn't match. Check with the Around You team if unsure.", variant: "destructive" });
      }
    } catch (e: any) {
      toast({ title: "Couldn't verify", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setVerifying(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const payload = { ...form, imageUrl: images[0] || form.imageUrl || "", editCode };
      const backend = getAuthenticatedBackend();
      if (isAgency) await backend.estate.ownerUpdateAgency(payload);
      else await backend.estate.ownerUpdateAgent(payload);
      toast({ title: "Saved", description: "Your page has been updated." });
      setEditing(false);
      onSaved();
    } catch (e: any) {
      toast({ title: "Couldn't save", description: e?.message || "Please try again.", variant: "destructive" });
    } finally {
      setSaving(false);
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

  // ---- Editing view ----
  if (editing) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-brand/10 to-background p-6">
        <div className="mx-auto max-w-2xl space-y-5 py-8">
          <div className="relative text-center">
            <div className="mb-2 flex justify-center"><AppLogo src="/logo-dark.png" /></div>
            <h1 className="text-2xl font-bold text-foreground">Edit your {isAgency ? "agency" : "agent"} page</h1>
            <p className="text-sm text-muted-foreground">{form.name}</p>
          </div>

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
            <Button className="flex-1 bg-brand hover:bg-brand/90 text-brand-foreground font-semibold" disabled={saving} onClick={save}>
              {saving ? "Saving…" : "Save changes"}
            </Button>
            <Button variant="outline" disabled={saving} onClick={() => { setEditing(false); setForm({ ...entity }); }}>
              Cancel
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // ---- Portal home ----
  return (
    <div className="min-h-screen bg-gradient-to-br from-brand/10 to-background p-6">
      <div className="mx-auto max-w-2xl space-y-6 py-8">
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

        <Button
          className="w-full bg-brand hover:bg-brand/90 text-brand-foreground font-semibold"
          onClick={() => setGateOpen(true)}
        >
          Edit Profile
        </Button>

        <p className="text-center text-sm text-muted-foreground">
          Property-listing management is coming soon — for now the Around You team can add your listings for you.
        </p>

        {gateOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setGateOpen(false)}>
            <div className="w-full max-w-sm space-y-4 rounded-lg bg-background p-5 shadow-lg" onClick={(ev) => ev.stopPropagation()}>
              <h3 className="text-lg font-semibold">Enter your Edit Code</h3>
              <p className="text-sm text-muted-foreground">Enter the Edit Code the Around You team gave you to unlock editing of your profile.</p>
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
              <div className="flex gap-2">
                <Button className="flex-1 bg-brand hover:bg-brand/90 text-brand-foreground font-semibold" disabled={verifying} onClick={verify}>
                  {verifying ? "Checking…" : "Unlock"}
                </Button>
                <Button variant="ghost" disabled={verifying} onClick={() => { setGateOpen(false); setCodeInput(""); }}>
                  Cancel
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
