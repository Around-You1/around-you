"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { getAuthenticatedBackend } from "../lib/backend";
import { useToast } from "@/components/ui/use-toast";
import OfficialUseSection, { type OfficialUseData } from "./OfficialUseSection";
import ImageUpload from "./ImageUpload";

interface MarketsEventsFormProps {
  marketsEventsId?: number;
  onClose: () => void;
}

const emptyOfficial: OfficialUseData = {
  officialHoldingCompany: "",
  officialContactName: "",
  officialContactNumber: "",
  officialEmail: "",
  officialRepCode: "",
  officialRepName: "",
  companyRegNumber: "",
  companyVatNumber: "",
  guestType: "Both",
  accessLevel: "Tier 2",
};

export default function MarketsEventsForm({ marketsEventsId, onClose }: MarketsEventsFormProps) {
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [officialUse, setOfficialUse] = useState<OfficialUseData>(emptyOfficial);
  const [address, setAddress] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!marketsEventsId) return;
    (async () => {
      try {
        const backend = getAuthenticatedBackend();
        const d: any = await backend.marketsevents.get({ serviceId: String(marketsEventsId) });
        if (d) {
          setName(d.name || "");
          setImageUrl(d.imageUrl || "");
          setAddress(d.address || "");
          setOfficialUse({
            officialHoldingCompany: d.officialHoldingCompany || "",
            officialContactName: d.officialContactName || "",
            officialContactNumber: d.officialContactNumber || "",
            officialEmail: d.officialEmail || "",
            officialRepCode: d.officialRepCode || "",
            officialRepName: d.officialRepName || "",
            companyRegNumber: d.companyRegNumber || "",
            companyVatNumber: d.companyVatNumber || "",
            guestType: d.guestType || "Both",
            accessLevel: d.accessLevel || "Tier 2",
          });
        }
      } catch {
        /* ignore load errors */
      }
    })();
  }, [marketsEventsId]);

  const save = async () => {
    if (!name.trim()) {
      toast({ title: "Please enter a name", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const backend = getAuthenticatedBackend();
      const payload: any = {
        name: name.trim(),
        country: "South Africa",
        imageUrl: imageUrl || undefined,
        address: address || undefined,
        isActive: true,
        guestType: "Both",
        accessLevel: officialUse.accessLevel || "Tier 2",
        officialHoldingCompany: officialUse.officialHoldingCompany || undefined,
        officialContactName: officialUse.officialContactName || undefined,
        officialContactNumber: officialUse.officialContactNumber || undefined,
        officialEmail: officialUse.officialEmail || undefined,
        officialRepCode: officialUse.officialRepCode || undefined,
        officialRepName: officialUse.officialRepName || undefined,
        companyRegNumber: officialUse.companyRegNumber || undefined,
        companyVatNumber: officialUse.companyVatNumber || undefined,
      };
      if (marketsEventsId) {
        await backend.marketsevents.update({ serviceId: String(marketsEventsId), ...payload });
        toast({ title: "Saved" });
      } else {
        await backend.marketsevents.create(payload);
        toast({ title: "Markets / Events partner added" });
      }
      onClose();
    } catch (e: any) {
      toast({ title: "Save failed", description: String(e?.message || e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{marketsEventsId ? "Edit" : "Add"} Markets / Events partner</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <OfficialUseSection data={officialUse} onChange={setOfficialUse} showCharity={false} />

        <div className="space-y-1">
          <Label htmlFor="me-name">Organisation / Market name *</Label>
          <Input
            id="me-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. St Helena Bay Saturday Market"
          />
        </div>

        <div className="space-y-1">
          <Label>Image</Label>
          <ImageUpload label="Market / Event image" onImageUploaded={(url) => setImageUrl(url)} />
          {imageUrl ? <p className="text-xs text-muted-foreground">Image attached.</p> : null}
        </div>

        <div className="space-y-1">
          <Label htmlFor="me-address">Address (where the market / event is held)</Label>
          <Input
            id="me-address"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="e.g. Main Road, St Helena Bay"
          />
          <p className="text-xs text-muted-foreground">Shown to Guests &amp; Locals with a Directions button.</p>
        </div>


        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving} className="bg-brand hover:bg-brand/90 text-brand-foreground">
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
