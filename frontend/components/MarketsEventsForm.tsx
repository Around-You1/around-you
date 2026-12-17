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

// datetime-local <-> ISO helpers. The input shows local time; we store/send UTC.
function toLocalInput(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function toISO(local: string): string | undefined {
  if (!local) return undefined;
  const d = new Date(local);
  return isNaN(d.getTime()) ? undefined : d.toISOString();
}

export default function MarketsEventsForm({ marketsEventsId, onClose }: MarketsEventsFormProps) {
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [officialUse, setOfficialUse] = useState<OfficialUseData>(emptyOfficial);
  const [address, setAddress] = useState("");
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [locating, setLocating] = useState(false);
  const [organizerName, setOrganizerName] = useState("");
  const [organizerNumber, setOrganizerNumber] = useState("");
  const [eventEndAt, setEventEndAt] = useState("");
  const [remindAt, setRemindAt] = useState("");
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
          setLatitude(d.latitude != null ? String(d.latitude) : "");
          setLongitude(d.longitude != null ? String(d.longitude) : "");
          setOrganizerName(d.contactOrganizerName || "");
          setOrganizerNumber(d.contactOrganizerNumber || "");
          setEventEndAt(toLocalInput(d.eventEndAt));
          setRemindAt(toLocalInput(d.remindAt));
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

  const useMyLocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      toast({ title: "Location not available on this device", variant: "destructive" });
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(String(pos.coords.latitude));
        setLongitude(String(pos.coords.longitude));
        setLocating(false);
        toast({ title: "Location captured" });
      },
      () => {
        setLocating(false);
        toast({ title: "Couldn't get location", description: "Allow location access and try again.", variant: "destructive" });
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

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
        latitude: latitude.trim() ? Number(latitude) : undefined,
        longitude: longitude.trim() ? Number(longitude) : undefined,
        contactOrganizerName: organizerName,
        contactOrganizerNumber: organizerNumber,
        eventEndAt: toISO(eventEndAt),
        remindAt: toISO(remindAt),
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
          <ImageUpload label="Market / Event image" imageUrl={imageUrl} onImageUploaded={(url) => setImageUrl(url)} />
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

        <div className="space-y-1">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="me-lat">Latitude</Label>
              <Input id="me-lat" value={latitude} onChange={(e) => setLatitude(e.target.value)} placeholder="-32.7538" inputMode="decimal" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="me-lng">Longitude</Label>
              <Input id="me-lng" value={longitude} onChange={(e) => setLongitude(e.target.value)} placeholder="18.0000" inputMode="decimal" />
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={useMyLocation} disabled={locating} className="mt-1">
            {locating ? "Getting location…" : "Use my current location"}
          </Button>
          <p className="text-xs text-muted-foreground">If you are at the market / event, tap the button to fill these in automatically.</p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="me-org-name">Contact Organizer — name</Label>
            <Input id="me-org-name" value={organizerName} onChange={(e) => setOrganizerName(e.target.value)} placeholder="e.g. Jane Smith" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="me-org-number">Contact Organizer — number</Label>
            <Input id="me-org-number" value={organizerNumber} onChange={(e) => setOrganizerNumber(e.target.value)} placeholder="e.g. 082 123 4567" />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="me-end">End date &amp; time</Label>
            <Input id="me-end" type="datetime-local" value={eventEndAt} onChange={(e) => setEventEndAt(e.target.value)} />
            <p className="text-xs text-muted-foreground">The market / event disappears from the app at this time.</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="me-remind">Remind date &amp; time</Label>
            <Input id="me-remind" type="datetime-local" value={remindAt} onChange={(e) => setRemindAt(e.target.value)} />
            <p className="text-xs text-muted-foreground">A second phone alert is sent at this time (e.g. the day before).</p>
          </div>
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
